import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>\\\"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function verifyPaystack(reference: string) {
  const key = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const r = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${key}` }, signal: controller.signal });
    const p = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`Paystack verify HTTP ${r.status}`);
    return p;
  } finally { clearTimeout(timer); }
}

async function deliverEmail(db: SupabaseClient, guest: { id: string; name: string; ticket_type: string; code: string }, intent: any) {
  if (!intent.buyer_email) return;
  const claim = await db.rpc("claim_ticket_email_delivery", { p_reference: intent.reference });
  if (claim.error) throw new Error(claim.error.message);
  const claimed = Array.isArray(claim.data) ? claim.data[0] : claim.data;
  if (!claimed) return;

  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) {
    await db.from("payment_intents").update({ email_status: "failed", email_last_error: "RESEND_API_KEY not configured" }).eq("reference", intent.reference);
    throw new Error("RESEND_API_KEY is not configured");
  }

  const from = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";
  const base = Deno.env.get("PUBLIC_TICKET_BASE_URL")?.replace(/\/+$/, "");
  const url = base ? `${base}/ticket.html?code=${encodeURIComponent(guest.code)}` : null;
  const link = url ? `<p><a href=\"${esc(url)}\">Open your ticket</a></p>` : `<p>Your ticket code: <strong>${esc(guest.code)}</strong></p>`;
  const html = `<p>Hi ${esc(guest.name)},</p><p>Your ${esc(guest.ticket_type)} ticket for ${esc(intent.event_name || "your PULSEA event")} is confirmed.</p>${link}<p>Ticket code: <strong>${esc(guest.code)}</strong></p><p>Keep this ticket available at the door.</p>`;

  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `ticket-confirmation/${guest.id}` }, body: JSON.stringify({ from, to: [intent.buyer_email], subject: `Your ${guest.ticket_type} Ticket — ${guest.code}`, html }) });
    const p = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Resend ${r.status}: ${JSON.stringify(p)}`);
    await db.from("payment_intents").update({ email_status: "sent", email_sent_at: new Date().toISOString(), email_provider_id: p?.id ?? null, email_claimed_at: null, email_last_error: null }).eq("reference", intent.reference);
  } catch (e) {
    await db.from("payment_intents").update({ email_status: "failed", email_claimed_at: new Date().toISOString(), email_last_error: String(e).slice(0, 1000) }).eq("reference", intent.reference);
    throw e;
  }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!url || !service || !paystackSecret) return json({ error: "Payment service is not configured" }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  if (!/^[A-Za-z0-9_.=-]{1,100}$/.test(reference)) return json({ error: "Invalid reference" }, 400);

  const db = createClient(url, service);
  const { data: intent, error: intentErr } = await db.from("payment_intents").select("*").eq("reference", reference).maybeSingle();
  if (intentErr) return json({ error: "Unable to load payment intent" }, 500);
  if (!intent) return json({ error: "Unknown payment reference" }, 404);

  if (intent.status === "expired" || (intent.status === "pending" && new Date(intent.expires_at).getTime() <= Date.now())) return json({ success: false, reason: "intent_expired" }, 409);

  let verified: any;
  try { verified = await verifyPaystack(reference); }
  catch (e) { console.error(e); return json({ success: false, reason: "paystack_error", retryable: true }, 502); }

  if (!verified?.status || !verified?.data) return json({ success: false, reason: "payment_not_successful" }, 200);
  const payment = verified.data;
  if (payment.reference !== reference) return json({ success: false, reason: "reference_mismatch" }, 409);
  if (payment.status !== "success") return json({ success: false, reason: "payment_not_successful", payment_status: payment.status }, 200);
  if (!payment.currency || payment.currency !== intent.currency) return json({ success: false, reason: "currency_mismatch" }, 409);

  if (payment.amount !== intent.expected_amount_cents) {
    await db.rpc("log_intrusion", { p_event_type: "amount_mismatch", p_ip_fingerprint: null, p_payload_sample: reference, p_user_agent: "verify-payment", p_notes: `expected ${intent.expected_amount_cents}, got ${payment.amount}` }).catch(() => {});
    return json({ success: false, reason: "amount_mismatch" }, 409);
  }

  const { data: result, error: finalizeErr } = await db.rpc("finalize_payment_ticket", {
    p_reference: reference,
    p_verified_reference: payment.reference,
    p_verified_status: payment.status,
    p_verified_amount_cents: payment.amount,
    p_verified_currency: payment.currency,
  });

  if (finalizeErr || !result || typeof result !== "object") {
    console.error("Atomic ticket finalization failed:", finalizeErr?.message);
    return json({ success: false, reason: "db_error", retryable: true }, 500);
  }

  if (!result.success) {
    const retryable = result.reason === "db_error";
    return json({ success: false, reason: result.reason, retryable }, retryable ? 500 : 409);
  }

  if (result.ticket) {
    try { await deliverEmail(db, result.ticket, intent); }
    catch (e) { console.error("email delivery", e); }
  }

  return json({ success: true, created: result.created ?? false, ticket: result.ticket ?? null, payment: { reference, status: "success", amount: payment.amount, currency: intent.currency } });
});
