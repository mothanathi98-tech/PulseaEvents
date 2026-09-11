import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const hashSalt = Deno.env.get("HONEYPOT_HASH_SALT") ?? "";

const db = createClient(supabaseUrl, serviceRoleKey);

function clean(value: unknown, max = 512) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max);
}

async function sha256Hex(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requestIp(req: Request) {
  return req.headers.get("cf-connecting-ip")
    ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? "unknown";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const eventType = clean(body.event_type || "probe", 32);
  const safeEventType = ["login_attempt", "probe", "invalid_path"].includes(eventType)
    ? eventType
    : "probe";

  const attemptedUsername = clean(body.username, 254);
  const path = clean(body.path || new URL(req.url).pathname, 512);
  const userAgent = clean(req.headers.get("user-agent"), 512);
  const ip = requestIp(req);
  const ipHash = await sha256Hex(`${hashSalt}:${ip}`);

  const { error } = await db.from("security_honeypot_events").insert({
    event_type: safeEventType,
    attempted_username: attemptedUsername || null,
    ip_hash: ipHash,
    user_agent: userAgent || null,
    path,
  });

  if (error) {
    console.error("honeypot event write failed", error.message);
  }

  // Never authenticate, reveal account state, or store a submitted password.
  return new Response(JSON.stringify({ ok: false, message: "Unable to complete request." }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
});
