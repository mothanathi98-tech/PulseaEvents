-- Upgrade a venue immediately once its published lead-time and sell-through
-- requirements are met. Keep end-of-event evaluation timestamp separate so
-- the morning-after cron can still close out the event.

begin;

create or replace function public.evaluate_venue_partner_tier(p_venue_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event public.public_event%rowtype;
  v_venue public.venues%rowtype;
  v_sold integer := 0;
  v_sell_through numeric := 0;
  v_days_published numeric := null;
  v_gold_eligible boolean := false;
  v_upgraded boolean := false;
  v_event_day_start timestamptz :=
    date_trunc('day', now() at time zone 'Africa/Johannesburg')
      at time zone 'Africa/Johannesburg';
  v_event_finished boolean := false;
begin
  select * into v_event
  from public.public_event
  where venue_id = p_venue_id
  limit 1
  for update;

  select * into v_venue
  from public.venues
  where id = p_venue_id
  for update;

  if not found or v_venue.id is null then
    return jsonb_build_object('success', false, 'reason', 'venue_not_found');
  end if;

  if v_event.id is null or v_event.event_start_at is null then
    return jsonb_build_object('success', false, 'reason', 'event_start_not_configured');
  end if;

  v_event_finished := v_event.event_start_at < v_event_day_start;

  select count(*)::integer into v_sold
  from public.guests
  where venue_id = p_venue_id;

  if coalesce(v_event.total_capacity, 0) > 0 then
    v_sell_through := round((v_sold::numeric / v_event.total_capacity::numeric) * 100, 2);
  end if;

  if v_event.published_at is not null then
    v_days_published := extract(epoch from (v_event.event_start_at - v_event.published_at)) / 86400.0;
  end if;

  v_gold_eligible :=
    coalesce(v_days_published >= 30, false)
    and v_sell_through >= 80
    and v_event.total_capacity is not null;

  if v_gold_eligible and v_venue.partner_tier <> 'gold' then
    update public.venues
    set partner_tier = 'gold',
        venue_points = venue_points + 100,
        next_event_fee_discount_percentage = greatest(next_event_fee_discount_percentage, 1),
        next_event_featured_banner_credit = true
    where id = p_venue_id;
    v_upgraded := true;
  end if;

  if v_event_finished then
    update public.public_event
    set partner_tier_evaluated_at = coalesce(partner_tier_evaluated_at, now())
    where id = v_event.id;
  end if;

  select * into v_venue from public.venues where id = p_venue_id;

  return jsonb_build_object(
    'success', true,
    'partner_tier', v_venue.partner_tier,
    'tickets_sold', v_sold,
    'total_capacity', v_event.total_capacity,
    'sell_through_percent', v_sell_through,
    'days_published_before_event', round(coalesce(v_days_published, 0), 2),
    'gold_eligible', v_gold_eligible,
    'event_finished', v_event_finished,
    'upgraded_now', v_upgraded,
    'next_event_fee_discount_percentage', v_venue.next_event_fee_discount_percentage,
    'featured_banner_credit', v_venue.next_event_featured_banner_credit
  );
end;
$function$;

create or replace function private.apply_customer_purchase_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_early_points integer := 50;
  v_early_reward_type text := 'FREE_WELCOME_DRINK';
  v_event_start timestamptz;
  v_ledger_id uuid;
  v_reward_voucher_id uuid;
begin
  select coalesce(pe.early_bird_points, 50),
         coalesce(pe.early_bird_reward_type, 'FREE_WELCOME_DRINK'),
         pe.event_start_at
    into v_early_points, v_early_reward_type, v_event_start
  from public.public_event pe
  where pe.venue_id = new.venue_id
  limit 1;

  if new.is_early_bird and v_early_points > 0 then
    insert into public.customer_point_ledger (
      customer_id, guest_id, venue_id, points, reason, idempotency_key
    )
    values (
      new.customer_id, new.id, new.venue_id, v_early_points,
      'EARLY_BIRD_PURCHASE', 'early-bird:' || new.id::text
    )
    on conflict (idempotency_key) do nothing
    returning id into v_ledger_id;

    if v_ledger_id is not null then
      update public.customers
      set total_points = total_points + v_early_points,
          updated_at = now()
      where id = new.customer_id;
    end if;

    insert into public.rewards_wallet (
      voucher_code, customer_id, venue_id, source_guest_id, reward_type,
      status, expiry_date
    )
    values (
      private.new_reward_code(), new.customer_id, new.venue_id, new.id,
      v_early_reward_type, 'active',
      coalesce(v_event_start + interval '1 day', now() + interval '90 days')
    )
    on conflict do nothing;
  end if;

  if new.referred_by_customer_id is not null
     and new.referred_by_customer_id <> new.customer_id then
    insert into public.customer_point_ledger (
      customer_id, source_customer_id, guest_id, venue_id, points, reason, idempotency_key
    )
    values (
      new.referred_by_customer_id, new.customer_id, new.id, new.venue_id, 100,
      'REFERRAL_CONVERSION',
      'referral:' || new.referred_by_customer_id::text || ':' || new.customer_id::text
    )
    on conflict (idempotency_key) do nothing
    returning id into v_ledger_id;

    if v_ledger_id is not null then
      update public.customers
      set total_points = total_points + 100,
          updated_at = now()
      where id = new.referred_by_customer_id;

      insert into public.rewards_wallet (
        voucher_code, customer_id, venue_id, source_guest_id, source_customer_id,
        reward_type, status, expiry_date
      )
      values (
        private.new_reward_code(), new.referred_by_customer_id, new.venue_id,
        new.id, new.customer_id, 'SKIP_THE_QUEUE', 'active',
        coalesce(v_event_start + interval '1 day', now() + interval '90 days')
      )
      on conflict do nothing;
    end if;
  end if;

  select pi.reward_voucher_id into v_reward_voucher_id
  from public.payment_intents pi
  where pi.reference = new.payment_ref;

  if v_reward_voucher_id is not null then
    update public.rewards_wallet
    set status = 'redeemed',
        redeemed_at = now(),
        reserved_payment_ref = null,
        reserved_until = null
    where id = v_reward_voucher_id
      and reserved_payment_ref = new.payment_ref
      and status = 'reserved';
  end if;

  -- Evaluate after the ticket has been inserted, so the count includes this
  -- verified paid purchase. Gold can therefore unlock immediately at 80%.
  perform public.evaluate_venue_partner_tier(new.venue_id);

  return null;
end;
$function$;

commit;