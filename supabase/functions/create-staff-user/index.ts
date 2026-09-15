import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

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

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function getAdminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function handleCreateStaffUser(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json({ error: "Server configuration error" }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }

  const accessToken = authHeader.slice(7).trim();
  if (!accessToken) {
    return json({ error: "Unauthorized" }, 401);
  }

  const admin = getAdminClient();

  const { data: callerData, error: callerError } = await admin.auth.getUser(accessToken);
  if (callerError || !callerData.user) {
    return json({ error: "Unauthorized" }, 401);
  }

  const callerId = callerData.user.id;
  const { data: callerProfile, error: profileError } = await admin
    .from("profiles")
    .select("id, role, venue_id")
    .eq("id", callerId)
    .maybeSingle();

  if (profileError || !callerProfile) {
    return json({ error: "Caller profile not found" }, 403);
  }

  const callerRole = callerProfile.role;
  if (callerRole !== "owner" && callerRole !== "coowner") {
    return json({ error: "Only an owner or co-owner can create staff accounts" }, 403);
  }

  let body: { email?: string; password?: string; role?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const requestedRole = String(body.role || "").trim().toLowerCase();

  if (!email || !password || !requestedRole) {
    return json({ error: "Email, password and role are required" }, 400);
  }

  if (!isValidEmail(email)) {
    return json({ error: "Invalid email address" }, 400);
  }

  if (password.length < 8) {
    return json({ error: "Password must be at least 8 characters" }, 400);
  }

  if (!["owner", "coowner", "security"].includes(requestedRole)) {
    return json({ error: "Invalid role" }, 400);
  }

  if (requestedRole === "owner" && callerRole !== "owner") {
    return json({ error: "Only an owner can create another owner account" }, 403);
  }

  const venueId = callerProfile.venue_id || null;
  if (!venueId) {
    return json({ error: "Caller is not assigned to a venue" }, 403);
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (createError || !created.user) {
    return json({ error: createError?.message || "Could not create user" }, 400);
  }

  const newUserId = created.user.id;
  const { error: insertError } = await admin.from("profiles").insert({
    id: newUserId,
    email,
    role: requestedRole,
    venue_id: venueId,
  });

  if (insertError) {
    await admin.auth.admin.deleteUser(newUserId);
    return json({ error: "Could not create staff profile" }, 500);
  }

  return json({
    success: true,
    user: {
      id: newUserId,
      email,
      role: requestedRole,
      venue_id: venueId,
    },
  });
}

if (typeof Deno !== "undefined" && !import.meta.vitest) {
  Deno.serve(handleCreateStaffUser);
}
