// ─────────────────────────────────────────────────────────────────────────────
// PULSEA — WhatsApp Notification Edge Function
// Deploy: supabase functions deploy send-whatsapp
//
// Required secrets (set once via CLI):
//   supabase secrets set META_PHONE_NUMBER_ID=your_id
//   supabase secrets set META_ACCESS_TOKEN=your_token
//   supabase secrets set ALLOWED_ORIGIN=https://yourdomain.com
// ─────────────────────────────────────────────────────────────────────────────

const META_API = "https://graph.facebook.com/v21.0";

interface Payload {
  phone:       string;   // "0821234567" or "27821234567"
  name:        string;
  code:        string;
  ticket_url?: string;   // full URL to ticket.html?code=...
  ticket_type: string;
  event_name:  string;
  price?:      string | number;
  plus_ones?:  number;
}

Deno.serve(async (req: Request) => {
  // ── CORS ──────────────────────────────────────────────────────────────────
  const origin = Deno.env.get("ALLOWED_ORIGIN") || "*";
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin":  origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  // ── AUTH GUARD ────────────────────────────────────────────────────────────
  // Rejects any caller that doesn't supply the Supabase anon/service key.
  // This prevents strangers from blasting WhatsApp messages on your Meta account.
  const authHeader = req.headers.get("Authorization") || "";
  const expectedKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!expectedKey || !authHeader.startsWith("Bearer ") || authHeader.slice(7) !== expectedKey) {
    return json({ error: "Unauthorized" }, 401);
  }

  // ── PARSE BODY ────────────────────────────────────────────────────────────
  let body: Payload;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const { phone, name, code, ticket_url, ticket_type, event_name, price, plus_ones } = body;

  if (!phone || !name || !code) {
    return json({ error: "Missing required fields: phone, name, code" }, 400);
  }

  // ── NORMALISE PHONE → E.164 (SA numbers) ─────────────────────────────────
  const cleaned = phone.replace(/\D/g, "");
  const e164 = cleaned.startsWith("27")
    ? cleaned
    : cleaned.startsWith("0")
    ? "27" + cleaned.slice(1)
    : "27" + cleaned;

  // ── NORMALISE PRICE STRING ────────────────────────────────────────────────
  // Splash passes ticket_type as e.g. "General – R120". Extract the numeric part
  // so the message shows "R120" not "RGeneral – R120".
  let displayPrice = "";
  if (price !== undefined && price !== null && price !== "") {
    const priceStr = String(price);
    // If it contains "R" followed by digits, extract that
    const match = priceStr.match(/R\s*(\d+)/i);
    if (match) {
      displayPrice = "R" + match[1];
    } else if (!isNaN(Number(priceStr))) {
      displayPrice = "R" + priceStr;
    } else {
      displayPrice = priceStr; // fallback: use as-is
    }
  }

  // ── BUILD MESSAGE ─────────────────────────────────────────────────────────
  const extras = plus_ones && plus_ones > 0 ? `\n👥 *Plus Ones:* ${plus_ones}` : "";
  const priceStr = displayPrice ? `\n💰 *Paid:* ${displayPrice}` : "";
  const linkStr  = ticket_url   ? `\n\n🔗 *Your Ticket & QR Code:*\n${ticket_url}` : "";

  const messageText =
    `🎟️ *TICKET CONFIRMED — ${(event_name || "SPLASH").toUpperCase()}*\n\n` +
    `👤 *Name:* ${name}\n` +
    `🎫 *Ticket Type:* ${ticket_type || "General"}\n` +
    `🔑 *Your Code:* \`${code}\`` +
    priceStr +
    extras +
    linkStr +
    `\n\n_Screenshot this message or open the link above to view your QR code. Show it at the door._\n\n` +
    `*Powered by PULSEA™*`;

  // ── CALL META WHATSAPP CLOUD API ──────────────────────────────────────────
  const phoneNumberId = Deno.env.get("META_PHONE_NUMBER_ID");
  const accessToken   = Deno.env.get("META_ACCESS_TOKEN");

  if (!phoneNumberId || !accessToken) {
    return json({ error: "WhatsApp credentials not configured in secrets" }, 500);
  }

  let metaRes: Response;
  try {
    metaRes = await fetch(`${META_API}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type":  "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to:   e164,
        type: "text",
        text: { body: messageText, preview_url: false },
      }),
    });
  } catch (err) {
    return json({ error: "Failed to reach Meta API", detail: String(err) }, 502);
  }

  const metaData = await metaRes.json();

  if (!metaRes.ok) {
    console.error("Meta API error:", JSON.stringify(metaData));
    return json(
      { error: "Meta API rejected the request", detail: metaData },
      metaRes.status
    );
  }

  return json({ success: true, message_id: metaData?.messages?.[0]?.id }, 200, origin);
});

// ── HELPERS ───────────────────────────────────────────────────────────────────
function json(data: unknown, status = 200, origin = "*"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type":                 "application/json",
      "Access-Control-Allow-Origin":  origin,
    },
  });
}
