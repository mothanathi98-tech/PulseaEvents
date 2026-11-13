-- Complete customer migration for existing ticket holders and carry partner benefits forward.

begin;

alter table public.public_event
  add column if not exists featured_banner_credit boolean not null default false;

-- Existing listings begin earning lead-time credit from rollout time, not a guessed historical date.
update public.public_event
set published_at = now()
where published_at is null
  and event_start_at is not null;

-- Preserve countdown_target as the current source of truth for the start timestamp
-- unless the event has an independently configured event_start_at value.
create or replace function private.track_public_event_publication()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_fee_credit smallint := 0;
  v_feature_credit boolean := false;
begin
  if new.event_start_at is null then
    new.event_start_at := new.countdown_target;
  end if;

  if tg_op = 'INSERT' then
    new.published_at := coalesce(new.published_at, clock_timestamp());
    select v.next_event_fee_discount_percentage,
           v.next_event_featured_banner_credit
      into v_fee_credit, v_feature_credit
    from public.venues v
    where v.id = new.venue_id;

    if coalesce(v_fee_credit, 0) > 0 or coalesce(v_feature_credit, false) then
      new.partner_fee_discount_percentage :=
        greatest(coalesce(new.partner_fee_discount_percentage, 0), coalesce(v_fee_credit, 0));
      new.featured_banner_credit := coalesce(v_feature_credit, false);
      update public.venues
      set next_event_fee_discount_percentage = 0,
          next_event_featured_banner_credit = false
      where id = new.venue_id;
    end if;
  elsif new.countdown_target is distinct from old.countdown_target
     or new.event_start_at is distinct from old.event_start_at then
    -- Keep the timestamp in sync when the start time is driven by countdown_target.
    if new.countdown_target is distinct from old.countdown_target
       and (new.event_start_at is null or old.event_start_at is not distinct from old.countdown_target) then
      new.event_start_at := new.countdown_target;
    end if;

    new.published_at := clock_timestamp();
    new.post_event_rewards_processed_at := null;
    new.partner_tier_evaluated_at := null;

    select v.next_event_fee_discount_percentage,
           v.next_event_featured_banner_credit
      into v_fee_credit, v_feature_credit
    from public.venues v
    where v.id = new.venue_id;

    if coalesce(v_fee_credit, 0) > 0 or coalesce(v_feature_credit, false) then
      new.partner_fee_discount_percentage :=
        greatest(coalesce(new.partner_fee_discount_percentage, 0), coalesce(v_fee_credit, 0));
      new.featured_banner_credit := coalesce(v_feature_credit, false);
      update public.venues
      set next_event_fee_discount_percentage = 0,
          next_event_featured_banner_credit = false
      where id = new.venue_id;
    end if;
  end if;

  return new;
end;
$function$;

-- Apply voucher discount amounts whenever an organiser chooses a discount reward.
create or replace function private.set_configured_reward_voucher_discount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_discount integer;
begin
  if new.reward_type = 'NEXT_EVENT_DISCOUNT'
     and coalesce(new.discount_amount_cents, 0) = 0
     and new.venue_id is not null then
    select coalesce(pe.post_event_discount_amount_cents, 2000)
      into v_discount
    from public.public_event pe
    where pe.venue_id = new.venue_id
    limit 1;
    new.discount_amount_cents := greatest(0, coalesce(v_discount, 2000));
  end if;
  return new;
end;
$function$;

drop trigger if exists rewards_wallet_configured_discount on public.rewards_wallet;
create trigger rewards_wallet_configured_discount
before insert or update of reward_type, venue_id, discount_amount_cents
on public.rewards_wallet
for each row execute function private.set_configured_reward_voucher_discount();

update public.rewards_wallet rw
set discount_amount_cents = coalesce(pe.post_event_discount_amount_cents, 2000)
from public.public_event pe
where pe.venue_id = rw.venue_id
  and rw.reward_type = 'NEXT_EVENT_DISCOUNT'
  and rw.discount_amount_cents = 0;

-- Link historical ticket holders to central customer profiles. This does not
-- award historical purchase points; it simply prevents existing customers
-- from being treated as new identities when they next purchase.
do $backfill$
declare
  v_guest record;
  v_phone text;
  v_email text;
  v_customer_id uuid;
begin
  for v_guest in
    select g.id, g.name, g.phone, g.email
    from public.guests g
    where g.customer_id is null
      and (nullif(trim(g.email), '') is not null or nullif(trim(g.phone), '') is not null)
    order by g.created_at, g.id
  loop
    v_phone := private.normalize_customer_phone(v_guest.phone);
    v_email := nullif(lower(trim(v_guest.email)), '');

    select c.id into v_customer_id
    from public.customers c
    where (v_email is not null and c.email_normalized = v_email)
       or (v_phone is not null and c.phone_normalized = v_phone)
    order by (c.email_normalized = v_email) desc nulls last,
             (c.phone_normalized = v_phone) desc nulls last,
             c.created_at
    limit 1
    for update;

    if v_customer_id is null then
      begin
        insert into public.customers (
          full_name, phone, phone_normalized, email, email_normalized, referral_code
        )
        values (
          v_guest.name,
          v_guest.phone,
          v_phone,
          v_guest.email,
          v_email,
          'PUL' || upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 10))
        )
        returning id into v_customer_id;
      exception when unique_violation then
        select c.id into v_customer_id
        from public.customers c
        where (v_email is not null and c.email_normalized = v_email)
           or (v_phone is not null and c.phone_normalized = v_phone)
        order by c.created_at
        limit 1;
      end;
    end if;

    if v_customer_id is not null then
      update public.guests
      set customer_id = v_customer_id
      where id = v_guest.id
        and customer_id is null;
    end if;

    v_customer_id := null;
  end loop;
end;
$backfill$;

-- Correct sell-through when a venue has not sold any tickets yet.
create or replace function public.get_venue_partner_status(p_venue_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_role text;
  v_tier text;
  v_points integer;
  v_sold integer := 0;
  v_capacity integer;
  v_days numeric;
begin
  select role into v_role
  from public.profiles
  where id = auth.uid()
    and venue_id = p_venue_id;

  if coalesce(v_role, '') not in ('owner', 'coowner') then
    raise exception using errcode = '42501', message = 'Not authorised to view partner status';
  end if;

  select partner_tier, venue_points into v_tier, v_points
  from public.venues where id = p_venue_id;

  select count(g.id)::integer,
         max(pe.total_capacity),
         max(extract(epoch from (pe.event_start_at - pe.published_at)) / 86400.0)
    into v_sold, v_capacity, v_days
  from public.public_event pe
  left join public.guests g on g.venue_id = pe.venue_id
  where pe.venue_id = p_venue_id
  group by pe.id;

  return jsonb_build_object(
    'partner_tier', coalesce(v_tier, 'silver'),
    'venue_points', coalesce(v_points, 0),
    'tickets_sold', coalesce(v_sold, 0),
    'total_capacity', v_capacity,
    'sell_through_percent',
      case when coalesce(v_capacity, 0) > 0
        then round((coalesce(v_sold, 0)::numeric / v_capacity::numeric) * 100, 2)
        else 0 end,
    'days_published_before_event', round(coalesce(v_days, 0), 2),
    'gold_sell_through_target', 80,
    'gold_publish_days_target', 30
  );
end;
$function$;

commit;