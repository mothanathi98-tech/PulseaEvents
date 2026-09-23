begin;
select plan(10);

create extension if not exists pgtap with schema extensions;

select tests.create_supabase_user('pulsea_payment_owner_a', 'pulsea_payment_owner_a@test.invalid');
select tests.create_supabase_user('pulsea_payment_owner_b', 'pulsea_payment_owner_b@test.invalid');

insert into public.venues (id, name, slug)
values
  ('33333333-3333-4333-8333-333333333333', 'PULSEA Payment Test A', 'pulsea-payment-a'),
  ('44444444-4444-4444-8444-444444444444', 'PULSEA Payment Test B', 'pulsea-payment-b');

insert into public.profiles (id, email, role, venue_id)
values
  (tests.get_supabase_uid('pulsea_payment_owner_a'), 'pulsea_payment_owner_a@test.invalid', 'owner', '33333333-3333-4333-8333-333333333333'),
  (tests.get_supabase_uid('pulsea_payment_owner_b'), 'pulsea_payment_owner_b@test.invalid', 'owner', '44444444-4444-4444-8444-444444444444');

insert into public.venue_payment_settings (
  venue_id, commission_percentage, payfast_split_merchant_id
)
values
  ('33333333-3333-4333-8333-333333333333', 4, 'TEST-VENUE-A'),
  ('44444444-4444-4444-8444-444444444444', 7, 'TEST-VENUE-B');

select tests.authenticate_as('pulsea_payment_owner_a');

select results_eq(
  $$select commission_percentage from public.venue_payment_settings
    where venue_id = '33333333-3333-4333-8333-333333333333'$$,
  $$select 4::smallint$$,
  'Venue A can read its commission'
);

select results_eq(
  $$select count(*)::bigint from public.venue_payment_settings
    where venue_id = '44444444-4444-4444-8444-444444444444'$$,
  $$select 0::bigint$$,
  'Venue A cannot read Venue B commission'
);

select results_eq(
  $$update public.venue_payment_settings
      set commission_percentage = 99
    where venue_id = '33333333-3333-4333-8333-333333333333'
    returning 1$$,
  $$select 1 where false$$,
  'Venue A cannot modify its commission'
);

select throws_ok(
  $$insert into public.venue_payment_settings (
      venue_id, commission_percentage, payfast_split_merchant_id
    ) values (
      '33333333-3333-4333-8333-333333333333', 1, 'ATTACK'
    )$$,
  '42501',
  'new row violates row-level security policy for table "venue_payment_settings"',
  'Venue A cannot insert payment settings'
);

select results_eq(
  $$delete from public.venue_payment_settings
      where venue_id = '33333333-3333-4333-8333-333333333333'
      returning 1$$,
  $$select 1 where false$$,
  'Venue A cannot delete payment settings'
);

select tests.authenticate_as('pulsea_payment_owner_b');

select results_eq(
  $$select commission_percentage from public.venue_payment_settings
    where venue_id = '44444444-4444-4444-8444-444444444444'$$,
  $$select 7::smallint$$,
  'Venue B can read its commission'
);

select results_eq(
  $$select count(*)::bigint from public.venue_payment_settings
    where venue_id = '33333333-3333-4333-8333-333333333333'$$,
  $$select 0::bigint$$,
  'Venue B cannot read Venue A commission'
);

select results_eq(
  $$update public.venue_payment_settings
      set commission_percentage = 1
    where venue_id = '44444444-4444-4444-8444-444444444444'
      and commission_percentage = 7
      returning 1$$,
  $$select 1 where false$$,
  'Venue B cannot modify its commission'
);

select results_eq(
  $$select count(*)::bigint from public.venue_payment_settings
    where venue_id in (
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444'
    ) and commission_percentage in (4, 7)$$,
  $$select 2::bigint$$,
  'Commission values remain unchanged after attempted venue writes'
);

select * from finish();
rollback;
