import { createClient } from "jsr:@supabase/supabase-js@2";

interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  event_name?: string;
  code?: string;
  payment_ref?: string;
  reference?: string;
}

const json = (body: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

async function getAuthorizedUser(token: string) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey || !token) return null;

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
  });
  const { data } = await authClient.auth.getUser(token);
  return data?.user ?? null;
}

export async function handleSendEmail(req: Request): Promise<Response> {
  const origin = Deno.env.get("ALLOWED_ORIGIN") || "*";

  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
    });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);

  const authHeader = req.headers.get("Authorization") || "";
  const accessToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";

  // A public anon key is not an authenticated caller credential.
  const user = accessToken && accessToken !== anonKey
    ? await getAuthorizedUser(accessToken)
    : null;

  let body: EmailPayload;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400, origin);
  }

  const to = clean(body.to, 254).toLowerCase();
  const subject = clean(body.subject, 180);
  const html = clean(body.html, 200_000);
  const eventName = clean(body.event_name, 160);
  const code = clean(body.code, 80);
  const paymentRef = clean(body.payment_ref || body.reference, 120);

  if (!to || !subject || !html) {
    return json({ error: "Missing required fields: to, subject, html" }, 400, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Email service is not configured" }, 500, origin);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Ticket/payment proof is required for the public purchase flow. Authenticated
  // callers may send an existing payment/ticket reference as well.
  if (!paymentRef && !code && !user) {
    return json({ error: "Authenticated caller or ticket/payment reference required" }, 401, origin);
  }

  if (paymentRef || code) {
    let ticketMatch: { email?: string | null; payment_ref?: string | null } | null = null;
    let paymentMatch: { buyer_email?: string | null; reference?: string | null; status?: string | null } | null = null;

    if (paymentRef) {
      const { data } = await db
        .from("payment_intents")
        .select("buyer_email, reference, status")
        .eq("reference", paymentRef)
        .maybeSingle();
      paymentMatch = data;
    }

    if (code) {
      const { data } = await db
        .from("guests")
        .select("email, payment_ref")
        .eq("code", code)
        .maybeSingle();
      ticketMatch = data;
    }

    const verifiedEmail = paymentMatch?.buyer_email || ticketMatch?.email || null;
    const verifiedReference = paymentMatch?.reference || ticketMatch?.payment_ref || null;

    if (!verifiedEmail || verifiedEmail.toLowerCase() !== to) {
      return json({ error: "Ticket/payment record does not match recipient" }, 403, origin);
    }

    if (paymentMatch && !["success", "paid", "completed"].includes(String(paymentMatch.status || "").toLowerCase())) {
      return json({ error: "Payment is not confirmed" }, 403, origin);
    }

    if (paymentRef && verifiedReference !== paymentRef) {
      return json({ error: "Invalid payment reference" }, 403, origin);
    }
  }

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const resendFrom = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";
  if (!resendKey) return json({ error: "Email credentials not configured in secrets" }, 500, origin);

  let resendRes: Response;
  try {
    resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: resendFrom, to: [to], subject, html }),
    });
  } catch (error) {
    return json({ error: "Failed to reach Resend API", detail: String(error) }, 502, origin);
  }

  const resendData = await resendRes.json().catch(() => null);
  if (!resendRes.ok) {
    console.error(`Resend error [${eventName || "email"}]:`, JSON.stringify(resendData));
    return json({ error: "Resend rejected the request", detail: resendData }, resendRes.status, origin);
  }

  return json({ success: true, email_id: resendData?.id }, 200, origin);
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleSendEmail);
}
