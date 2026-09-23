import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  PAYFAST_LIVE_VALIDATE_URL,
  PAYFAST_SANDBOX_VALIDATE_URL,
  amountToCents,
  isAllowedPayFastIp,
  verifyNotificationSignature,
} from "../_shared/payfast.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

function getSourceIp(req: Request): string {
  return req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "";
}

async function validateWithPayFast(rawBody: string, sandbox: boolean): Promise<boolean> {
  const validationUrl = sandbox
    ? PAYFAST_SANDBOX_VALIDATE_URL
    : PAYFAST_LIVE_VALIDATE_URL;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(validationUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: rawBody,
      signal: controller.signal,
    });
    const text = (await response.text()).trim();
    if (!response.ok) throw new Error(`PayFast validation HTTP ${response.status}`);
    return text === "VALID";
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const merchantId = Deno.env.get("PAYFAST_MERCHANT_ID")?.trim();
  const passphrase = Deno.env.get("PAYFAST_PASSPHRASE")?.trim();
  const sandbox = (Deno.env.get("PAYFAST_SANDBOX") || "true").toLowerCase() === "true";

  if (!supabaseUrl || !serviceRoleKey || !merchantId || !passphrase) {
    return json({ error: "PayFast ITN is not configured" }, 500);
  }

  const rawBody = await req.text();
  if (!rawBody) return json({ error: "Empty ITN body" }, 400);

  const params = new URLSearchParams(rawBody);
  const postedMerchantId = params.get("merchant_id")?.trim() || "";
  const reference = params.get("m_payment_id")?.trim() || "";
  const status = params.get("payment_status")?.trim().toUpperCase() || "";
  const receivedSignature = params.get("signature")?.trim() || "";
  const sourceIp = getSourceIp(req);

  if (postedMerchantId !== merchantId) {
    return json({ error: "Merchant mismatch" }, 403);
  }

  if (!sourceIp || !isAllowedPayFastIp(sourceIp)) {
    return json({ error: "Untrusted ITN source" }, 403);
  }

  if (!verifyNotificationSignature(rawBody, receivedSignature, passphrase)) {
    return json({ error: "Invalid ITN signature" }, 403);
  }

  if (!/^[A-Za-z0-9_.=-]{1,100}$/.test(reference)) {
    return json({ error: "Invalid payment reference" }, 400);
  }

  // Confirm the notification against PayFast itself before changing local state.
  let validated: boolean;
  try {
    validated = await validateWithPayFast(rawBody, sandbox);
  } catch (error) {
    console.error("PayFast validation request failed:", error);
    return json({ error: "PayFast validation unavailable", retryable: true }, 503);
  }
  if (!validated) return json({ error: "PayFast notification was not validated" }, 400);

  const db = createClient(supabaseUrl, serviceRoleKey);
  const { data: intent, error: intentError } = await db.from("payment_intents")
    .select("reference, expected_amount_cents, currency, status, expires_at, guest_id")
    .eq("reference", reference)
    .maybeSingle();

  if (intentError) return json({ error: "Unable to load payment intent", retryable: true }, 500);
  if (!intent) return json({ error: "Unknown payment reference" }, 404);

  if (status !== "COMPLETE") {
    return json({ received: true, ignored: true, payment_status: status });
  }

  const grossCents = amountToCents(params.get("amount_gross") || "");
  if (grossCents === null || grossCents !== intent.expected_amount_cents) {
    await db.rpc("log_intrusion", {
      p_event_type: "payfast_amount_mismatch",
      p_ip_fingerprint: sourceIp || null,
      p_payload_sample: reference,
      p_user_agent: "payfast-itn",
      p_notes: `expected ${intent.expected_amount_cents}, got ${grossCents}`,
    }).catch(() => {});
    return json({ error: "Amount mismatch" }, 409);
  }

  if (intent.status === "expired" ||
      (intent.status === "pending" && new Date(intent.expires_at).getTime() <= Date.now())) {
    return json({ error: "Payment intent expired" }, 409);
  }

  const { data: result, error: finalizeError } = await db.rpc("finalize_payment_ticket", {
    p_reference: reference,
    p_verified_reference: reference,
    p_verified_status: "success",
    p_verified_amount_cents: grossCents,
    p_verified_currency: intent.currency,
  });

  if (finalizeError || !result || typeof result !== "object") {
    console.error("PayFast ticket finalization failed:", finalizeError?.message);
    return json({ error: "Ticket finalization failed", retryable: true }, 500);
  }

  if (!result.success) {
    const retryable = result.reason === "db_error";
    return json({ success: false, reason: result.reason, retryable }, retryable ? 500 : 409);
  }

  return json({
    success: true,
    created: result.created ?? false,
    reference,
    payment_status: status,
  });
});
