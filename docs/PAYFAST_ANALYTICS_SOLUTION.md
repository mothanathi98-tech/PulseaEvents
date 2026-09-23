# PULSEA PayFast Commission + Analytics Solution

## Decision

PULSEA uses PayFast Option B:

Customer -> PULSEA PayFast primary account -> Split Payments -> PULSEA commission + venue PayFast secondary account.

PayFast documents Split Payments as supporting a primary account that immediately splits a predetermined fixed amount, percentage, or combination to a secondary PayFast account. PayFast also describes the feature as suitable for event-ticketing platforms.

## Commission ownership

The venue-facing Admin must NOT be able to change its commission.

The commercial term is controlled by PULSEA during onboarding. It is stored in `public.venue_payment_settings`.

Example:

```sql
insert into public.venue_payment_settings (
  venue_id,
  commission_percentage,
  payfast_split_merchant_id
)
values (
  'VENUE_UUID',
  4,
  'VENUE_PAYFAST_MERCHANT_ID'
)
on conflict (venue_id) do update
set commission_percentage = excluded.commission_percentage,
    payfast_split_merchant_id = excluded.payfast_split_merchant_id,
    updated_at = now();
```

There are no authenticated INSERT/UPDATE/DELETE policies on this table. A venue owner/co-owner can only read the terms.

A future Pulsea internal admin can change the percentage, or the trusted onboarding SQL can be used. Venue users never get an editable commission field.

## Payment flow

1. Customer selects a ticket.
2. `create-payment-intent` resolves the venue.
3. The server reads the venue's commission percentage and PayFast split merchant ID.
4. The server calculates the commission in cents.
5. The server stores the commission percentage, commission amount and venue net amount on the payment intent as a historical snapshot.
6. The server creates the PayFast checkout with the venue as the split recipient.
7. PayFast ITN remains the authoritative payment confirmation path.
8. A later commission change affects new payment intents only.

Example for a R500 ticket at 4%:

Gross R500.00 -> Pulsea commission R20.00 -> venue share R480.00.

## Analytics performance

The existing analytics display stays visually the same.

The old implementation downloaded every guest row with `select("*")` and recalculated all summary numbers in the browser. The new implementation makes one venue-scoped Postgres RPC call: `get_venue_analytics_summary(venue_id)`.

The RPC returns the same core metrics plus:

- commission percentage
- commission amount
- revenue after Pulsea commission
- eight hourly check-in counts

The existing Revenue Breakdown card gains the commission and post-commission values without replacing the current cards, labels or overall layout.

A composite index on `guests(venue_id, checked_in_at)` supports time-based analytics, and realtime refreshes are debounced to prevent duplicate overlapping reloads during bursts of guest changes.

## Financial integrity

A commission change must never rewrite historical transactions.

When a payment intent is created, Pulsea stores:

- `commission_percentage`
- `commission_amount_cents`
- `venue_net_amount_cents`

Analytics for an existing event can therefore be compared against the commercial terms used at transaction time, while the current venue setting controls new payment intents.

## Onboarding

After a venue has its PayFast account, record its secondary merchant ID and agreed Pulsea commission using `docs/PAYFAST_VENUE_ONBOARDING.sql`.

PayFast private credentials must stay in trusted server-side secrets and must never be placed in the public client or committed to Git.
