// ─────────────────────────────────────────────────────────────────────────────
// PULSEA — Email Notification Edge Function (via Resend)
// Deploy: supabase functions deploy send-email
// ─────────────────────────────────────────────────────────────────────────────

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  event_name: string;
}

export function json(data: unknown, status = 200, origin = "*"): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
    },
  });
}

export async function handleSendEmail(req: Request): Promise<Response> {
  const origin = Deno.env.get("ALLOWED_ORIGIN") || "*";

  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, origin);
  }

  const authHeader = req.headers.get("Authorization") || "";
  const expectedKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!expectedKey || !authHeader.startsWith("Bearer ") || authHeader.slice(7) !== expectedKey) {
    return json({ error: "Unauthorized" }, 401, origin);
  }

  let body: EmailPayload;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400, origin);
  }

  const { to, subject, html, event_name } = body;

  if (!to || !subject || !html) {
    return json({ error: "Missing required fields: to, subject, html" }, 400, origin);
  }

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const resendFrom = Deno.env.get("RESEND_FROM") || "PULSEA Tickets <onboarding@resend.dev>";

  if (!resendKey) {
    return json({ error: "Email credentials not configured in secrets" }, 500, origin);
  }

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
  } catch (err) {
    return json({ error: "Failed to reach Resend API", detail: String(err) }, 502, origin);
  }

  const resendData = await resendRes.json();

  if (!resendRes.ok) {
    console.error(`Resend error [${event_name}]:`, JSON.stringify(resendData));
    return json(
      { error: "Resend rejected the request", detail: resendData },
      resendRes.status,
      origin,
    );
  }

  return json({ success: true, email_id: resendData?.id }, 200, origin);
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleSendEmail);
}
