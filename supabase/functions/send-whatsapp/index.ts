import { createClient } from "jsr:@supabase/supabase-js@2";

const META_API = "https://graph.facebook.com/v21.0";
const MAX_BODY_BYTES = 32_000;

export interface WhatsAppPayload {
  phone: string;
  name: string;
  code: string;
  ticket_url?: string;
  ticket_type: string;
  event_name: string;
  price?: string | number;
  plus_ones?: number;
  payment_ref?: string;
  reference?: string;
}

const origin = Deno.env.get("ALLOWED_ORIGIN") || "*";
const corsHeaders = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function normalizePhoneE164(phone: string): string {
  const cleaned = phone.replace(/\D/g, "");
  if (cleaned.startsWith("27")) return cleaned;
  if (cleaned.startsWith("0")) return "27" + cleaned.slice(1);
  return "27" + cleaned;
}

export function normalizeDisplayPrice(price: string | number | undefined | null): string {
  if (price === undefined || price === null || price === "") return "";
  const priceStr = String(price);
  const match = priceStr.match(/R\s*(\d+)/i);
  if (match) return "R" + match[1];
  if (!Number.isNaN(Number(priceStr))) return "R" + priceStr;
  return priceStr;
}

export function buildWhatsAppMessage(body: WhatsAppPayload): string {
  const { name, code, ticket_url, ticket_type, event_name, price, plus_ones } = body;
  const displayPrice = normalizeDisplayPrice(price);
  const extras = plus_ones && plus_ones > 0 ? `\n👥 *Plus Ones:* ${plus_ones}` : "";
  const priceStr = displayPrice ? `\n💰 *Paid:* ${displayPrice}` : "";
  const linkStr = ticket_url ? `\n\n🔗 *Your Ticket & QR Code:*\n${ticket_url}` : "";

  return (
    `🎟️ *TICKET CONFIRMED — ${(event_name || "PULSEA").toUpperCase()}*\n\n` +
    `👤 *Name:* ${name}\n` +
    `🎫 *Ticket Type:* ${ticket_type || "General"}\n` +
    `🔑 *Your Code:* \`${code}\`` +
    priceStr + extras + linkStr +
    `\n\n_Screenshot this message or open the link above to view your QR code. Show it at the door._\n\n` +
    `*Powered by PULSEA™*`
  );
}

function getBearerToken(req: Request): string {
  const header = req.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

async function verifyCaller(token: string) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey || !token || token === anonKey) return null;

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await authClient.auth.getUser(token);
  return data?.user ?? null;
}

export async function handleSendWhatsApp(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return json({ error: "Payload too large" }, 413);
  }

  const accessToken = getBearerToken(req);
  const user = await verifyCaller(accessToken);

  let body: WhatsAppPayload;
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return json({ error: "Payload too large" }, 413);
    }
    body = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const phone = clean(body.phone, 20);
  const name = clean(body.name, 100);
  const code = clean(body.code, 80);
  const paymentRef = clean(body.payment_ref || body.reference, 120);

  if (!phone || !name || !code) {
    return json({ error: "Missing required fields: phone, name, code" }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "WhatsApp service is not configured" }, 500);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: guest, error: guestError } = await db
    .from("guests")
    .select("email, phone, payment_ref, code")
    .eq("code", code)
    .maybeSingle();

  if (guestError || !guest) {
    return json({ error: "Ticket not found" }, 403);
  }

  const normalizedStoredPhone = normalizePhoneE164(String(guest.phone || ""));
  const normalizedRequestPhone = normalizePhoneE164(phone);
  if (!normalizedStoredPhone || normalizedStoredPhone !== normalizedRequestPhone) {
    return json({ error: "Ticket recipient does not match" }, 403);
  }

  if (paymentRef && guest.payment_ref && guest.payment_ref !== paymentRef) {
    return json({ error: "Invalid payment reference" }, 403);
  }

  if (!user && !guest.code) {
    return json({ error: "Authenticated caller or verified ticket reference required" }, 401);
  }

  const e164 = normalizedRequestPhone;
  const messageText = buildWhatsAppMessage({ ...body, phone, name, code });

  const phoneNumberId = Deno.env.get("META_PHONE_NUMBER_ID");
  const accessTokenSecret = Deno.env.get("META_ACCESS_TOKEN");
  if (!phoneNumberId || !accessTokenSecret) {
    return json({ error: "WhatsApp credentials not configured in secrets" }, 500);
  }

  let metaRes: Response;
  try {
    metaRes = await fetch(`${META_API}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessTokenSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: e164,
        type: "text",
        text: { body: messageText, preview_url: false },
      }),
    });
  } catch (err) {
    return json({ error: "Failed to reach Meta API", detail: String(err) }, 502);
  }

  const metaData = await metaRes.json().catch(() => null);
  if (!metaRes.ok) {
    console.error("Meta API error:", JSON.stringify(metaData));
    return json({ error: "Meta API rejected the request", detail: metaData }, metaRes.status);
  }

  return json({ success: true, message_id: metaData?.messages?.[0]?.id });
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleSendWhatsApp);
}
