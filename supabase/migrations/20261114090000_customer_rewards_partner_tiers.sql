-- Pulsea Events: shared-value rewards, referrals, punctual attendance and partner tiers.
-- Additive by design: retain guests, payment_intents, existing RPCs and legacy scanner writes.

begin;

-- ---------------------------------------------------------------------------
-- 1. Venue and active-event metadata
-- ---------------------------------------------------------------------------
alter table public.venues
  add column if not exists partner_tier text not null default 'silver'
    check (partner_tier in ('silver', 'gold')),
  add column if not exists venue_points integer not null default 0
    check (venue_points >= 0),
  add column if not exists next_event_fee_discount_percentage smallint not null default 0
    check (next_event_fee_discount_percentage between 0 and 10),
  add column if not exists next_event_featured_banner_credit boolean not null default false;

alter table public.public_event
  add column if not exists published_at timestamptz,
  add column if not exists event_start_at timestamptz,
  add column if not exists total_capacity integer
    check (total_capacity is null or total_capacity > 0),
  add column if not exists early_bird_reward_type text not null default 'FREE_WELCOME_DRINK',
  add column if not exists first_hour_reward_type text not null default 'FREE_WELCOME_DRINK',
  add column if not exists early_bird_points integer not null default 50
    check (early_bird_points >= 0),
  add column if not exists first_hour_reward_points integer not null default 0
    check (first_hour_reward_points >= 0),
  add column if not exists post_event_discount_amount_cents integer not null default 2000
    check (post_event_discount_amount_cents >= 0),
  add column if not exists post_event_rewards_processed_at timestamptz,
  add column if not exists partner_tier_evaluated_at timestamptz,
  add column if not exists partner_fee_discount_percentage smallint not null default 0
    check (partner_fee_discount_percentage between 0 and 10);

-- Existing countdown_target is the product's exact event-date/time field.
update public.public_event
set event_start_at = countdown_target
where event_start_at is null
  and countdown_target is not null;

create or replace function private.track_public_event_publication()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_fee_credit smallint := 0;
begin
  if new.event_start_at is null then
    new.event_start_at := new.countdown_target;
  end if;

  if tg_op = 'INSERT' then
    new.published_at := coalesce(new.published_at, clock_timestamp());
    select v.next_event_fee_discount_percentage
      into v_fee_credit
    from public.venues v
    where v.id = new.venue_id;

    if coalesce(v_fee_credit, 0) > 0 then
      new.partner_fee_discount_percentage := v_fee_credit;
      update public.venues
      set next_event_fee_discount_percentage = 0,
          next_event_featured_banner_credit = false
      where id = new.venue_id;
    end if;
  elsif new.countdown_target is distinct from old.countdown_target
     or new.event_start_at is distinct from old.event_start_at then
    -- A changed event date is a new publication window for the next event.
    new.published_at := clock_timestamp();
    new.post_event_rewards_processed_at := null;
    new.partner_tier_evaluated_at := null;

    select v.next_event_fee_discount_percentage
      into v_fee_credit
    from public.venues v
    where v.id = new.venue_id;

    if coalesce(v_fee_credit, 0) > 0 then
      new.partner_fee_discount_percentage := v_fee_credit;
      update public.venues
      set next_event_fee_discount_percentage = 0,
          next_event_featured_banner_credit = false
      where id = new.venue_id;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists public_event_publication_tracking on public.public_event;
create trigger public_event_publication_tracking
before insert or update of countdown_target, event_start_at, venue_id
on public.public_event
for each row execute function private.track_public_event_publication();

-- ---------------------------------------------------------------------------
-- 2. Central customer identity and customer wallet
-- ---------------------------------------------------------------------------
create or replace function private.normalize_customer_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if v_phone = '' then return null; end if;
  if left(v_phone, 2) = '27' then return v_phone; end if;
  if left(v_phone, 1) = '0' then return '27' || substr(v_phone, 2); end if;
  if length(v_phone) = 9 then return '27' || v_phone; end if;
  return v_phone;
end;
$function$;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text,
  phone_normalized text,
  email text,
  email_normalized text,
  total_points integer not null default 0 check (total_points >= 0),
  events_attended integer not null default 0 check (events_attended >= 0),
  referral_code text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_have_contact check (
    phone_normalized is not null or email_normalized is not null
  )
);

create unique index if not exists customers_phone_normalized_uidx
  on public.customers(phone_normalized)
  where phone_normalized is not null;
create unique index if not exists customers_email_normalized_uidx
  on public.customers(email_normalized)
  where email_normalized is not null;

alter table public.guests
  add column if not exists purchased_at timestamptz,
  add column if not exists reward_unlocked boolean not null default false,
  add column if not exists is_early_bird boolean not null default false,
  add column if not exists early_bird_reward_unlocked boolean not null default false,
  add column if not exists first_hour_reward_unlocked boolean not null default false,
  add column if not exists reward_type text,
  add column if not exists reward_types text[] not null default '{}',
  add column if not exists customer_id uuid references public.customers(id) on delete set null,
  add column if not exists referred_by_customer_id uuid references public.customers(id) on delete set null,
  add column if not exists promo_code text;

-- Preserve a usable purchase time for old tickets without overwriting it later.
update public.guests
set purchased_at = created_at
where purchased_at is null;

create index if not exists guests_customer_id_idx on public.guests(customer_id);
create index if not exists guests_referrer_id_idx on public.guests(referred_by_customer_id);
create index if not exists guests_reward_arrivals_idx
  on public.guests(venue_id, checked_in_at)
  where checked_in_at is not null;

create table if not exists public.customer_point_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  source_customer_id uuid references public.customers(id) on delete set null,
  guest_id uuid references public.guests(id) on delete set null,
  venue_id uuid references public.venues(id) on delete set null,
  points integer not null check (points >= 0),
  reason text not null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.rewards_wallet (
  id uuid primary key default gen_random_uuid(),
  voucher_code text not null unique,
  customer_id uuid not null references public.customers(id) on delete cascade,
  venue_id uuid references public.venues(id) on delete cascade,
  source_guest_id uuid references public.guests(id) on delete set null,
  source_customer_id uuid references public.customers(id) on delete set null,
  reward_type text not null,
  status text not null default 'active'
    check (status in ('active', 'reserved', 'redeemed', 'expired')),
  discount_amount_cents integer not null default 0
    check (discount_amount_cents >= 0),
  expiry_date timestamptz not null,
  reserved_payment_ref text,
  reserved_until timestamptz,
  redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists rewards_wallet_source_guest_reward_uidx
  on public.rewards_wallet(source_guest_id, reward_type)
  where source_guest_id is not null;
create unique index if not exists rewards_wallet_referral_reward_uidx
  on public.rewards_wallet(customer_id, source_customer_id, reward_type)
  where source_customer_id is not null;
create index if not exists rewards_wallet_active_customer_idx
  on public.rewards_wallet(customer_id, expiry_date)
  where status = 'active';

alter table public.customers enable row level security;
alter table public.customer_point_ledger enable row level security;
alter table public.rewards_wallet enable row level security;
revoke all on public.customers, public.customer_point_ledger, public.rewards_wallet
  from public, anon, authenticated;
grant all on public.customers, public.customer_point_ledger, public.rewards_wallet
  to service_role;

alter table public.payment_intents
  add column if not exists base_amount_cents integer,
  add column if not exists discount_amount_cents integer not null default 0,
  add column if not exists promo_code text,
  add column if not exists reward_voucher_id uuid references public.rewards_wallet(id) on delete set null,
  add column if not exists referred_by_customer_id uuid references public.customers(id) on delete set null,
  add column if not exists event_id integer references public.public_event(id) on delete set null,
  add column if not exists event_published_at timestamptz;

-- ---------------------------------------------------------------------------
-- 3. Idempotent reward creation and ticket-to-customer linkage
-- ---------------------------------------------------------------------------
create or replace function private.new_reward_code()
returns text
language sql
volatile
set search_path = ''
as $function$
  select 'PUL-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
$function$;

create or replace function private.attach_customer_and_purchase_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_email text := nullif(lower(trim(new.email)), '');
  v_phone text := private.normalize_customer_phone(new.phone);
  v_customer_id uuid;
  v_referrer_id uuid;
  v_event_start timestamptz;
  v_event_published timestamptz;
  v_early_reward_type text;
  v_early_points integer := 50;
  v_voucher_code text;
  v_ledger_id uuid;
  v_payment_intent public.payment_intents%rowtype;
begin
  if new.purchased_at is null then
    new.purchased_at := coalesce(new.created_at, clock_timestamp());
  end if;

  -- The guest insert occurs only after the signed PayFast ITN was validated
  -- and finalize_payment_ticket accepted the expected amount/currency.
  select *
    into v_payment_intent
  from public.payment_intents pi
  where pi.reference = new.payment_ref;

  select pe.event_start_at, pe.published_at,
         coalesce(pe.early_bird_reward_type, 'FREE_WELCOME_DRINK'),
         coalesce(pe.early_bird_points, 50)
    into v_event_start, v_event_published, v_early_reward_type, v_early_points
  from public.public_event pe
  where pe.venue_id = new.venue_id
  limit 1;

  if v_email is null and v_phone is null then
    raise exception 'A customer needs a verified email address or WhatsApp number';
  end if;

  -- Prefer an exact email match when both contact channels were changed.
  select c.id
    into v_customer_id
  from public.customers c
  where (v_email is not null and c.email_normalized = v_email)
     or (v_phone is not null and c.phone_normalized = v_phone)
  order by (c.email_normalized = v_email) desc nulls last,
           (c.phone_normalized = v_phone) desc nulls last,
           c.created_at
  limit 1
  for update;

  if v_customer_id is null then
    insert into public.customers (
      full_name, phone, phone_normalized, email, email_normalized, referral_code
    )
    values (
      new.name, new.phone, v_phone, new.email, v_email,
      'PUL' || upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 10))
    )
    returning id into v_customer_id;
  else
    update public.customers c
    set full_name = coalesce(nullif(new.name, ''), c.full_name),
        phone = case
          when v_phone is not null and not exists (
            select 1 from public.customers other
            where other.phone_normalized = v_phone and other.id <> c.id
          ) then new.phone else c.phone end,
        phone_normalized = case
          when v_phone is not null and not exists (
            select 1 from public.customers other
            where other.phone_normalized = v_phone and other.id <> c.id
          ) then v_phone else c.phone_normalized end,
        email = case
          when v_email is not null and not exists (
            select 1 from public.customers other
            where other.email_normalized = v_email and other.id <> c.id
          ) then new.email else c.email end,
        email_normalized = case
          when v_email is not null and not exists (
            select 1 from public.customers other
            where other.email_normalized = v_email and other.id <> c.id
          ) then v_email else c.email_normalized end,
        updated_at = now()
    where c.id = v_customer_id;
  end if;

  v_referrer_id := v_payment_intent.referred_by_customer_id;
  new.customer_id := v_customer_id;
  new.referred_by_customer_id := v_referrer_id;

  new.is_early_bird :=
    lower(coalesce(new.ticket_type, '')) = 'early bird'
    or (
      v_event_start is not null
      and new.purchased_at <= v_event_start - interval '30 days'
    );
  new.early_bird_reward_unlocked := new.is_early_bird;
  new.reward_unlocked := new.is_early_bird;
  if new.is_early_bird then
    new.reward_type := v_early_reward_type;
    new.reward_types := array[v_early_reward_type];
  end if;

  if v_payment_intent.reward_voucher_id is not null then
    update public.rewards_wallet
    set status = 'redeemed',
        redeemed_at = now(),
        reserved_payment_ref = null,
        reserved_until = null
    where id = v_payment_intent.reward_voucher_id
      and reserved_payment_ref = v_payment_intent.reference
      and status = 'reserved';
  end if;

  -- Earn early-bird points once per ticket, irrespective of ITN retries.
  if new.is_early_bird and v_early_points > 0 then
    insert into public.customer_point_ledger (
      customer_id, guest_id, venue_id, points, reason, idempotency_key
    )
    values (
      v_customer_id, new.id, new.venue_id, v_early_points,
      'EARLY_BIRD_PURCHASE', 'early-bird:' || new.id::text
    )
    on conflict (idempotency_key) do nothing
    returning id into v_ledger_id;

    if v_ledger_id is not null then
      update public.customers
      set total_points = total_points + v_early_points,
          updated_at = now()
      where id = v_customer_id;
    end if;

    v_voucher_code := private.new_reward_code();
    insert into public.rewards_wallet (
      voucher_code, customer_id, venue_id, source_guest_id, reward_type,
      status, expiry_date
    )
    values (
      v_voucher_code, v_customer_id, new.venue_id, new.id, v_early_reward_type,
      'active', coalesce(v_event_start + interval '1 day', now() + interval '90 days')
    )
    on conflict do nothing;
  end if;

  -- A referral is credited only after the referred buyer has a paid ticket.
  -- The ledger key is per referrer + referred customer, so repeated purchases
  -- by the same friend cannot repeatedly mint referral points.
  if v_referrer_id is not null and v_referrer_id <> v_customer_id then
    insert into public.customer_point_ledger (
      customer_id, source_customer_id, guest_id, venue_id, points, reason, idempotency_key
    )
    values (
      v_referrer_id, v_customer_id, new.id, new.venue_id, 100,
      'REFERRAL_CONVERSION',
      'referral:' || v_referrer_id::text || ':' || v_customer_id::text
    )
    on conflict (idempotency_key) do nothing
    returning id into v_ledger_id;

    if v_ledger_id is not null then
      update public.customers
      set total_points = total_points + 100,
          updated_at = now()
      where id = v_referrer_id;

      insert into public.rewards_wallet (
        voucher_code, customer_id, venue_id, source_guest_id, source_customer_id,
        reward_type, status, expiry_date
      )
      values (
        private.new_reward_code(), v_referrer_id, new.venue_id, new.id, v_customer_id,
        'SKIP_THE_QUEUE', 'active',
        coalesce(v_event_start + interval '1 day', now() + interval '90 days')
      )
      on conflict do nothing;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists guests_customer_rewards_after_insert on public.guests;
create trigger guests_customer_rewards_after_insert
before insert on public.guests
for each row execute function private.attach_customer_and_purchase_rewards();

-- ---------------------------------------------------------------------------
-- 4. First-hour arrival rewards. The legacy checked_in update remains supported.
-- ---------------------------------------------------------------------------
create or replace function private.prepare_first_hour_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event_start timestamptz;
  v_first_hour_reward text;
begin
  if coalesce(old.checked_in, false) = false and coalesce(new.checked_in, false) = true then
    new.checked_in_at := coalesce(new.checked_in_at, clock_timestamp());

    select pe.event_start_at,
           coalesce(pe.first_hour_reward_type, 'FREE_WELCOME_DRINK')
      into v_event_start, v_first_hour_reward
    from public.public_event pe
    where pe.venue_id = new.venue_id
    limit 1;

    if v_event_start is not null
       and new.checked_in_at >= v_event_start
       and new.checked_in_at <= v_event_start + interval '60 minutes' then
      new.first_hour_reward_unlocked := true;
      new.reward_unlocked := true;
      new.reward_type := coalesce(new.reward_type, v_first_hour_reward);
      if not (v_first_hour_reward = any(coalesce(new.reward_types, '{}'::text[]))) then
        new.reward_types := array_append(coalesce(new.reward_types, '{}'::text[]), v_first_hour_reward);
      end if;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists guests_prepare_first_hour_reward on public.guests;
create trigger guests_prepare_first_hour_reward
before update of checked_in on public.guests
for each row execute function private.prepare_first_hour_reward();

create or replace function private.record_guest_attendance_rewards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event_start timestamptz;
  v_first_hour_reward text;
  v_first_hour_points integer := 0;
  v_voucher_code text;
  v_ledger_id uuid;
begin
  if coalesce(old.checked_in, false) = false and coalesce(new.checked_in, false) = true then
    if new.customer_id is not null then
      insert into public.customer_point_ledger (
        customer_id, guest_id, venue_id, points, reason, idempotency_key
      )
      values (
        new.customer_id, new.id, new.venue_id, 0,
        'EVENT_ATTENDANCE', 'attendance:' || new.id::text
      )
      on conflict (idempotency_key) do nothing
      returning id into v_ledger_id;

      if v_ledger_id is not null then
        update public.customers
        set events_attended = events_attended + 1,
            updated_at = now()
        where id = new.customer_id;
        update public.venues
        set venue_points = venue_points + 1
        where id = new.venue_id;
      end if;
    end if;

    if coalesce(new.first_hour_reward_unlocked, false)
       and not coalesce(old.first_hour_reward_unlocked, false) then
      select pe.event_start_at,
             coalesce(pe.first_hour_reward_type, 'FREE_WELCOME_DRINK'),
             coalesce(pe.first_hour_reward_points, 0)
        into v_event_start, v_first_hour_reward, v_first_hour_points
      from public.public_event pe
      where pe.venue_id = new.venue_id
      limit 1;

      if new.customer_id is not null and v_first_hour_points > 0 then
        insert into public.customer_point_ledger (
          customer_id, guest_id, venue_id, points, reason, idempotency_key
        )
        values (
          new.customer_id, new.id, new.venue_id, v_first_hour_points,
          'FIRST_HOUR_ARRIVAL', 'first-hour:' || new.id::text
        )
        on conflict (idempotency_key) do nothing
        returning id into v_ledger_id;

        if v_ledger_id is not null then
          update public.customers
          set total_points = total_points + v_first_hour_points,
              updated_at = now()
          where id = new.customer_id;
        end if;
      end if;

      if new.customer_id is not null then
        v_voucher_code := private.new_reward_code();
        insert into public.rewards_wallet (
          voucher_code, customer_id, venue_id, source_guest_id, reward_type,
          status, expiry_date
        )
        values (
          v_voucher_code, new.customer_id, new.venue_id, new.id,
          coalesce(v_first_hour_reward, 'FREE_WELCOME_DRINK'),
          'active',
          coalesce(v_event_start + interval '1 day', now() + interval '90 days')
        )
        on conflict do nothing;
      end if;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists guests_record_attendance_rewards on public.guests;
create trigger guests_record_attendance_rewards
after update of checked_in on public.guests
for each row execute function private.record_guest_attendance_rewards();

-- ---------------------------------------------------------------------------
-- 5. Secure voucher reservation for checkout (server/service-role only)
-- ---------------------------------------------------------------------------
create or replace function public.reserve_rewards_voucher(
  p_voucher_code text,
  p_payment_reference text,
  p_customer_id uuid,
  p_venue_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_wallet public.rewards_wallet%rowtype;
  v_role text := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '');
begin
  if v_role <> 'service_role' then
    raise exception using errcode = '42501', message = 'Service role required';
  end if;

  update public.rewards_wallet rw
  set status = 'reserved',
      reserved_payment_ref = p_payment_reference,
      reserved_until = now() + interval '30 minutes'
  where upper(rw.voucher_code) = upper(trim(p_voucher_code))
    and rw.customer_id = p_customer_id
    and (rw.venue_id is null or rw.venue_id = p_venue_id)
    and rw.status = 'active'
    and rw.expiry_date >= now()
  returning rw.* into v_wallet;

  if not found then
    return jsonb_build_object('success', false, 'reason', 'invalid_or_used_voucher');
  end if;

  return jsonb_build_object(
    'success', true,
    'voucher_id', v_wallet.id,
    'discount_amount_cents', v_wallet.discount_amount_cents,
    'reward_type', v_wallet.reward_type
  );
end;
$function$;

revoke all on function public.reserve_rewards_voucher(text, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.reserve_rewards_voucher(text, text, uuid, uuid)
  to service_role;

create or replace function public.release_rewards_voucher_reservation(p_payment_reference text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '');
begin
  if v_role <> 'service_role' then
    raise exception using errcode = '42501', message = 'Service role required';
  end if;

  update public.rewards_wallet
  set status = 'active',
      reserved_payment_ref = null,
      reserved_until = null
  where reserved_payment_ref = p_payment_reference
    and status = 'reserved';
end;
$function$;

revoke all on function public.release_rewards_voucher_reservation(text)
  from public, anon, authenticated;
grant execute on function public.release_rewards_voucher_reservation(text)
  to service_role;

create or replace function public.release_expired_rewards_voucher_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  update public.rewards_wallet
  set status = 'active',
      reserved_payment_ref = null,
      reserved_until = null
  where status = 'reserved'
    and reserved_until <= now()
    and expiry_date >= now();
  get diagnostics v_count = row_count;

  update public.rewards_wallet
  set status = 'expired',
      reserved_payment_ref = null,
      reserved_until = null
  where status in ('active', 'reserved')
    and expiry_date < now();

  return v_count;
end;
$function$;

revoke all on function public.release_expired_rewards_voucher_reservations()
  from public, anon, authenticated;
grant execute on function public.release_expired_rewards_voucher_reservations()
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. One check-in RPC for camera and manual-code flows
--    Existing main-branch updates are also covered by the trigger above.
-- ---------------------------------------------------------------------------
create or replace function public.check_in_guest(p_guest_id uuid, p_venue_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_guest public.guests%rowtype;
  v_role text := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '');
  v_profile public.profiles%rowtype;
begin
  if v_role <> 'service_role' then
    select * into v_profile
    from public.profiles
    where id = auth.uid();

    if not found
       or v_profile.venue_id is distinct from p_venue_id
       or v_profile.role not in ('owner', 'coowner', 'security') then
      raise exception using errcode = '42501', message = 'Not authorised to check in this ticket';
    end if;
  end if;

  update public.guests
  set checked_in = true,
      checked_in_at = coalesce(checked_in_at, clock_timestamp())
  where id = p_guest_id
    and venue_id = p_venue_id
    and checked_in = false
  returning * into v_guest;

  if not found then
    select * into v_guest
    from public.guests
    where id = p_guest_id
      and venue_id = p_venue_id;

    if not found then
      return jsonb_build_object('success', false, 'reason', 'ticket_not_found');
    end if;

    return jsonb_build_object(
      'success', true, 'already_checked_in', true,
      'id', v_guest.id, 'name', v_guest.name, 'code', v_guest.code,
      'ticket_type', v_guest.ticket_type, 'checked_in', v_guest.checked_in,
      'checked_in_at', v_guest.checked_in_at,
      'reward_unlocked', v_guest.reward_unlocked,
      'first_hour_reward_unlocked', v_guest.first_hour_reward_unlocked,
      'reward_types', v_guest.reward_types
    );
  end if;

  return jsonb_build_object(
    'success', true, 'already_checked_in', false,
    'id', v_guest.id, 'name', v_guest.name, 'code', v_guest.code,
    'ticket_type', v_guest.ticket_type, 'checked_in', v_guest.checked_in,
    'checked_in_at', v_guest.checked_in_at,
    'reward_unlocked', v_guest.reward_unlocked,
    'first_hour_reward_unlocked', v_guest.first_hour_reward_unlocked,
    'early_bird_reward_unlocked', v_guest.early_bird_reward_unlocked,
    'reward_types', v_guest.reward_types
  );
end;
$function$;

revoke all on function public.check_in_guest(uuid, uuid) from public, anon;
grant execute on function public.check_in_guest(uuid, uuid) to authenticated, service_role;

-- Ticket lookup V2 preserves the original get_ticket_by_code RPC for main-branch clients.
create or replace function public.get_ticket_by_code_v2(
  lookup_code text,
  p_scanner_fingerprint text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ticket jsonb;
begin
  if not public.check_scan_rate_limit(p_scanner_fingerprint) then
    return null;
  end if;

  if lookup_code is null or length(trim(lookup_code)) = 0 or length(trim(lookup_code)) > 100 then
    return null;
  end if;

  select jsonb_build_object(
    'id', g.id,
    'venue_id', g.venue_id,
    'name', g.name,
    'phone', g.phone,
    'ticket_type', g.ticket_type,
    'code', g.code,
    'plus_ones', g.plus_ones,
    'checked_in', g.checked_in,
    'checked_in_at', g.checked_in_at,
    'purchased_at', g.purchased_at,
    'reward_unlocked', g.reward_unlocked,
    'is_early_bird', g.is_early_bird,
    'early_bird_reward_unlocked', g.early_bird_reward_unlocked,
    'first_hour_reward_unlocked', g.first_hour_reward_unlocked,
    'reward_types', g.reward_types,
    'referral_code', c.referral_code
  )
  into v_ticket
  from public.guests g
  left join public.customers c on c.id = g.customer_id
  where g.code = trim(lookup_code)
  limit 1;

  return v_ticket;
end;
$function$;

revoke all on function public.get_ticket_by_code_v2(text, text) from public;
grant execute on function public.get_ticket_by_code_v2(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Partner tier evaluation and read-only dashboard summaries
-- ---------------------------------------------------------------------------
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

  if v_event.event_start_at >= v_event_day_start then
    return jsonb_build_object('success', false, 'reason', 'event_not_finished');
  end if;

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

  update public.public_event
  set partner_tier_evaluated_at = now()
  where id = v_event.id;

  select * into v_venue from public.venues where id = p_venue_id;

  return jsonb_build_object(
    'success', true,
    'partner_tier', v_venue.partner_tier,
    'tickets_sold', v_sold,
    'total_capacity', v_event.total_capacity,
    'sell_through_percent', v_sell_through,
    'days_published_before_event', round(coalesce(v_days_published, 0), 2),
    'gold_eligible', v_gold_eligible,
    'upgraded_now', v_upgraded,
    'next_event_fee_discount_percentage', v_venue.next_event_fee_discount_percentage,
    'featured_banner_credit', v_venue.next_event_featured_banner_credit
  );
end;
$function$;

revoke all on function public.evaluate_venue_partner_tier(uuid) from public, anon, authenticated;
grant execute on function public.evaluate_venue_partner_tier(uuid) to service_role;

create or replace function public.evaluate_all_venue_partner_tiers()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event record;
  v_count integer := 0;
begin
  for v_event in
    select venue_id
    from public.public_event
    where event_start_at is not null
      and event_start_at <
        (date_trunc('day', now() at time zone 'Africa/Johannesburg')
          at time zone 'Africa/Johannesburg')
      and partner_tier_evaluated_at is null
  loop
    perform public.evaluate_venue_partner_tier(v_event.venue_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.evaluate_all_venue_partner_tiers() from public, anon, authenticated;
grant execute on function public.evaluate_all_venue_partner_tiers() to service_role;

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
  v_sold integer;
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

  select count(*)::integer, max(total_capacity),
         max(extract(epoch from (event_start_at - published_at)) / 86400.0)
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
        then round((v_sold::numeric / v_capacity::numeric) * 100, 2)
        else 0 end,
    'days_published_before_event', round(coalesce(v_days, 0), 2),
    'gold_sell_through_target', 80,
    'gold_publish_days_target', 30
  );
end;
$function$;

revoke all on function public.get_venue_partner_status(uuid) from public, anon;
grant execute on function public.get_venue_partner_status(uuid) to authenticated;

create or replace function public.get_venue_rewards_analytics(p_venue_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_role text;
  v_start timestamptz;
  v_sold integer := 0;
  v_checked integer := 0;
  v_early_arrivals integer := 0;
  v_early_bird integer := 0;
  v_referral integer := 0;
  v_promos integer := 0;
begin
  select role into v_role
  from public.profiles
  where id = auth.uid()
    and venue_id = p_venue_id;

  if coalesce(v_role, '') not in ('owner', 'coowner') then
    raise exception using errcode = '42501', message = 'Not authorised to view reward analytics';
  end if;

  select event_start_at into v_start
  from public.public_event
  where venue_id = p_venue_id
  limit 1;

  select count(*)::integer,
         count(*) filter (where checked_in)::integer,
         count(*) filter (
           where checked_in_at is not null
             and v_start is not null
             and checked_in_at >= v_start
             and checked_in_at <= v_start + interval '60 minutes'
         )::integer,
         count(*) filter (where is_early_bird)::integer,
         count(*) filter (where referred_by_customer_id is not null)::integer,
         count(*) filter (where nullif(trim(promo_code), '') is not null)::integer
    into v_sold, v_checked, v_early_arrivals, v_early_bird, v_referral, v_promos
  from public.guests
  where venue_id = p_venue_id;

  return jsonb_build_object(
    'early_arrivals_first_hour', v_early_arrivals,
    'early_arrivals_percentage',
      case when v_checked > 0
        then round((v_early_arrivals::numeric / v_checked::numeric) * 100, 2)
        else 0 end,
    'early_bird_tickets', v_early_bird,
    'referral_tickets', v_referral,
    'promo_tickets', v_promos,
    'tickets_sold', v_sold,
    'checked_in', v_checked,
    'event_start_at', v_start
  );
end;
$function$;

revoke all on function public.get_venue_rewards_analytics(uuid) from public, anon;
grant execute on function public.get_venue_rewards_analytics(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Durable post-event delivery queue (only checked-in/verified attendees)
-- ---------------------------------------------------------------------------
create table if not exists public.post_event_reward_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id integer not null references public.public_event(id) on delete cascade,
  event_published_at timestamptz not null,
  guest_id uuid not null references public.guests(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  voucher_id uuid references public.rewards_wallet(id) on delete set null,
  email_status text not null default 'pending'
    check (email_status in ('pending', 'sent', 'skipped', 'failed')),
  whatsapp_status text not null default 'pending'
    check (whatsapp_status in ('pending', 'sent', 'skipped', 'failed')),
  last_error text,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique(event_id, event_published_at, guest_id)
);

alter table public.post_event_reward_deliveries enable row level security;
revoke all on public.post_event_reward_deliveries from public, anon, authenticated;
grant all on public.post_event_reward_deliveries to service_role;

-- ---------------------------------------------------------------------------
-- 9. Scheduled background tasks. Johannesburg is UTC+2 (10:00 = 08:00 UTC).
-- The outbound Edge Function job stays dormant until its two Vault secrets exist.
-- ---------------------------------------------------------------------------
do $cron$
declare
  v_job_id bigint;
begin
  if to_regclass('cron.job') is not null then
    select jobid into v_job_id
    from cron.job
    where jobname = 'pulsea-partner-tier-evaluation';
    if v_job_id is not null then perform cron.unschedule(v_job_id); end if;

    perform cron.schedule(
      'pulsea-partner-tier-evaluation',
      '0 8 * * *',
      'select public.evaluate_all_venue_partner_tiers();'
    );

    select jobid into v_job_id
    from cron.job
    where jobname = 'pulsea-release-expired-reward-reservations';
    if v_job_id is not null then perform cron.unschedule(v_job_id); end if;

    perform cron.schedule(
      'pulsea-release-expired-reward-reservations',
      '*/5 * * * *',
      'select public.release_expired_rewards_voucher_reservations();'
    );

    if to_regclass('net.http_post') is not null
       and to_regclass('vault.decrypted_secrets') is not null then
      select jobid into v_job_id
      from cron.job
      where jobname = 'pulsea-post-event-rewards';
      if v_job_id is not null then perform cron.unschedule(v_job_id); end if;

      perform cron.schedule(
        'pulsea-post-event-rewards',
        '1 8 * * *',
        $command$
        select case
          when exists (select 1 from vault.decrypted_secrets where name = 'pulsea_project_url')
           and exists (select 1 from vault.decrypted_secrets where name = 'pulsea_service_role_key')
          then net.http_post(
            url := (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_project_url')
                   || '/functions/v1/post-event-rewards',
            headers := jsonb_build_object(
              'Content-Type', 'application/json',
              'Authorization', 'Bearer ' ||
                (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_service_role_key'),
              'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_service_role_key')
            ),
            body := '{}'::jsonb,
            timeout_milliseconds := 10000
          )
          else null
        end;
        $command$
      );
    end if;
  end if;
end;
$cron$;

commit;