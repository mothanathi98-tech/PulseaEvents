import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildPayFastCheckout, calculateSplitCents } from "../_shared/payfast.ts";

type TicketType = "Early Bird" | "General" | "VIP";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, idempotency-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
const validEmail = (v: string) => v.length >= 3 && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validPhone = (v: string) => v.length <= 20 && /^[0-9+()\-\s]*$/.test(v);
const newReference = () => `pulsea_${crypto.randomUUID().replaceAll("-", "")}`;
const uuidLike = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

function splitName(fullName: string): [string, string] {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const first = parts.shift() || "Guest";
  const last = parts.join(" ") || first;
  return [first.slice(0, 100), last.slice(0, 100)];
}

function getClientBaseUrl(req: Request): string {
  const configured = Deno.env.get("PULSEA_CLIENT_URL")?.trim();
  const origin = req.headers.get("origin")?.trim();
  const candidate = configured || origin || "";
  if (!candidate) throw new Error("PULSEA_CLIENT_URL is not configured");

  const url = new URL(candidate);
  if (url.protocol !== "https:") throw new Error("PULSEA_CLIENT_URL must use HTTPS");
  return url.toString().replace(/\/+$/, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const payFastMerchantId = Deno.env.get("PAYFAST_MERCHANT_ID")?.trim();
  const payFastMerchantKey = Deno.env.get("PAYFAST_MERCHANT_KEY")?.trim();
  const passphrase = Deno.env.get("PAYFAST_PASSPHRASE")?.trim();
  const sandbox = (Deno.env.get("PAYFAST_SANDBOX") || "true").toLowerCase() === "true";

  if (!supabaseUrl || !serviceRoleKey || !payFastMerchantId || !payFastMerchantKey || !passphrase) {
    return json({ error: "Payment service is not configured" }, 500);
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  const ticketType = clean(body.ticket_type, 20) as TicketType;
  const buyerName = clean(body.buyer_name ?? body.name, 100);
  const buyerEmail = clean(body.buyer_email ?? body.email, 254).toLowerCase();
  const buyerPhone = clean(body.buyer_phone ?? body.phone, 20);
  const plusOnes = Number(body.plus_ones ?? 0);

  if (!["Early Bird", "General", "VIP"].includes(ticketType)) return json({ error: "Invalid ticket type" }, 400);
  if (!buyerName) return json({ error: "Buyer name is required" }, 400);
  if (!validEmail(buyerEmail)) return json({ error: "Valid buyer email is required" }, 400);
  if (!validPhone(buyerPhone)) return json({ error: "Invalid buyer phone" }, 400);
  if (!Number.isInteger(plusOnes) || plusOnes < 0 || plusOnes > 20) return json({ error: "plus_ones must be an integer from 0 to 20" }, 400);

  const db = createClient(supabaseUrl, serviceRoleKey);
  const requestedVenueId = clean(body.venue_id, 100);
  const venueSlug = clean(body.venue_slug, 120).toLowerCase();
  let venueId = requestedVenueId || Deno.env.get("PULSEA_VENUE_ID")?.trim() || "";

  if (venueSlug) {
    const { data: venue, error: venueError } = await db.from("venues").select("id").eq("slug", venueSlug).maybeSingle();
    if (venueError || !venue) return json({ error: "Unknown venue" }, 404);
    venueId = venue.id;
  }
  if (!uuidLike(venueId)) return json({ error: "venue_id or venue_slug is required" }, 400);

  const { data: venueExists, error: venueCheckError } = await db.from("venues").select("id").eq("id", venueId).maybeSingle();
  if (venueCheckError || !venueExists) return json({ error: "Unknown venue" }, 404);

  const clientAddress = req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") || "unknown";
  const requestFingerprint = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${venueId}|${clientAddress}|${buyerEmail}`)
  ).then(bytes => Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, "0")).join(""));

  const { data: allowed, error: rateError } = await db.rpc("check_payment_creation_rate_limit", {
    p_fingerprint: requestFingerprint, p_limit: 8, p_window_seconds: 600,
  });
  if (rateError) return json({ error: "Payment service temporarily unavailable" }, 503);
  if (allowed !== true) return json({ error: "Too many payment attempts. Please try again later." }, 429);

  const { data: settings, error: settingsError } = await db.from("event_settings")
    .select("venue_id, ev_name, price_early, price_general, price_vip")
    .eq("venue_id", venueId).maybeSingle();
  if (settingsError || !settings) return json({ error: "Event is not configured" }, 500);

  const priceMap: Record<TicketType, unknown> = {
    "Early Bird": settings.price_early, General: settings.price_general, VIP: settings.price_vip,
  };
  const amountRand = Number(priceMap[ticketType]);
  if (!Number.isFinite(amountRand) || amountRand <= 0) return json({ error: "Ticket price is not configured" }, 500);
  const amountCents = Math.round(amountRand * 100);

  const { data: paymentSettings, error: paymentSettingsError } = await db
    .from("venue_payment_settings")
    .select("commission_percentage, payfast_split_merchant_id")
    .eq("venue_id", venueId)
    .maybeSingle();

  if (
    paymentSettingsError ||
    !paymentSettings ||
    !Number.isFinite(Number(paymentSettings.commission_percentage)) ||
    Number(paymentSettings.commission_percentage) < 0 ||
    Number(paymentSettings.commission_percentage) > 99 ||
    !/^\d{8}$/.test(paymentSettings.payfast_split_merchant_id?.trim() || "")
  ) {
    return json({ error: "Venue PayFast payment terms are not configured" }, 500);
  }

  const commissionPercentage = Number(paymentSettings.commission_percentage);
  const splitMerchantId = paymentSettings.payfast_split_merchant_id.trim();
  const commissionAmountCents = calculateSplitCents(amountCents, commissionPercentage);
  const venueNetAmountCents = amountCents - commissionAmountCents;

  const reference = newReference();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const { error: intentInsertError } = await db.from("payment_intents").insert({
    reference,
    venue_id: venueId,
    ticket_type: ticketType,
    expected_amount_cents: amountCents,
    currency: "ZAR",
    buyer_name: buyerName,
    buyer_phone: buyerPhone || null,
    buyer_email: buyerEmail,
    plus_ones: plusOnes,
    event_name: settings.ev_name || "Your PULSEA event",
    status: "pending",
    expires_at: expiresAt,
    initialization_error: null,
    initialized_at: new Date().toISOString(),
    request_fingerprint: requestFingerprint,
    commission_percentage: commissionPercentage,
    commission_amount_cents: commissionAmountCents,
    venue_net_amount_cents: venueNetAmountCents,
  });
  if (intentInsertError) return json({ error: "Unable to create payment intent" }, 500);

  let clientBaseUrl: string;
  try { clientBaseUrl = getClientBaseUrl(req); }
  catch (error) {
    await db.from("payment_intents").update({
      status: "expired",
      initialization_error: String(error).slice(0, 1000),
    }).eq("reference", reference).eq("status", "pending");
    return json({ error: "Payment return URL is not configured" }, 500);
  }

  const [nameFirst, nameLast] = splitName(buyerName);
  const checkout = buildPayFastCheckout({
    merchantId: payFastMerchantId,
    merchantKey: payFastMerchantKey,
    passphrase,
    sandbox,
    returnUrl: `${clientBaseUrl}/?payment_ref=${encodeURIComponent(reference)}`,
    cancelUrl: `${clientBaseUrl}/?payment_cancelled=1&payment_ref=${encodeURIComponent(reference)}`,
    notifyUrl: `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/payfast-itn`,
    nameFirst,
    nameLast,
    email: buyerEmail,
    cellNumber: buyerPhone || undefined,
    paymentId: reference,
    amountCents,
    itemName: `${settings.ev_name || "PULSEA Event"} — ${ticketType}`,
    itemDescription: "Ticket purchased through PULSEA",
    splitMerchantId,
    // The platform is the primary PayFast merchant. The venue receives the
    // exact post-commission share as a fixed cent split, which also supports
    // fractional commercial rates such as 3.5%.
    splitAmountCents: venueNetAmountCents,
  });

  return json({
    success: true,
    reference,
    payment_url: checkout.action,
    payfast_form: checkout,
    amount: amountCents,
    currency: "ZAR",
    ticket_type: ticketType,
    event_name: settings.ev_name || "Your PULSEA event",
    venue_id: venueId,
    commission_percentage: splitPercentage,
    commission_amount_cents: commissionAmountCents,
    venue_net_amount_cents: venueNetAmountCents,
  });
});
