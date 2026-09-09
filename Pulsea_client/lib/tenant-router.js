/*
 * Pulsea public tenant routing.
 *
 * Phase 1 deliberately supports query-string routing first:
 *   ?venue=synthetic-venue-a
 *
 * Path and subdomain parsing are kept in this same module so the client can
 * change transport later without changing tenant-resolution business logic.
 */

export function getVenueSlug(location = window.location) {
  const params = new URLSearchParams(location.search || "");
  const querySlug = params.get("venue");
  if (querySlug && querySlug.trim()) return querySlug.trim().toLowerCase();

  const host = (location.hostname || "").toLowerCase();
  const rootHost = "pulsea.co.za";
  if (host.endsWith(`.${rootHost}`)) {
    const subdomain = host.slice(0, -(rootHost.length + 1));
    if (subdomain && subdomain !== "www" && subdomain !== "app" && subdomain !== "admin" && subdomain !== "portal") {
      return subdomain;
    }
  }

  const parts = (location.pathname || "").split("/").filter(Boolean);
  if (parts.length > 0 && parts[0] !== "index.html" && parts[0] !== "ticket.html") {
    return decodeURIComponent(parts[0]).trim().toLowerCase();
  }

  return null;
}

export async function resolvePublicTenant(sb, location = window.location) {
  const slug = getVenueSlug(location);
  if (!slug) {
    throw new Error("No Pulsea venue slug was provided in the URL.");
  }

  const { data, error } = await sb.rpc("get_public_event_by_venue_slug", {
    p_slug: slug,
  });

  if (error) throw error;
  if (!Array.isArray(data) || data.length !== 1) {
    throw new Error(`Venue '${slug}' could not be resolved to exactly one public event.`);
  }

  return {
  venueSlug: slug,
  venueId: data[0].venue_id,
  venueName: data[0].venue_name,
  eventId: data[0].event_id,
  eventSlug: data[0].event_slug,
  event: {
    ...data[0],
    id: data[0].event_id,
    name: data[0].event_name,
    date: data[0].event_date,
    time: data[0].event_time,
    location: data[0].event_location,
  },
};
}
