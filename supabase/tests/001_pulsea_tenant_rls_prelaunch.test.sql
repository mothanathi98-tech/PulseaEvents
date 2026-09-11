-- PULSEA pre-launch database authorization tests
-- Run against a dedicated local/test Supabase database with:
--   supabase test db
--
-- The tests use Supabase's database test helpers to create disposable users
-- and switch the simulated auth context. Every test transaction is rolled back.

begin;
select plan(17);

select tests.create_supabase_user('pulsea_owner_a', 'pulsea_owner_a@test.invalid');
select tests.create_supabase_user('pulsea_owner_b', 'pulsea_owner_b@test.invalid');
select tests.create_supabase_user('pulsea_security_a', 'pulsea_security_a@test.invalid');
select tests.create_supabase_user('pulsea_attacker', 'pulsea_attacker@test.invalid');

-- Tenant fixtures.
insert into public.venues (id, name, slug)
values
  ('11111111-1111-4111-8111-111111111111', 'PULSEA Test Venue A', 'pulsea-test-a'),
  ('22222222-2222-4222-8222-222222222222', 'PULSEA Test Venue B', 'pulsea-test-b');

insert into public.profiles (id, email, role, venue_id)
values
  (tests.get_supabase_uid('pulsea_owner_a'), 'pulsea_owner_a@test.invalid', 'owner', '11111111-1111-4111-8111-111111111111'),
  (tests.get_supabase_uid('pulsea_owner_b'), 'pulsea_owner_b@test.invalid', 'owner', '22222222-2222-4222-8222-222222222222'),
  (tests.get_supabase_uid('pulsea_security_a'), 'pulsea_security_a@test.invalid', 'security', '11111111-1111-4111-8111-111111111111'),
  (tests.get_supabase_uid('pulsea_attacker'), 'pulsea_attacker@test.invalid', 'security', '11111111-1111-4111-8111-111111111111');

insert into public.event_settings
  (venue_id, ev_name, price_early, price_general, price_vip)
values
  ('11111111-1111-4111-8111-111111111111', 'Venue A Event', 100, 150, 250),
  ('22222222-2222-4222-8222-222222222222', 'Venue B Event', 110, 160, 260);

insert into public.public_event
  (venue_id, slug, name)
values
  ('11111111-1111-4111-8111-111111111111', 'pulsea-event-a', 'Venue A Event'),
  ('22222222-2222-4222-8222-222222222222', 'pulsea-event-b', 'Venue B Event');

insert into public.guests
  (id, venue_id, name, phone, email, ticket_type, price, plus_ones, code, checked_in)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Guest A', '+27820000001', 'guest-a@test.invalid', 'General', 150, 0, 'TEST-A-001', false),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'Guest B', '+27820000002', 'guest-b@test.invalid', 'General', 160, 0, 'TEST-B-001', false);

select tests.authenticate_as('pulsea_owner_a');

select throws_ok(
  $$insert into public.profiles (id, email, role, venue_id)
    values (tests.get_supabase_uid('pulsea_attacker'), 'pulsea_attacker@test.invalid', 'owner', '11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'new row violates row-level security policy for table "profiles"',
  'A non-owner cannot self-promote another profile to owner through REST/RLS'
);

select results_eq(
  $$select count(*)::bigint from public.guests where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,
  array[0::bigint],
  'Venue A owner cannot read Venue B guest by ID'
);

select results_eq(
  $$select count(*)::bigint from public.event_settings where venue_id = '22222222-2222-4222-8222-222222222222'$$,
  array[0::bigint],
  'Venue A owner cannot read Venue B event settings'
);

select results_eq(
  $$select count(*)::bigint from public.public_event where venue_id = '22222222-2222-4222-8222-222222222222'$$,
  array[0::bigint],
  'Authenticated Venue A owner cannot read Venue B public event row'
);

select results_eq(
  $$update public.guests set name = 'Tampered B' where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' returning 1$$,
  $$values (1)$$,
  'Venue A owner gets no mutation rows when targeting Venue B guest'
);

select results_eq(
  $$delete from public.guests where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' returning 1$$,
  $$values (1)$$,
  'Venue A owner gets no delete rows when targeting Venue B guest'
);

select throws_ok(
  $$insert into public.guests (venue_id, name, phone, email, ticket_type, price, plus_ones, code, checked_in)
    values ('22222222-2222-4222-8222-222222222222', 'Injected B', '+27820000003', 'inject@test.invalid', 'General', 160, 0, 'TEST-INJECT-B', false)$$,
  '42501',
  'new row violates row-level security policy for table "guests"',
  'Venue A owner cannot insert a guest into Venue B'
);

select throws_ok(
  $$update public.guests
    set venue_id = '22222222-2222-4222-8222-222222222222'
    where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  '42501',
  'new row violates row-level security policy for table "guests"',
  'Venue A owner cannot reassign a Venue A guest into Venue B'
);

select throws_ok(
  $$insert into public.event_settings (venue_id, ev_name, price_early, price_general, price_vip)
    values ('22222222-2222-4222-8222-222222222222', 'Injected B', 1, 2, 3)$$,
  '42501',
  'new row violates row-level security policy for table "event_settings"',
  'Venue A owner cannot insert Venue B event settings'
);

select throws_ok(
  $$update public.event_settings
    set venue_id = '22222222-2222-4222-8222-222222222222'
    where venue_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  'new row violates row-level security policy for table "event_settings"',
  'Venue A owner cannot reassign event settings into Venue B'
);

select throws_ok(
  $$insert into public.public_event (venue_id, slug, name)
    values ('22222222-2222-4222-8222-222222222299', 'pulsea-injected-b', 'Injected B')$$,
  '42501',
  'new row violates row-level security policy for table "public_event"',
  'A malformed/non-member public event insert is denied by WITH CHECK'
);

select throws_ok(
  $$update public.public_event
    set venue_id = '22222222-2222-4222-8222-222222222222'
    where venue_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  'new row violates row-level security policy for table "public_event"',
  'Venue A owner cannot reassign public event into Venue B'
);

select tests.authenticate_as('pulsea_security_a');

select throws_ok(
  $$select public.update_public_event_lineup('[{"name":"Attacker DJ"}]')$$,
  'P0001',
  'Owner or coowner access required',
  'Security role cannot call owner-only lineup RPC'
);

select tests.authenticate_as('pulsea_owner_b');

select results_eq(
  $$select count(*)::bigint from public.guests where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,
  array[0::bigint],
  'Venue B owner cannot enumerate Venue A guest by ID'
);

select results_eq(
  $$update public.guests set checked_in = true where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' returning 1$$,
  $$values (1)$$,
  'Venue B owner cannot mutate Venue A guest'
);

select results_eq(
  $$delete from public.guests where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' returning 1$$,
  $$values (1)$$,
  'Venue B owner cannot delete Venue A guest'
);

select * from finish();
rollback;
