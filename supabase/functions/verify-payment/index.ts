import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>\\"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
);

async function deliverEmail(
  db: SupabaseClient,
  guest: { id: string; name: string; ticket_type: string; code: string },
  intent: any,
) {
  if (!intent.buyer_email) return;

  const claim = await db.rpc("claim_ticket_email_delivery", { p_reference: intent.reference });
  if (claim.error) throw new Error(claim.error.message);
  const claimed = Array.isArray(claim.data) ? claim.data[0] : claim.data;
  if (!claimed) return;

  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) {
    await db.from("payment_intents").update({
      email_status: "failed",
      email_last_error: "RESEND_API_KEY not configured",
    }).eq("reference", intent.reference);
    throw new Error("RESEND_API_KEY is not configured");
  }

  const from = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";
  const base = Deno.env.get("PUBLIC_TICKET_BASE_URL")?.replace(/\/+$/, "");
  const url = base
    ? `${base}/ticket.html?code=${encodeURIComponent(guest.code)}`
    : null;
  const link = url
    ? `<p><a href="${esc(url)}">Open your ticket</a></p>`
    : `<p>Your ticket code: <strong>${esc(guest.code)}</strong></p>`;
  const html =
    `<p>Hi ${esc(guest.name)},</p><p>Your ${esc(guest.ticket_type)} ticket for ${esc(intent.event_name || "your PULSEA event")} is confirmed.</p>${link}<p>Ticket code: <strong>${esc(guest.code)}</strong></p><p>Keep this ticket available at the door.</p>`;

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `ticket-confirmation/${guest.id}`,
      },
      body: JSON.stringify({
        from,
        to: [intent.buyer_email],
        subject: `Your ${guest.ticket_type} Ticket — ${guest.code}`,
        html,
      }),
    });
    const p = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Resend ${r.status}: ${JSON.stringify(p)}`);
    await db.from("payment_intents").update({
      email_status: "sent",
      email_sent_at: new Date().toISOString(),
      email_provider_id: p?.id ?? null,
      email_claimed_at: null,
      email_last_error: null,
    }).eq("reference", intent.reference);
  } catch (e) {
    await db.from("payment_intents").update({
      email_status: "failed",
      email_claimed_at: new Date().toISOString(),
      email_last_error: String(e).slice(0, 1000),
    }).eq("reference", intent.reference);
    throw e;
  }
}

async function getTicket(db: SupabaseClient, guestId: string) {
  const { data, error } = await db.from("guests")
    .select("id, name, phone, email, ticket_type, plus_ones, price, code, checked_in")
    .eq("id", guestId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Payment service is not configured" }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  if (!/^[A-Za-z0-9_.=-]{1,100}$/.test(reference)) return json({ error: "Invalid reference" }, 400);

  const db = createClient(url, service);
  const { data: intent, error: intentErr } = await db.from("payment_intents")
    .select("*").eq("reference", reference).maybeSingle();

  if (intentErr) return json({ error: "Unable to load payment intent" }, 500);
  if (!intent) return json({ error: "Unknown payment reference" }, 404);

  if (intent.status === "expired" ||
      (intent.status === "pending" && new Date(intent.expires_at).getTime() <= Date.now())) {
    return json({ success: false, reason: "intent_expired" }, 409);
  }

  let guest = intent.guest_id ? await getTicket(db, intent.guest_id) : null;

  if (intent.status === "confirmed" && guest) {
    try { await deliverEmail(db, guest, intent); } catch (e) { console.error("email delivery", e); }
    return json({
      success: true,
      created: false,
      ticket: guest,
      payment: { reference, status: "success", amount: intent.expected_amount_cents, currency: intent.currency },
    });
  }

  if (intent.status !== "pending") {
    return json({ success: false, reason: "invalid_intent_state" }, 409);
  }

  // PayFast's ITN is the authoritative confirmation path. The browser must
  // never be allowed to claim that a payment succeeded by itself.
  return json({ success: false, reason: "payment_pending", retryable: true }, 202);
});
