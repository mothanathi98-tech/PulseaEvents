-- Only notify for the first successful referral conversion between two
-- customers. Subsequent purchases by the same referred customer do not mint
-- duplicate points, fast passes or referrer notifications.

begin;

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

  if not exists (
    select 1
    from public.customer_point_ledger l
    where l.guest_id = new.id
      and l.customer_id = new.referred_by_customer_id
      and l.source_customer_id = new.customer_id
      and l.reason = 'REFERRAL_CONVERSION'
  ) then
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

commit;