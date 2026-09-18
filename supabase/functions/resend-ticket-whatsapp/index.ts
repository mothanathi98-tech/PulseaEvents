import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const META_API = "https://graph.facebook.com/v21.0";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const TEMPLATE_NAME = Deno.env.get("PULSEA_TICKET_TEMPLATE_NAME") || "pulsea_ticket_resend";
const TEMPLATE_LANGUAGE = Deno.env.get("PULSEA_TICKET_TEMPLATE_LANGUAGE") || "en_US";
const TICKET_BASE_URL = (Deno.env.get("PUBLIC_TICKET_BASE_URL") || "https://app.pulsea.co.za").replace(/\/+$/, "");

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhoneE164(phone: string): string {
  const cleaned = phone.replace(/\D/g, "");
  if (cleaned.startsWith("27")) return cleaned;
  if (cleaned.startsWith("0")) return "27" + cleaned.slice(1);
  return "27" + cleaned;
}

export function buildTicketUrl(baseUrl: string, code: string): string {
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error("PUBLIC_TICKET_BASE_URL must be an http(s) URL");
  }
  return `${baseUrl.replace(/\/+$/, "")}/ticket.html?code=${encodeURIComponent(code)}`;
}

export function buildTemplateBody(code: string): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    type: "template",
    template: {
      name: TEMPLATE_NAME,
      language: { code: TEMPLATE_LANGUAGE },
      components: [
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: code }],
        },
      ],
    },
  };
}

export function canResendRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "coowner";
}

function getBearerToken(req: Request): string {
  const header = req.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function getAdminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function handleResendTicketWhatsApp(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json({ error: "Server configuration error" }, 500);
  }

  const accessToken = getBearerToken(req);
  if (!accessToken) {
    return json({ error: "Unauthorized" }, 401);
  }

  const admin = getAdminClient();
  const { data: callerData, error: callerError } = await admin.auth.getUser(accessToken);
  if (callerError || !callerData.user) {
    return json({ error: "Unauthorized" }, 401);
  }

  const { data: callerProfile, error: profileError } = await admin
    .from("profiles")
    .select("id, role, venue_id")
    .eq("id", callerData.user.id)
    .maybeSingle();

  if (profileError || !callerProfile) {
    return json({ error: "Caller profile not found" }, 403);
  }

  if (!canResendRole(callerProfile.role)) {
    return json({ error: "Only an owner or co-owner can resend tickets" }, 403);
  }

  if (!callerProfile.venue_id) {
    return json({ error: "Caller is not assigned to a venue" }, 403);
  }

  let body: { guest_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const guestId = String(body.guest_id || "").trim();
  if (!guestId) {
    return json({ error: "guest_id is required" }, 400);
  }

  const { data: guest, error: guestError } = await admin
    .from("guests")
    .select("id, venue_id, name, phone, ticket_type, code, checked_in")
    .eq("id", guestId)
    .eq("venue_id", callerProfile.venue_id)
    .maybeSingle();

  if (guestError) {
    console.error("Guest lookup failed:", guestError.message);
    return json({ error: "Could not load guest" }, 500);
  }

  if (!guest) {
    return json({ error: "Guest not found for this venue" }, 404);
  }

  if (!guest.phone || !guest.name || !guest.code) {
    return json({ error: "Guest is missing a phone number, name, or ticket code" }, 400);
  }

  const ticketUrl = buildTicketUrl(TICKET_BASE_URL, guest.code);
  const e164 = normalizePhoneE164(String(guest.phone));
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
      body: JSON.stringify({ to: e164, ...buildTemplateBody(guest.code) }),
    });
  } catch (error) {
    return json({ error: "Failed to reach Meta API", detail: String(error) }, 502);
  }

  const metaData = await metaRes.json().catch(() => null);
  if (!metaRes.ok) {
    const metaError = metaData?.error;
    console.error("Meta API error:", JSON.stringify(metaData));
    return json(
      {
        error: "WhatsApp provider rejected the request",
        detail: metaError?.message || metaData,
        meta_error_code: metaError?.code || null,
      },
      metaRes.status,
    );
  }

  return json({
    success: true,
    message_id: metaData?.messages?.[0]?.id || null,
    ticket_url: ticketUrl,
    guest_name: guest.name,
  });
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleResendTicketWhatsApp);
}
