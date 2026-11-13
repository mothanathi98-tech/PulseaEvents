import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

type QueueItem = {
  id: string;
  guest_id: string;
  referrer_customer_id: string;
  referred_customer_id: string;
  venue_id: string;
  event_name: string | null;
  status: "pending" | "processing" | "sent" | "failed";
  whatsapp_status: "pending" | "sent" | "skipped" | "failed";
  email_status: "pending" | "sent" | "skipped" | "failed";
  attempt_count: number;
};

type Customer = {
  full_name: string;
  phone: string | null;
  email: string | null;
};

type Guest = {
  name: string;
};

const META_API = "https://graph.facebook.com/v21.0";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const safeText = (value: unknown, max = 160) =>
  String(value ?? "").replace(/[<>]/g, "").slice(0, max);

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("27")) return digits;
  if (digits.startsWith("0")) return "27" + digits.slice(1);
  return digits.length === 9 ? "27" + digits : digits;
}

export function buildReferralTemplateBody(params: {
  friendName: string;
  eventName: string;
  voucherCode: string;
}) {
  return {
    messaging_product: "whatsapp",
    type: "template",
    template: {
      name: "pulsea_referral_reward",
      language: { code: "en" },
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: safeText(params.friendName) },
          { type: "text", text: safeText(params.eventName) },
          { type: "text", text: safeText(params.voucherCode, 40) },
          { type: "text", text: "Skip-the-Queue Fast Pass" },
        ],
      }],
    },
  };
}

async function deliverWhatsApp(
  customer: Customer,
  friend: Guest,
  eventName: string,
  voucherCode: string,
): Promise<{ status: "sent" | "skipped" | "failed"; error?: string }> {
  if (!customer.phone) return { status: "skipped" };

  const phoneNumberId = Deno.env.get("META_PHONE_NUMBER_ID");
  const accessToken = Deno.env.get("META_ACCESS_TOKEN");
  const templateName = Deno.env.get("META_REFERRAL_TEMPLATE_NAME");
  const language = Deno.env.get("META_REFERRAL_TEMPLATE_LANGUAGE") || "en";
  if (!phoneNumberId || !accessToken || !templateName) {
    return { status: "failed", error: "Meta referral template or WhatsApp credentials are not configured" };
  }

  const body = buildReferralTemplateBody({
    friendName: friend.name,
    eventName,
    voucherCode,
  });
  body.template.name = templateName;
  body.template.language.code = language;

  try {
    const response = await fetch(META_API + "/" + phoneNumberId + "/messages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        to: normalizePhone(customer.phone),
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return { status: "failed", error: "Meta " + response.status + ": " + detail.slice(0, 500) };
    }
    return { status: "sent" };
  } catch (error) {
    return { status: "failed", error: String(error).slice(0, 500) };
  }
}

async function deliverEmail(
  customer: Customer,
  friend: Guest,
  eventName: string,
  voucherCode: string,
): Promise<{ status: "sent" | "skipped" | "failed"; error?: string }> {
  if (!customer.email) return { status: "skipped" };

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) return { status: "failed", error: "RESEND_API_KEY is not configured" };

  const from = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";
  const html =
    "<p>Hi " + safeText(customer.full_name) + ",</p>" +
    "<p>Your friend <strong>" + safeText(friend.name) + "</strong> just booked " +
    safeText(eventName) + " through your Pulsea referral link.</p>" +
    "<p>You've unlocked a <strong>Skip-the-Queue Fast Pass</strong>.</p>" +
    '<p style="font-size:22px;font-weight:900;letter-spacing:2px">' + safeText(voucherCode, 40) + "</p>" +
    "<p>Show this voucher to venue staff at the event.</p>" +
    "<p>Thank you for bringing people to the venue. Powered by PULSEA.</p>";

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "pulsea-referral/" + encodeURIComponent(voucherCode) + "/email",
      },
      body: JSON.stringify({
        from,
        to: [customer.email],
        subject: "Your friend booked — you've unlocked a Pulsea Fast Pass",
        html,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return { status: "failed", error: "Resend " + response.status + ": " + detail.slice(0, 500) };
    }
    return { status: "sent" };
  } catch (error) {
    return { status: "failed", error: String(error).slice(0, 500) };
  }
}

export async function handleReferralNotifications(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!supabaseUrl || !serviceRoleKey || !bearer) {
    return json({ error: "Service authorization required" }, 401);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: trustedCron, error: cronAuthError } = await db.rpc(
    "verify_rewards_cron_token",
    { p_token: bearer },
  );
  if (cronAuthError || trustedCron !== true) {
    return json({ error: "Invalid referral scheduler credential" }, 401);
  }

  const { data: claimed, error: claimError } = await db.rpc(
    "claim_pending_referral_notifications",
    { p_limit: 20 },
  );
  if (claimError) {
    return json({ error: "Unable to claim referral notifications", detail: claimError.message }, 500);
  }

  let sent = 0;
  let pending = 0;
  let failed = 0;
  const results: Array<{ id: string; status: string; whatsapp: string; email: string }> = [];

  for (const item of (claimed || []) as QueueItem[]) {
    const [customerResult, guestResult, voucherResult] = await Promise.all([
      db.from("customers")
        .select("full_name, phone, email")
        .eq("id", item.referrer_customer_id)
        .maybeSingle(),
      db.from("guests")
        .select("name")
        .eq("id", item.guest_id)
        .maybeSingle(),
      db.from("rewards_wallet")
        .select("voucher_code")
        .eq("customer_id", item.referrer_customer_id)
        .eq("source_customer_id", item.referred_customer_id)
        .eq("source_guest_id", item.guest_id)
        .eq("reward_type", "SKIP_THE_QUEUE")
        .maybeSingle(),
    ]);

    const customer = customerResult.data as Customer | null;
    const friend = guestResult.data as Guest | null;
    const voucherCode = voucherResult.data?.voucher_code as string | undefined;
    const lookupError = customerResult.error || guestResult.error || voucherResult.error;

    if (lookupError || !customer || !friend || !voucherCode) {
      const attempts = Number(item.attempt_count || 0);
      const status = attempts >= 5 ? "failed" : "pending";
      await db.from("referral_notifications").update({
        status,
        locked_at: null,
        next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60000).toISOString(),
        last_error: lookupError?.message || "Referrer, referred guest or Fast Pass voucher is unavailable",
        updated_at: new Date().toISOString(),
      }).eq("id", item.id);
      if (status === "failed") failed++; else pending++;
      results.push({ id: item.id, status, whatsapp: item.whatsapp_status, email: item.email_status });
      continue;
    }

    const eventName = safeText(item.event_name || "the event");
    let whatsappStatus = item.whatsapp_status;
    let emailStatus = item.email_status;
    const errors: string[] = [];

    if (whatsappStatus === "pending" || whatsappStatus === "failed") {
      const delivery = await deliverWhatsApp(customer, friend, eventName, voucherCode);
      whatsappStatus = delivery.status;
      if (delivery.error) errors.push(delivery.error);
    }
    if (emailStatus === "pending" || emailStatus === "failed") {
      const delivery = await deliverEmail(customer, friend, eventName, voucherCode);
      emailStatus = delivery.status;
      if (delivery.error) errors.push(delivery.error);
    }

    const complete =
      (whatsappStatus === "sent" || whatsappStatus === "skipped") &&
      (emailStatus === "sent" || emailStatus === "skipped");
    const attempts = Number(item.attempt_count || 0);
    const status = complete ? "sent" : attempts >= 5 ? "failed" : "pending";

    const { error: updateError } = await db.from("referral_notifications").update({
      status,
      whatsapp_status: whatsappStatus,
      email_status: emailStatus,
      locked_at: null,
      next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60000).toISOString(),
      last_error: errors.length ? errors.join(" | ").slice(0, 1000) : null,
      sent_at: complete ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq("id", item.id);

    if (updateError) {
      failed++;
      results.push({ id: item.id, status: "update_failed", whatsapp: whatsappStatus, email: emailStatus });
    } else {
      if (complete) sent++;
      else if (status === "failed") failed++;
      else pending++;
      results.push({ id: item.id, status, whatsapp: whatsappStatus, email: emailStatus });
    }
  }

  return json({ success: true, claimed: (claimed || []).length, sent, pending, failed, results });
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleReferralNotifications);
}