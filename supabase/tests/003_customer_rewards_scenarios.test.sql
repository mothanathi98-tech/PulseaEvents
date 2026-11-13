-- Scenario A-H regression test for Pulsea's rewards triggers and RPCs.
-- Safe to execute against staging: every fixture is rolled back at the end.

begin;
set local request.jwt.claims = '{"role":"service_role"}';

do $test$
declare
  v_suffix text := replace(gen_random_uuid()::text, '-', '');
  v_early_venue uuid := gen_random_uuid();
  v_first_venue uuid := gen_random_uuid();
  v_late_venue uuid := gen_random_uuid();
  v_gold_venue uuid := gen_random_uuid();
  v_silver_venue uuid := gen_random_uuid();
  v_event_id integer;
  v_first_event_start timestamptz;
  v_late_event_start timestamptz;
  v_original_published_at timestamptz;
  v_past_event_start timestamptz :=
    (date_trunc('day', now() at time zone 'Africa/Johannesburg') - interval '1 day'
      + interval '20 hours') at time zone 'Africa/Johannesburg';
  v_early_guest uuid;
  v_first_guest uuid;
  v_duplicate jsonb;
  v_first_result jsonb;
  v_late_result jsonb;
  v_referrer uuid := gen_random_uuid();
  v_referral_guest uuid;
  v_referral_points integer;
  v_early_customer uuid;
  v_early_points integer;
  v_attended integer;
  v_server_checkin timestamptz;
  v_legacy_first_hour boolean;
  v_reward_count integer;
  v_tier jsonb;
  v_silver_tier jsonb;
  i integer;
begin
  -- Publication timestamp stays fixed when an organiser edits an existing event.
  insert into public.venues(id, name, slug)
  values (v_early_venue, 'Rewards Test Early Venue', 'test-early-' || v_suffix);

  insert into public.public_event(
    venue_id, slug, name, countdown_target, event_start_at, published_at,
    total_capacity, early_bird_reward_type, first_hour_reward_type
  )
  values (
    v_early_venue, 'test-early-' || v_suffix, 'Rewards Test Early Event',
    now() + interval '36 days', now() + interval '36 days', now() - interval '36 days',
    100, 'FREE_WELCOME_DRINK', 'VIP_WRISTBAND'
  )
  returning published_at into v_original_published_at;

  update public.public_event
  set countdown_target = countdown_target + interval '15 minutes'
  where venue_id = v_early_venue;

  if (select published_at from public.public_event where venue_id = v_early_venue)
      is distinct from v_original_published_at then
    raise exception 'Publication timestamp failed: a settings edit reset the event listing clock';
  end if;

  delete from public.public_event where venue_id = v_early_venue;
  delete from public.venues where id = v_early_venue;

  -- A: Early Bird buyer / 36 days before doors; B: last-minute General buyer.
  insert into public.venues(id, name, slug)
  values (v_early_venue, 'Rewards Test Early Venue', 'test-early-' || v_suffix);

  insert into public.public_event(
    venue_id, slug, name, countdown_target, event_start_at, published_at,
    total_capacity, early_bird_reward_type, first_hour_reward_type
  )
  values (
    v_early_venue, 'test-early-' || v_suffix, 'Rewards Test Early Event',
    now() + interval '36 days', now() + interval '36 days', now(),
    100, 'FREE_WELCOME_DRINK', 'VIP_WRISTBAND'
  )
  returning id into v_event_id;

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_early_venue, 'Early Bird Scenario A', '082' || right(v_suffix, 7),
    'early-' || v_suffix || '@test.invalid', 'Early Bird', 80, 0,
    'TEST-EARLY-' || left(v_suffix, 12), false, now()
  )
  returning id, customer_id into v_early_guest, v_early_customer;

  if not (select is_early_bird and reward_unlocked and early_bird_reward_unlocked
          from public.guests where id = v_early_guest) then
    raise exception 'Scenario A failed: early-bird reward was not unlocked';
  end if;

  select total_points into v_early_points
  from public.customers where id = v_early_customer;
  if v_early_points <> 50 then
    raise exception 'Scenario A failed: expected 50 points, got %', v_early_points;
  end if;

  select count(*) into v_reward_count
  from public.rewards_wallet
  where source_guest_id = v_early_guest and reward_type = 'FREE_WELCOME_DRINK';
  if v_reward_count <> 1 then
    raise exception 'Scenario A failed: welcome-drink voucher not created exactly once';
  end if;

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_early_venue, 'Last Minute Scenario B', '083' || right(v_suffix, 7),
    'latebuy-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-LAST-' || left(v_suffix, 12), false, now() + interval '35 days 22 hours'
  );

  if (select reward_unlocked from public.guests
      where email = 'latebuy-' || v_suffix || '@test.invalid') then
    raise exception 'Scenario B failed: last-minute General buyer received early-bird reward';
  end if;

  -- D/E: A verified referred buyer only credits a different referrer after a paid intent.
  insert into public.customers(
    id, full_name, email, email_normalized, referral_code
  )
  values (
    v_referrer, 'Referral Test Owner', 'referrer-' || v_suffix || '@test.invalid',
    'referrer-' || v_suffix || '@test.invalid', 'REF' || left(v_suffix, 10)
  );

  insert into public.payment_intents(
    reference, venue_id, ticket_type, expected_amount_cents, currency,
    buyer_name, buyer_email, buyer_phone, plus_ones, event_name,
    status, expires_at, referred_by_customer_id, event_id
  )
  values (
    'reward-test-' || v_suffix, v_early_venue, 'VIP', 20000, 'ZAR',
    'Referral Buyer Scenario E', 'refbuyer-' || v_suffix || '@test.invalid',
    '084' || right(v_suffix, 7), 0, 'Rewards Test Early Event',
    'pending', now() + interval '1 hour', v_referrer, v_event_id
  );

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at, payment_ref
  )
  values (
    v_early_venue, 'Referral Buyer Scenario E', '084' || right(v_suffix, 7),
    'refbuyer-' || v_suffix || '@test.invalid', 'VIP', 200, 0,
    'TEST-REF-' || left(v_suffix, 12), false, now(), 'reward-test-' || v_suffix
  )
  returning id into v_referral_guest;

  select total_points into v_referral_points
  from public.customers where id = v_referrer;
  if v_referral_points <> 100 then
    raise exception 'Scenario E failed: referrer should receive exactly 100 points, got %', v_referral_points;
  end if;

  select count(*) into v_reward_count
  from public.rewards_wallet
  where customer_id = v_referrer
    and source_guest_id = v_referral_guest
    and reward_type = 'SKIP_THE_QUEUE';
  if v_reward_count <> 1 then
    raise exception 'Scenario E failed: referrer fast-pass voucher was not created';
  end if;

  select count(*) into v_reward_count
  from public.referral_notifications
  where guest_id = v_referral_guest
    and referrer_customer_id = v_referrer
    and referred_customer_id = (
      select customer_id from public.guests where id = v_referral_guest
    );
  if v_reward_count <> 1 then
    raise exception 'Scenario E failed: verified referral notification was not enqueued exactly once';
  end if;

  -- C/D: QR and manual code entry share the same check_in_guest path.
  insert into public.venues(id, name, slug)
  values (v_first_venue, 'Rewards Test First Hour Venue', 'test-first-' || v_suffix);

  v_first_event_start := now() - interval '25 minutes';
  insert into public.public_event(
    venue_id, slug, name, event_start_at, countdown_target, published_at,
    total_capacity, first_hour_reward_type, first_hour_reward_points
  )
  values (
    v_first_venue, 'test-first-' || v_suffix, 'Rewards Test First Hour Event',
    v_first_event_start, v_first_event_start, now() - interval '10 days',
    10, 'VIP_WRISTBAND', 10
  );

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_first_venue, 'QR Scenario C', '085' || right(v_suffix, 7),
    'qr-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-QR-' || left(v_suffix, 12), false, now() - interval '1 day'
  )
  returning id into v_first_guest;

  v_first_result := public.check_in_guest(v_first_guest, v_first_venue);
  if not coalesce((v_first_result ->> 'first_hour_reward_unlocked')::boolean, false) then
    raise exception 'Scenario C failed: 25-minute QR arrival did not unlock first-hour perk';
  end if;

  v_duplicate := public.check_in_guest(v_first_guest, v_first_venue);
  if not coalesce((v_duplicate ->> 'already_checked_in')::boolean, false) then
    raise exception 'Duplicate scan failed: second scan was not rejected as already checked in';
  end if;

  select events_attended into v_attended
  from public.customers c
  join public.guests g on g.customer_id = c.id
  where g.id = v_first_guest;
  if v_attended <> 1 then
    raise exception 'Duplicate scan failed: event attendance should increment once, got %', v_attended;
  end if;

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_first_venue, 'Manual Scenario D', '086' || right(v_suffix, 7),
    'manual-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-MAN-' || left(v_suffix, 12), false, now() - interval '1 day'
  )
  returning id into v_first_guest;

  v_first_result := public.check_in_guest(v_first_guest, v_first_venue);
  if not coalesce((v_first_result ->> 'first_hour_reward_unlocked')::boolean, false) then
    raise exception 'Scenario D failed: manual code check-in did not unlock the same first-hour perk';
  end if;

  -- Legacy main scanner compatibility: it still writes the same columns,
  -- but a forged browser time is overwritten with clock_timestamp() by the DB.
  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_first_venue, 'Legacy Main Scanner', '089' || right(v_suffix, 7),
    'legacy-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-LEGACY-' || left(v_suffix, 12), false, now() - interval '1 day'
  )
  returning id into v_first_guest;

  update public.guests
  set checked_in = true,
      checked_in_at = v_first_event_start + interval '2 hours'
  where id = v_first_guest;

  select checked_in_at, first_hour_reward_unlocked
    into v_server_checkin, v_legacy_first_hour
  from public.guests
  where id = v_first_guest;

  if v_server_checkin < v_first_event_start
     or v_server_checkin > v_first_event_start + interval '60 minutes'
     or not v_legacy_first_hour then
    raise exception 'Legacy main scanner compatibility failed: forged browser timestamp was not replaced';
  end if;

  -- A check-in after minute 60 is valid entry, but not eligible for the punctual reward.
  insert into public.venues(id, name, slug)
  values (v_late_venue, 'Rewards Test Late Arrival Venue', 'test-late-' || v_suffix);

  v_late_event_start := now() - interval '2 hours';
  insert into public.public_event(
    venue_id, slug, name, event_start_at, countdown_target, published_at,
    total_capacity
  )
  values (
    v_late_venue, 'test-late-' || v_suffix, 'Rewards Test Late Arrival Event',
    v_late_event_start, v_late_event_start, now() - interval '10 days', 10
  );

  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_late_venue, 'Late Arrival', '087' || right(v_suffix, 7),
    'afterhour-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-AFTER-' || left(v_suffix, 12), false, now() - interval '1 day'
  )
  returning id into v_first_guest;

  v_late_result := public.check_in_guest(v_first_guest, v_late_venue);
  if coalesce((v_late_result ->> 'first_hour_reward_unlocked')::boolean, false) then
    raise exception 'Late arrival failed: 2-hour arrival received first-hour reward';
  end if;

  -- F: the paid no-show remains unchecked-in and therefore is not a verified attendee.
  insert into public.guests(
    venue_id, name, phone, email, ticket_type, price, plus_ones, code,
    checked_in, purchased_at
  )
  values (
    v_late_venue, 'No Show Scenario F', '088' || right(v_suffix, 7),
    'noshow-' || v_suffix || '@test.invalid', 'General', 120, 0,
    'TEST-NOSHOW-' || left(v_suffix, 12), false, now() - interval '1 day'
  );

  if exists (
    select 1 from public.guests
    where email = 'noshow-' || v_suffix || '@test.invalid'
      and (checked_in or checked_in_at is not null)
  ) then
    raise exception 'Scenario F failed: no-show ticket was marked as an attendee';
  end if;

  -- G: 35 days early + 85% sold upgrades Silver to Gold and creates next-event benefits.
  insert into public.venues(id, name, slug)
  values (v_gold_venue, 'Rewards Test Gold Venue', 'test-gold-' || v_suffix);

  insert into public.public_event(
    venue_id, slug, name, event_start_at, countdown_target, published_at, total_capacity
  )
  values (
    v_gold_venue, 'test-gold-' || v_suffix, 'Rewards Test Gold Event',
    v_past_event_start, v_past_event_start, v_past_event_start - interval '35 days', 20
  );

  for i in 1..17 loop
    insert into public.guests(
      venue_id, name, phone, email, ticket_type, price, plus_ones, code,
      checked_in, purchased_at
    )
    values (
      v_gold_venue, 'Gold Guest ' || i, '07' || lpad(i::text, 8, '0'),
      'gold-' || i || '-' || v_suffix || '@test.invalid', 'General', 120, 0,
      'TEST-GOLD-' || i || '-' || left(v_suffix, 8), false, v_past_event_start - interval '10 days'
    );

    if i = 16 and (select partner_tier from public.venues where id = v_gold_venue) <> 'gold' then
      raise exception 'Scenario G failed: Gold was not unlocked immediately at 80 percent';
    end if;
  end loop;

  v_tier := public.evaluate_venue_partner_tier(v_gold_venue);
  if v_tier ->> 'partner_tier' <> 'gold'
     or not coalesce((v_tier ->> 'gold_eligible')::boolean, false) then
    raise exception 'Scenario G failed: venue should upgrade to Gold (result=%)', v_tier;
  end if;

  if not (select next_event_featured_banner_credit
          from public.venues where id = v_gold_venue) then
    raise exception 'Scenario G failed: featured banner credit was not awarded';
  end if;
  if (select next_event_fee_discount_percentage
      from public.venues where id = v_gold_venue) < 1 then
    raise exception 'Scenario G failed: fee discount credit was not awarded';
  end if;

  -- H: 3 days' notice and 30% sell-through must remain Silver.
  insert into public.venues(id, name, slug)
  values (v_silver_venue, 'Rewards Test Silver Venue', 'test-silver-' || v_suffix);

  insert into public.public_event(
    venue_id, slug, name, event_start_at, countdown_target, published_at, total_capacity
  )
  values (
    v_silver_venue, 'test-silver-' || v_suffix, 'Rewards Test Silver Event',
    v_past_event_start, v_past_event_start, v_past_event_start - interval '3 days', 10
  );

  for i in 1..3 loop
    insert into public.guests(
      venue_id, name, phone, email, ticket_type, price, plus_ones, code,
      checked_in, purchased_at
    )
    values (
      v_silver_venue, 'Silver Guest ' || i, '08' || lpad(i::text, 8, '0'),
      'silver-' || i || '-' || v_suffix || '@test.invalid', 'General', 120, 0,
      'TEST-SILVER-' || i || '-' || left(v_suffix, 8), false, v_past_event_start - interval '1 day'
    );
  end loop;

  v_silver_tier := public.evaluate_venue_partner_tier(v_silver_venue);
  if v_silver_tier ->> 'partner_tier' <> 'silver'
     or coalesce((v_silver_tier ->> 'gold_eligible')::boolean, false) then
    raise exception 'Scenario H failed: late-listing venue should remain Silver (result=%)', v_silver_tier;
  end if;

  raise notice 'PASS: scenarios A-H, duplicate scan, no-show exclusion and tier thresholds';
end;
$test$;

rollback;