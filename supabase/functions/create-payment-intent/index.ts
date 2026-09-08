import { createClient } from "jsr:@supabase/supabase-js@2";

type TicketType = "Early Bird" | "General" | "VIP";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, idempotency-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
const validEmail = (v: string) => v.length >= 3 && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validPhone = (v: string) => v.length <= 20 && /^[0-9+()\-\s]*$/.test(v);
const newReference = () => `pulsea_${crypto.randomUUID().replaceAll("-", "")}`;
const uuidLike = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!supabaseUrl || !serviceRoleKey || !paystackSecret) return json({ error: "Payment service is not configured" }, 500);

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

  const clientAddress = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  const requestFingerprint = await sha256(`${venueId}|${clientAddress}|${buyerEmail}`);

  const { data: allowed, error: rateError } = await db.rpc("check_payment_creation_rate_limit", { p_fingerprint: requestFingerprint, p_limit: 8, p_window_seconds: 600 });
  if (rateError) return json({ error: "Payment service temporarily unavailable" }, 503);
  if (allowed !== true) return json({ error: "Too many payment attempts. Please try again later." }, 429);

  const { data: settings, error: settingsError } = await db.from("event_settings").select("venue_id, ev_name, price_early, price_general, price_vip").eq("venue_id", venueId).maybeSingle();
  if (settingsError || !settings) return json({ error: "Event is not configured" }, 500);

  const priceMap: Record<TicketType, unknown> = { "Early Bird": settings.price_early, General: settings.price_general, VIP: settings.price_vip };
  const amountRand = Number(priceMap[ticketType]);
  if (!Number.isFinite(amountRand) || amountRand <= 0) return json({ error: "Ticket price is not configured" }, 500);
  const amountCents = Math.round(amountRand * 100);
  const reference = newReference();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const { error: intentInsertError } = await db.from("payment_intents").insert({
    reference, venue_id: venueId, ticket_type: ticketType, expected_amount_cents: amountCents, currency: "ZAR",
    buyer_name: buyerName, buyer_phone: buyerPhone || null, buyer_email: buyerEmail, plus_ones: plusOnes,
    event_name: settings.ev_name || "Your PULSEA event", status: "pending", expires_at: expiresAt,
    initialization_error: null, initialized_at: null, request_fingerprint: requestFingerprint,
  });
  if (intentInsertError) return json({ error: "Unable to create payment intent" }, 500);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let payload: any;
  try {
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${paystackSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount: String(amountCents), email: buyerEmail, currency: "ZAR", reference, metadata: { venue_id: venueId, ticket_type: ticketType, buyer_name: buyerName } }),
      signal: controller.signal,
    });
    payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.status || !payload?.data) throw new Error(`Paystack initialize HTTP ${res.status}`);
  } catch (error) {
    await db.from("payment_intents").update({ status: "expired", initialization_error: String(error).slice(0, 1000) }).eq("reference", reference).eq("status", "pending");
    return json({ error: "Unable to initialize payment" }, 502);
  } finally { clearTimeout(timer); }

  if (payload.data.reference !== reference || typeof payload.data.access_code !== "string" || typeof payload.data.authorization_url !== "string") {
    await db.from("payment_intents").update({ status: "expired", initialization_error: "Invalid Paystack initialization response" }).eq("reference", reference).eq("status", "pending");
    return json({ error: "Invalid payment provider response" }, 502);
  }

  const { error: updateError } = await db.from("payment_intents").update({ paystack_access_code: payload.data.access_code, initialized_at: new Date().toISOString(), initialization_error: null }).eq("reference", reference).eq("status", "pending");
  if (updateError) return json({ error: "Payment initialized but could not be finalized locally. Please retry." }, 500);

  return json({ success: true, reference, access_code: payload.data.access_code, authorization_url: payload.data.authorization_url, amount: amountCents, currency: "ZAR", ticket_type: ticketType, event_name: settings.ev_name || "Your PULSEA event", venue_id: venueId });
});
