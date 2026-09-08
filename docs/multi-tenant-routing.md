# Pulsea Multi-Tenant Routing Contract

## Phase 0 — Architecture freeze

Pulsea uses this ownership hierarchy:

`Venue -> Events -> Admin / Client -> Tickets -> Payments / Scans / Analytics`

- **Venue** is the tenant boundary.
- A venue can own multiple events.
- **Admin** is venue-scoped. An authenticated venue admin can manage that venue's events and operational data, subject to role/RLS.
- **Client** is event-scoped. A public visitor enters a specific venue/event experience and can purchase a ticket for that event.
- `venue_id` is the authoritative tenant key for tenant-owned records.
- Public routing must resolve a venue from a stable public slug, then resolve the venue's public event. Numeric `public_event.id` values must never be used as tenant identity.

### Portal flow

The portal is the common access point:

`Pulsea Portal -> venue/event context -> Admin OR Client`

Admin continues to the venue-level dashboard. Client continues to the selected public event. The portal may carry event context, but it must not turn Admin into an event-only account.

### Migration/scale rule

Stay on Supabase while the product and tenant model mature. Around 50+ paying venues, begin measuring real load, database connections, storage, latency, webhook volume, reliability and cost. An AWS migration is triggered by evidence, not by venue count alone.

## Phase 1 — Public tenant routing

### Immediate test contract

Use query-string routing first so DNS is unchanged:

- `pulsea.co.za/?venue=synthetic-venue-a`
- `pulsea.co.za/?venue=synthetic-venue-b`

The public client must resolve the slug through `get_public_event_by_venue_slug`, retain the returned `venue_id` and event context, and use that context for downstream reads/writes/payment initialization.

### Later routing layers

1. Query parameter — testing only.
2. Path segment — e.g. `/synthetic-venue-a`.
3. Subdomain — e.g. `synthetic-venue-a.pulsea.co.za`.

Each layer must feed the same tenant-resolution function. Business logic should not care how the slug was obtained.

## Change/test gate

For every phase:

1. Inspect the existing implementation and identify the exact failure cause.
2. Propose the smallest viable solution.
3. Test the solution in isolation.
4. Test for regressions in the existing flow.
5. If regression occurs, stop and diagnose it before making another change.
6. Integrate only after both tests pass.
7. Re-run the previous phase's acceptance tests before proceeding.

Never compensate for an unexplained failure by adding another layer of code.
