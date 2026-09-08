import { describe, expect, it, vi } from "vitest";
import { getVenueSlug, resolvePublicTenant } from "../lib/tenant-router.js";

describe("Pulsea tenant router", () => {
  it("prefers the phase-1 venue query parameter", () => {
    const location = {
      search: "?venue=Synthetic-Venue-A",
      hostname: "pulsea.co.za",
      pathname: "/",
    };

    expect(getVenueSlug(location)).toBe("synthetic-venue-a");
  });

  it("can resolve a venue through the public routing RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        venue_id: "venue-a",
        venue_name: "Synthetic Venue A",
        venue_slug: "synthetic-venue-a",
        event_id: 1,
        event_slug: null,
        event_name: "STAGING EVENT A",
      }],
      error: null,
    });

    const sb = { rpc };
    const location = {
      search: "?venue=synthetic-venue-a",
      hostname: "pulsea.co.za",
      pathname: "/",
    };

    await expect(resolvePublicTenant(sb, location)).resolves.toMatchObject({
      venueSlug: "synthetic-venue-a",
      venueId: "venue-a",
      eventId: 1,
    });

    expect(rpc).toHaveBeenCalledWith("get_public_event_by_venue_slug", {
      p_slug: "synthetic-venue-a",
    });
  });

  it("fails closed when the URL has no tenant context", async () => {
    const sb = { rpc: vi.fn() };
    const location = {
      search: "",
      hostname: "pulsea.co.za",
      pathname: "/",
    };

    await expect(resolvePublicTenant(sb, location)).rejects.toThrow(
      "No Pulsea venue slug was provided in the URL."
    );
    expect(sb.rpc).not.toHaveBeenCalled();
  });
});
