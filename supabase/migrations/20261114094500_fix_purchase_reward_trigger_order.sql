-- BEFORE triggers may set NEW columns but cannot yet reference NEW.id
-- from another table with a foreign key. Move the ledger and wallet writes
-- into an AFTER INSERT trigger, where the guest row is guaranteed to exist.

begin;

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
  v_early_reward_type text;
  v_payment_intent public.payment_intents%rowtype;
begin
  if new.purchased_at is null then
    new.purchased_at := coalesce(new.created_at, clock_timestamp());
  end if;

  select * into v_payment_intent
  from public.payment_intents pi
  where pi.reference = new.payment_ref;

  select pe.event_start_at,
         coalesce(pe.early_bird_reward_type, 'FREE_WELCOME_DRINK')
    into v_event_start, v_early_reward_type
  from public.public_event pe
  where pe.venue_id = new.venue_id
  limit 1;

  if v_email is null and v_phone is null then
    raise exception 'A customer needs a verified email address or WhatsApp number';
  end if;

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
        new.name, new.phone, v_phone, new.email, v_email,
        'PUL' || upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 10))
      )
      returning id into v_customer_id;
    exception when unique_violation then
      select c.id into v_customer_id
      from public.customers c
      where (v_email is not null and c.email_normalized = v_email)
         or (v_phone is not null and c.phone_normalized = v_phone)
      order by c.created_at
      limit 1
      for update;
    end;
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

  if v_customer_id is null then
    raise exception 'Unable to resolve customer profile';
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
    select coalesce(pe.early_bird_reward_type, 'FREE_WELCOME_DRINK')
      into v_early_reward_type
    from public.public_event pe
    where pe.venue_id = new.venue_id
    limit 1;
    new.reward_type := coalesce(v_early_reward_type, 'FREE_WELCOME_DRINK');
    new.reward_types := array[new.reward_type];
  end if;

  return new;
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
  v_voucher_code text;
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

  return null;
end;
$function$;

drop trigger if exists guests_apply_customer_purchase_rewards on public.guests;
create trigger guests_apply_customer_purchase_rewards
after insert on public.guests
for each row execute function private.apply_customer_purchase_rewards();

commit;