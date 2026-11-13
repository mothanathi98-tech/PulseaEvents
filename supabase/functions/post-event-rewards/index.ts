import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

type EventRow = {
  id: number;
  venue_id: string;
  name: string | null;
  event_start_at: string;
  published_at: string | null;
  post_event_discount_amount_cents: number | null;
};

type GuestRow = {
  id: string;
  customer_id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
};

type DeliveryRow = {
  id: string;
  email_status: "pending" | "sent" | "skipped" | "failed";
  whatsapp_status: "pending" | "sent" | "skipped" | "failed";
};

const META_API = "https://graph.facebook.com/v21.0";
const DAY_MS = 24 * 60 * 60 * 1000;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const normalizePhone = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("27")) return digits;
  if (digits.startsWith("0")) return "27" + digits.slice(1);
  return digits.length === 9 ? "27" + digits : digits;
};

const safeText = (value: unknown, max = 160) =>
  String(value ?? "").replace(/[<>]/g, "").slice(0, max);

function todayStartJohannesburg(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(parts + "T00:00:00+02:00");
}

function newVoucherCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "PUL-" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 12).toUpperCase();
}

async function sendEmail(
  delivery: DeliveryRow,
  guest: GuestRow,
  event: EventRow,
  voucherCode: string,
  db: SupabaseClient,
): Promise<"sent" | "pending" | "skipped" | "failed"> {
  if (!guest.email) return "skipped";
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";
  if (!apiKey) return "pending";

  const eventName = safeText(event.name || "the event");
  const html = [
    "<p>Hi " + safeText(guest.name) + ",</p>",
    "<p>Thank you for attending <strong>" + eventName + "</strong>.</p>",
    "<p>Your verified-attendee reward for the venue's next event is:</p>",
    '<p style="font-size:22px;font-weight:800;letter-spacing:2px">' + voucherCode + "</p>",
    "<p>Keep this code and enter it at checkout for your next event at this venue.</p>",
    "<p>Powered by PULSEA</p>",
  ].join("");

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "post-event/" + delivery.id + "/email",
      },
      body: JSON.stringify({
        from,
        to: [guest.email],
        subject: "Your " + eventName + " verified-attendee reward",
        html,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      await db.from("post_event_reward_deliveries")
        .update({ last_error: "Resend " + response.status + ": " + detail.slice(0, 400) })
        .eq("id", delivery.id);
      return "failed";
    }
    return "sent";
  } catch (error) {
    await db.from("post_event_reward_deliveries")
      .update({ last_error: String(error).slice(0, 500) })
      .eq("id", delivery.id);
    return "failed";
  }
}

async function sendWhatsAppTemplate(
  delivery: DeliveryRow,
  guest: GuestRow,
  event: EventRow,
  voucherCode: string,
  discountCents: number,
  db: SupabaseClient,
): Promise<"sent" | "pending" | "skipped" | "failed"> {
  if (!guest.phone) return "skipped";

  const phoneNumberId = Deno.env.get("META_PHONE_NUMBER_ID");
  const accessToken = Deno.env.get("META_ACCESS_TOKEN");
  const templateName = Deno.env.get("META_POST_EVENT_TEMPLATE_NAME");
  const language = Deno.env.get("META_POST_EVENT_TEMPLATE_LANGUAGE") || "en";
  if (!phoneNumberId || !accessToken || !templateName) return "pending";

  try {
    const response = await fetch(META_API + "/" + phoneNumberId + "/messages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: normalizePhone(guest.phone),
        type: "template",
        template: {
          name: templateName,
          language: { code: language },
          components: [{
            type: "body",
            parameters: [
              { type: "text", text: safeText(event.name || "the event") },
              { type: "text", text: voucherCode },
              { type: "text", text: "R" + (discountCents / 100).toFixed(2) },
            ],
          }],
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      await db.from("post_event_reward_deliveries")
        .update({ last_error: "Meta " + response.status + ": " + detail.slice(0, 400) })
        .eq("id", delivery.id);
      return "failed";
    }
    return "sent";
  } catch (error) {
    await db.from("post_event_reward_deliveries")
      .update({ last_error: String(error).slice(0, 500) })
      .eq("id", delivery.id);
    return "failed";
  }
}

async function ensureVoucher(
  db: SupabaseClient,
  event: EventRow,
  guest: GuestRow,
): Promise<{ id: string; voucher_code: string } | null> {
  if (!guest.customer_id) return null;

  const { data: existing, error: existingError } = await db
    .from("rewards_wallet")
    .select("id, voucher_code")
    .eq("source_guest_id", guest.id)
    .eq("reward_type", "NEXT_EVENT_DISCOUNT")
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return existing;

  const voucherCode = newVoucherCode();
  const discountCents = Math.max(0, Number(event.post_event_discount_amount_cents ?? 2000));
  const expiryDate = new Date(Date.now() + 365 * DAY_MS).toISOString();

  const { data: inserted, error: insertError } = await db
    .from("rewards_wallet")
    .insert({
      voucher_code: voucherCode,
      customer_id: guest.customer_id,
      venue_id: event.venue_id,
      source_guest_id: guest.id,
      reward_type: "NEXT_EVENT_DISCOUNT",
      status: "active",
      discount_amount_cents: discountCents,
      expiry_date: expiryDate,
    })
    .select("id, voucher_code")
    .single();

  if (insertError) {
    const { data: retry } = await db
      .from("rewards_wallet")
      .select("id, voucher_code")
      .eq("source_guest_id", guest.id)
      .eq("reward_type", "NEXT_EVENT_DISCOUNT")
      .maybeSingle();
    if (retry) return retry;
    throw insertError;
  }
  return inserted;
}

export async function handlePostEventRewards(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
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
    return json({ error: "Invalid post-event scheduler credential" }, 401);
  }

  const cutoff = todayStartJohannesburg().toISOString();
  const { data: events, error: eventError } = await db
    .from("public_event")
    .select("id, venue_id, name, event_start_at, published_at, post_event_discount_amount_cents")
    .not("event_start_at", "is", null)
    .lt("event_start_at", cutoff)
    .is("post_event_rewards_processed_at", null);

  if (eventError) return json({ error: "Could not load completed events", detail: eventError.message }, 500);

  const summary: Array<{ eventId: number; eligible: number; notified: number; pending: number }> = [];

  for (const event of (events || []) as EventRow[]) {
    const publishedAt = event.published_at || event.event_start_at;
    const { data: guests, error: guestError } = await db
      .from("guests")
      .select("id, customer_id, name, email, phone")
      .eq("venue_id", event.venue_id)
      .eq("checked_in", true)
      .not("checked_in_at", "is", null);

    if (guestError) {
      console.error("attendee query failed", event.id, guestError);
      summary.push({ eventId: event.id, eligible: 0, notified: 0, pending: 1 });
      continue;
    }

    let notified = 0;
    let pending = 0;

    for (const guest of (guests || []) as GuestRow[]) {
      if (!guest.customer_id) continue;

      const voucher = await ensureVoucher(db, event, guest);
      if (!voucher) continue;

      const { data: savedDelivery, error: deliveryError } = await db
        .from("post_event_reward_deliveries")
        .upsert({
          event_id: event.id,
          event_published_at: publishedAt,
          guest_id: guest.id,
          customer_id: guest.customer_id,
          voucher_id: voucher.id,
        }, {
          onConflict: "event_id,event_published_at,guest_id",
          ignoreDuplicates: true,
        })
        .select("id, email_status, whatsapp_status")
        .maybeSingle();

      if (deliveryError) {
        console.error("delivery row upsert failed", guest.id, deliveryError);
        pending++;
        continue;
      }

      let delivery = savedDelivery as DeliveryRow | null;
      if (!delivery) {
        const { data: existingDelivery } = await db
          .from("post_event_reward_deliveries")
          .select("id, email_status, whatsapp_status")
          .eq("event_id", event.id)
          .eq("event_published_at", publishedAt)
          .eq("guest_id", guest.id)
          .maybeSingle();
        delivery = existingDelivery as DeliveryRow | null;
      }
      if (!delivery) {
        pending++;
        continue;
      }

      const voucherAmount = Math.max(0, Number(event.post_event_discount_amount_cents ?? 2000));
      let emailStatus = delivery.email_status;
      let whatsappStatus = delivery.whatsapp_status;

      if (emailStatus === "pending" || emailStatus === "failed") {
        emailStatus = await sendEmail(delivery, guest, event, voucher.voucher_code, db);
      }
      if (whatsappStatus === "pending" || whatsappStatus === "failed") {
        whatsappStatus = await sendWhatsAppTemplate(
          delivery, guest, event, voucher.voucher_code, voucherAmount, db
        );
      }

      const { error: updateError } = await db
        .from("post_event_reward_deliveries")
        .update({
          email_status: emailStatus,
          whatsapp_status: whatsappStatus,
          notified_at: emailStatus === "sent" || whatsappStatus === "sent" ? new Date().toISOString() : null,
        })
        .eq("id", delivery.id);

      if (updateError) {
        console.error("delivery status update failed", delivery.id, updateError);
        pending++;
      } else if (emailStatus === "pending" || emailStatus === "failed" ||
                 whatsappStatus === "pending" || whatsappStatus === "failed") {
        pending++;
      } else {
        notified++;
      }
    }

    if (pending === 0) {
      const { error: markError } = await db
        .from("public_event")
        .update({ post_event_rewards_processed_at: new Date().toISOString() })
        .eq("id", event.id);
      if (markError) {
        console.error("could not mark event processed", event.id, markError);
        pending++;
      }
    }

    summary.push({
      eventId: event.id,
      eligible: (guests || []).length,
      notified,
      pending,
    });
  }

  return json({ success: true, cutoff, events: summary });
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handlePostEventRewards);
}