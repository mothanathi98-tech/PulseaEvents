-- Queue referrer notifications only after a referred customer receives
-- a ticket from verified payment finalization. Delivery is handled by a
-- scheduled worker so transient provider failures do not lose the notification.

begin;

create table if not exists public.referral_notifications (
  id uuid primary key default gen_random_uuid(),
  guest_id uuid not null unique references public.guests(id) on delete cascade,
  referrer_customer_id uuid not null references public.customers(id) on delete cascade,
  referred_customer_id uuid not null references public.customers(id) on delete cascade,
  venue_id uuid not null references public.venues(id) on delete cascade,
  event_name text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed')),
  whatsapp_status text not null default 'pending'
    check (whatsapp_status in ('pending', 'sent', 'skipped', 'failed')),
  email_status text not null default 'pending'
    check (email_status in ('pending', 'sent', 'skipped', 'failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referral_notification_distinct_customers
    check (referrer_customer_id <> referred_customer_id)
);

alter table public.referral_notifications enable row level security;
revoke all on public.referral_notifications from public, anon, authenticated;
grant all on public.referral_notifications to service_role;

create index if not exists referral_notifications_pending_idx
  on public.referral_notifications(next_attempt_at, created_at)
  where status in ('pending', 'failed', 'processing');

create or replace function private.enqueue_referral_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event_name text;
begin
  if new.referred_by_customer_id is null
     or new.customer_id is null
     or new.referred_by_customer_id = new.customer_id then
    return new;
  end if;

  select coalesce(pe.name, es.ev_name, 'your event')
    into v_event_name
  from public.public_event pe
  left join public.event_settings es on es.venue_id = pe.venue_id
  where pe.venue_id = new.venue_id
  limit 1;

  insert into public.referral_notifications (
    guest_id, referrer_customer_id, referred_customer_id, venue_id, event_name
  )
  values (
    new.id, new.referred_by_customer_id, new.customer_id,
    new.venue_id, coalesce(v_event_name, 'your event')
  )
  on conflict (guest_id) do nothing;

  return new;
end;
$function$;

drop trigger if exists guests_enqueue_referral_notification on public.guests;
create trigger guests_enqueue_referral_notification
after insert on public.guests
for each row
when (new.referred_by_customer_id is not null)
execute function private.enqueue_referral_notification();

create or replace function public.claim_pending_referral_notifications(p_limit integer default 20)
returns setof public.referral_notifications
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

  return query
  with candidates as (
    select rn.id
    from public.referral_notifications rn
    where rn.attempt_count < 5
      and (
        (rn.status in ('pending', 'failed') and rn.next_attempt_at <= now())
        or (rn.status = 'processing' and rn.locked_at < now() - interval '5 minutes')
      )
    order by rn.created_at
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  )
  update public.referral_notifications rn
  set status = 'processing',
      attempt_count = attempt_count + 1,
      locked_at = now(),
      updated_at = now()
  from candidates c
  where rn.id = c.id
  returning rn.*;
end;
$function$;

revoke all on function public.claim_pending_referral_notifications(integer)
  from public, anon, authenticated;
grant execute on function public.claim_pending_referral_notifications(integer)
  to service_role;

commit;