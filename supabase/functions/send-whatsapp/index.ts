const META_API = "https://graph.facebook.com/v21.0";

export interface WhatsAppPayload {
  phone: string;
  name: string;
  code: string;
  ticket_url?: string;
  ticket_type: string;
  event_name: string;
  price?: string | number;
  plus_ones?: number;
}

const corsHeaders = {
  "Access-Control-Allow-Origin":
    Deno.env.get("ALLOWED_ORIGIN") || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

export function json(
  data: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

export function normalizePhoneE164(phone: string): string {
  const cleaned = phone.replace(/\D/g, "");

  if (cleaned.startsWith("27")) return cleaned;
  if (cleaned.startsWith("0")) return "27" + cleaned.slice(1);

  return "27" + cleaned;
}

export function normalizeDisplayPrice(
  price: string | number | undefined | null,
): string {
  if (price === undefined || price === null || price === "") {
    return "";
  }

  const priceStr = String(price);

  const match = priceStr.match(/R\s*(\d+)/i);

  if (match) {
    return "R" + match[1];
  }

  if (!Number.isNaN(Number(priceStr))) {
    return "R" + priceStr;
  }

  return priceStr;
}

export function buildWhatsAppMessage(
  body: WhatsAppPayload,
): string {
  const {
    name,
    code,
    ticket_url,
    ticket_type,
    event_name,
    price,
    plus_ones,
  } = body;

  const displayPrice =
    normalizeDisplayPrice(price);

  const extras =
    plus_ones && plus_ones > 0
      ? `\n👥 *Plus Ones:* ${plus_ones}`
      : "";

  const priceStr =
    displayPrice
      ? `\n💰 *Paid:* ${displayPrice}`
      : "";

  const linkStr =
    ticket_url
      ? `\n\n🔗 *Your Ticket & QR Code:*\n${ticket_url}`
      : "";

  return (
    `🎟️ *TICKET CONFIRMED — ${(event_name || "PULSEA").toUpperCase()}*\n\n` +
    `👤 *Name:* ${name}\n` +
    `🎫 *Ticket Type:* ${ticket_type || "General"}\n` +
    `🔑 *Your Code:* \`${code}\`` +
    priceStr +
    extras +
    linkStr +
    `\n\n_Screenshot this message or open the link above to view your QR code. Show it at the door._\n\n` +
    `*Powered by PULSEA™*`
  );
}

export async function handleSendWhatsApp(
  req: Request,
): Promise<Response> {

  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") {
    return json(
      { error: "Method not allowed" },
      405,
    );
  }

  const authHeader =
    req.headers.get("Authorization") || "";

  const expectedKey =
    Deno.env.get("SUPABASE_ANON_KEY") || "";

  if (
    !expectedKey ||
    !authHeader.startsWith("Bearer ") ||
    authHeader.slice(7) !== expectedKey
  ) {
    return json(
      { error: "Unauthorized" },
      401,
    );
  }

  let body: WhatsAppPayload;

  try {
    body = await req.json();
  } catch {
    return json(
      { error: "Invalid JSON body" },
      400,
    );
  }

  const { phone, name, code } = body;

  if (!phone || !name || !code) {
    return json(
      {
        error:
          "Missing required fields: phone, name, code",
      },
      400,
    );
  }

  const e164 =
    normalizePhoneE164(phone);

  const messageText =
    buildWhatsAppMessage(body);

  const phoneNumberId =
    Deno.env.get("META_PHONE_NUMBER_ID");

  const accessToken =
    Deno.env.get("META_ACCESS_TOKEN");

  if (!phoneNumberId || !accessToken) {
    return json(
      {
        error:
          "WhatsApp credentials not configured in secrets",
      },
      500,
    );
  }

  let metaRes: Response;

  try {
    metaRes = await fetch(
      `${META_API}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: e164,
          type: "text",
          text: {
            body: messageText,
            preview_url: false,
          },
        }),
      },
    );
  } catch (err) {
    return json(
      {
        error: "Failed to reach Meta API",
        detail: String(err),
      },
      502,
    );
  }

  const metaData =
    await metaRes.json();

  if (!metaRes.ok) {
    console.error(
      "Meta API error:",
      JSON.stringify(metaData),
    );

    return json(
      {
        error:
          "Meta API rejected the request",
        detail: metaData,
      },
      metaRes.status,
    );
  }

  return json({
    success: true,
    message_id:
      metaData?.messages?.[0]?.id,
  });
}

if (
  typeof Deno !== "undefined" &&
  !import.meta.vitest
) {
  Deno.serve(handleSendWhatsApp);
}
