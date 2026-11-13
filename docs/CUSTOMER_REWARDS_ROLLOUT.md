# Pulsea Events — Customer Rewards, Referrals and Partner Tiers

## Scope

This feature branch adds an additive rewards layer to the existing Pulsea Events data model. The current ticket record remains \`public.guests\`; the existing PayFast ITN and \`finalize_payment_ticket\` flow remain the payment authority.

The feature is developed on \`feature/customer-rewards-partner-tiers\`. The schema work has been applied to the connected \`pulsea-staging\` Supabase project only. Do not apply it to production until staging acceptance and the main-branch regression workflow are green.

## Reward rules

- Early Bird tier or a verified purchase at least 30 full days before \`event_start_at\`: mark the ticket, award the configured points (50 by default), and create the selected wallet perk.
- First-hour arrival: the database records the check-in time and awards the configured perk when the server timestamp is between event start and event start + 60 minutes, inclusive.
- Referral: the referred buyer receives R20 off at checkout. After the paid guest row is created, the referrer receives 100 points and one Skip-the-Queue Fast Pass. Repeated orders from the same referred customer do not repeatedly award the referral.
- Gold Partner: once the event was published at least 30 days before start and verified ticket count reaches at least 80% of capacity, the venue becomes Gold immediately. The next event receives the one-percentage-point Pulsea fee reduction and featured-banner credit.
- Post-event: only paid ticket holders with \`checked_in = true\` and a non-null \`checked_in_at\` qualify for the next-event discount voucher. No-shows are excluded.

## Required Supabase Edge Function secrets

Keep all credentials in Supabase Function Secrets / Vault. Never commit these values to Git.

Existing Pulsea integration secrets are reused:
- \`SUPABASE_URL\`
- \`SUPABASE_SERVICE_ROLE_KEY\`
- \`RESEND_API_KEY\`
- Optional \`RESEND_FROM\`
- \`META_PHONE_NUMBER_ID\`
- \`META_ACCESS_TOKEN\`

New template configuration:
- \`META_REFERRAL_TEMPLATE_NAME\`
- Optional \`META_REFERRAL_TEMPLATE_LANGUAGE\` (defaults to \`en\`)
- \`META_POST_EVENT_TEMPLATE_NAME\`
- Optional \`META_POST_EVENT_TEMPLATE_LANGUAGE\` (defaults to \`en\`)

The WhatsApp templates must be created and approved in Meta WhatsApp Manager before the workers can deliver them. The referral template expects four body parameters in this order:

1. Friend's name
2. Event name
3. Fast Pass voucher code
4. \`Skip-the-Queue Fast Pass\`

The post-event template expects three body parameters:

1. Event name
2. Next-event voucher code
3. Discount amount

The workers keep undelivered WhatsApp notifications in a retryable state when a template or Meta credential is missing. Email can still be delivered when Resend is configured.

## Schedules

All schedules are stored in Postgres Cron (UTC):
- \`pulsea-partner-tier-evaluation\`: \`0 8 * * *\` (10:00 AM Africa/Johannesburg).
- \`pulsea-post-event-rewards\`: \`1 8 * * *\` (10:01 AM Africa/Johannesburg).
- \`pulsea-referral-notifications\`: every minute.
- \`pulsea-release-expired-reward-reservations\`: every five minutes.

Internal worker requests use a random token held in Supabase Vault and verified by a service-role-only RPC. Do not expose or copy that token into client applications.

## Acceptance tests

Run:

- \`npm test\` for the JavaScript/TypeScript unit and integration suite.
- \`supabase/tests/003_customer_rewards_scenarios.test.sql\` against a disposable/staging database. It runs inside a transaction and rolls fixtures back.
- The GitHub Actions workflow \`Customer rewards and main compatibility tests\` runs the feature suite and separately checks out and runs the unchanged \`main\` test suite.

The SQL scenarios cover Early Bird, last-minute purchase, QR check-in, manual-code check-in, referral credit/outbox, no-show exclusion, live 80% Gold upgrade, late-listing Silver status, duplicate check-in, server-stamped check-in time, and preservation of the original publication timestamp.

## Compatibility and rollout notes

- The legacy \`get_ticket_by_code\` RPC is not removed. New ticket pages use additive \`get_ticket_by_code_v2\`.
- Main's legacy \`guests.checked_in\` / \`checked_in_at\` update continues to work. A database trigger replaces client timestamps with the server's clock before evaluating attendance rewards.
- Existing guests are linked to customer profiles without retroactively granting purchase points.
- The current checkout model stores a buyer and \`plus_ones\` on one guest/ticket row. It does not yet create multiple separately scannable ticket rows for one multi-ticket order. A group booking therefore remains one QR/backup code with plus-ones.
- Frontend changes are committed to this branch; the admin/client static sites have not been deployed by these changes.
