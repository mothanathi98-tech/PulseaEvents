/**
 * Authoritative Admin tenant context.
 *
 * The browser may cache UI state, but tenant identity always comes from the
 * authenticated user's profile row in Supabase.
 */
export async function resolveAdminTenant(sb, userId) {
  if (!sb || !userId) throw new Error("Authenticated Admin user is required.");

  const { data, error } = await sb
    .from("profiles")
    .select("id, role, venue_id")
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data?.venue_id) throw new Error("Admin account is not assigned to a venue.");
  if (!data?.role) throw new Error("Admin account has no assigned role.");

  const context = {
    userId,
    role: data.role,
    venueId: data.venue_id,
  };

  globalThis.__PULSEA_ADMIN_TENANT__ = context;
  return context;
}

export function getAdminTenant() {
  return globalThis.__PULSEA_ADMIN_TENANT__ || null;
}

export function clearAdminTenant() {
  globalThis.__PULSEA_ADMIN_TENANT__ = null;
}
