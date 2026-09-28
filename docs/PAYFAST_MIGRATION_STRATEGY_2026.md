# PULSEA PayFast Migration & Percentage Pricing Strategy

## Current implementation status

The main branch already contains a PayFast checkout/ITN implementation. This feature branch hardens that implementation rather than creating a second payment system.

The migration target is:

Customer
-> Pulsea checkout
-> Supabase create-payment-intent
-> PayFast primary merchant (Pulsea)
-> PayFast ITN
-> Supabase finalization
-> ticket delivery

For venue settlement:

PayFast primary merchant (Pulsea)
-> exact fixed-cent split
-> venue PayFast merchant account

PayFast documents Split Payments as supporting a fixed amount, a percentage, or a combination. The direct setup payload is not part of the checkout signature. The PayFast developer documentation also requires ITN signature verification, source validation, amount comparison, and server-side confirmation before treating a payment as successful.

## Critical architecture rule

Pulsea's commission_percentage means the percentage retained by Pulsea.

Therefore:

- Gross ticket amount = customer payment
- Pulsea commission = gross x commission percentage
- Venue split = gross - Pulsea commission

The venue must never receive Pulsea's commission percentage as its split.

This branch sends the venue's exact net amount in cents. That also supports commercial rates such as 3.5%, because PayFast's percentage field is a whole-number percentage while its fixed split amount is specified in cents.

## Percentage pricing strategy

Keep the commercial rate in the venue payment settings, not in browser code or editable client-side fields.

Recommended data model:

- commission_percentage: numeric(5,2), 0-99
- payfast_split_merchant_id: venue PayFast merchant ID
- payment_intents.commission_percentage: immutable commercial snapshot
- payment_intents.commission_amount_cents: immutable transaction snapshot
- payment_intents.venue_net_amount_cents: immutable transaction snapshot

The transaction snapshot prevents a future pricing change from rewriting historical transaction economics.

## Simulation

### Example: R400 ticket, Pulsea commission 3.5%

- Gross: R400.00
- Pulsea commission: R400 x 3.5% = R14.00
- Venue split: R400 - R14 = R386.00

PayFast card pricing currently listed by PayFast is 3.2% + R2.00 per transaction, excluding VAT. On R400:

- 3.2% = R12.80
- Fixed fee = R2.00
- PayFast fee = R14.80 ex VAT
- Pulsea commission before PayFast cost = R14.00
- Pulsea contribution after that PayFast fee = -R0.80 before other Pulsea costs

This demonstrates why the commercial percentage cannot be selected without considering payment costs.

### Example: R400 ticket, Pulsea commission 5%

- Gross: R400.00
- Pulsea commission: R20.00
- Venue split: R380.00
- PayFast card fee: R14.80 ex VAT
- Pulsea contribution before other costs: R5.20 ex VAT

The same rate behaves differently at larger ticket values because PayFast's card pricing includes a fixed R2 component.

## Pricing strategy options to evaluate

### Option 1: Pure percentage

Pulsea charges a single percentage of each ticket transaction.

Pros:
- Easy for venues to understand.
- Revenue scales with ticket volume.
- No monthly subscription barrier.

Risk:
- Low-value tickets are heavily affected by PayFast's fixed R2 component.

### Option 2: Percentage with a minimum Pulsea fee

Pulsea uses a percentage but enforces a minimum rand amount per transaction.

This protects Pulsea on very small tickets but must be communicated clearly and represented consistently in the commercial agreement.

### Option 3: Percentage where the venue bears payment processing economics

The venue receives the gross ticket value less both:
1. Pulsea's agreed commission, and
2. the applicable PayFast processing cost.

This protects Pulsea's margin while preserving a simple customer ticket price.

This requires the split calculation to account for the agreed treatment of PayFast fees and should only be enabled after the commercial/legal treatment is confirmed.

### Option 4: Customer-facing service fee

A separately disclosed customer fee can be considered, but this must be checked against Pulsea's PayFast merchant agreement, consumer disclosures and applicable rules before implementation. PayFast's terms state that PayFast transaction fees are payable by the merchant.

Do not implement a customer-facing surcharge merely by adding the PayFast percentage to the ticket price.

## Rollout sequence

1. Keep this branch isolated from main.
2. Run unit tests for PayFast signatures, cents calculations and split construction.
3. Run the purchase-flow and security tests.
4. Run the analytics and commission architecture tests.
5. Run the GitHub Actions test suite through the feature branch pull request.
6. Create a PayFast Sandbox account.
7. Configure Sandbox Merchant ID, Merchant Key and passphrase as Supabase secrets.
8. Enable Split Payments and whitelist the venue's PayFast merchant ID on the relevant merchant account.
9. Run a real Sandbox purchase and verify:
   - PayFast checkout opens.
   - ITN reaches payfast-itn.
   - signature passes.
   - source IP passes.
   - PayFast server validation returns VALID.
   - gross amount matches the payment intent.
   - ticket is finalized once.
   - email/WhatsApp delivery remains unchanged.
   - venue receives the configured split.
   - Pulsea retains the configured commission.
10. Test cancellation, duplicate ITN, amount mismatch, invalid signature, expired intent and refund handling.
11. Only after Sandbox passes should live credentials be supplied.
12. Do not merge this branch into main until the live-account configuration and final Sandbox evidence are reviewed.

## Secrets to add later

Do not commit these values:

- PAYFAST_MERCHANT_ID
- PAYFAST_MERCHANT_KEY
- PAYFAST_PASSPHRASE
- PAYFAST_SANDBOX

The client must never receive the merchant key or passphrase.

## Current PayFast references

- PayFast custom integration documentation
- PayFast Split Payments documentation
- PayFast ITN documentation
- PayFast current fee schedule

These are external dependencies and should be rechecked immediately before production activation because fees, IP infrastructure and payment rules can change.
