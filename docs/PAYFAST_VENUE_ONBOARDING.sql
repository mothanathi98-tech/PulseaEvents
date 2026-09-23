-- PULSEA venue payment onboarding
-- Run from a trusted PULSEA/Supabase admin context.
-- Replace all placeholders before running.
-- Do NOT put PayFast Merchant Keys or passphrases in this file.

insert into public.venue_payment_settings (
  venue_id,
  commission_percentage,
  payfast_split_merchant_id
)
values (
  'VENUE_UUID'::uuid,
  COMMISSION_PERCENTAGE,
  'VENUE_PAYFAST_MERCHANT_ID'
)
on conflict (venue_id) do update
set commission_percentage = excluded.commission_percentage,
    payfast_split_merchant_id = excluded.payfast_split_merchant_id,
    updated_at = now();

-- To change a commercial term later, use a trusted PULSEA-only operation:
-- update public.venue_payment_settings
-- set commission_percentage = NEW_PERCENTAGE,
--     updated_at = now()
-- where venue_id = 'VENUE_UUID'::uuid;
