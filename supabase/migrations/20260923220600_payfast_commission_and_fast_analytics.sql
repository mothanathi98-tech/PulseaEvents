-- PayFast Option B: platform-primary split payments + venue payment terms + faster analytics
create table if not exists public.venue_payment_settings (
  venue_id uuid primary key references public.venues(id) on delete cascade,
  commission_percentage smallint not null default 0
    check (commission_percentage between 0 and 99),
  payfast_split_merchant_id text
    check (
      payfast_split_merchant_id is null
      or char_length(trim(payfast_split_merchant_id)) between 1 and 50
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.venue_payment_settings enable row level security;

revoke all on table public.venue_payment_settings from public, anon, authenticated;
grant select on table public.venue_payment_settings to authenticated;

drop policy if exists "Venue owners can view payment terms" on public.venue_payment_settings;
create policy "Venue owners can view payment terms"
  on public.venue_payment_settings
  for select
  to authenticated
  using (
    venue_id = (select private.my_venue_id())
    and (select private.my_role()) in ('owner', 'coowner')
  );

insert into public.venue_payment_settings (venue_id, commission_percentage)
select v.id, 0
from public.venues v
on conflict (venue_id) do nothing;

alter table public.payment_intents
  add column if not exists commission_percentage smallint
    check (commission_percentage is null or commission_percentage between 0 and 99);

alter table public.payment_intents
  add column if not exists commission_amount_cents integer
    check (commission_amount_cents is null or commission_amount_cents >= 0);

alter table public.payment_intents
  add column if not exists venue_net_amount_cents integer
    check (venue_net_amount_cents is null or venue_net_amount_cents >= 0);

create index if not exists guests_venue_checked_in_at_idx
  on public.guests (venue_id, checked_in_at desc)
  where checked_in_at is not null;

create or replace function public.get_venue_analytics_summary(p_venue_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_stats jsonb;
  v_hourly jsonb;
  v_commission smallint;
  v_my_venue_id uuid;
  v_my_role text;
begin
  select p.venue_id, p.role
    into v_my_venue_id, v_my_role
  from public.profiles p
  where p.id = auth.uid()
  limit 1;

  if p_venue_id is null
     or v_my_venue_id is distinct from p_venue_id
     or coalesce(v_my_role, '') not in ('owner', 'coowner') then
    raise exception using errcode = '42501', message = 'Not authorised to view venue analytics';
  end if;

  select coalesce(vps.commission_percentage, 0)
    into v_commission
  from public.venue_payment_settings vps
  where vps.venue_id = p_venue_id;

  with event_price as (
    select
      coalesce(es.price_early, 0)::numeric as price_early,
      coalesce(es.price_general, 0)::numeric as price_general,
      coalesce(es.price_vip, 0)::numeric as price_vip
    from public.event_settings es
    where es.venue_id = p_venue_id
  )
  select jsonb_build_object(
    'tickets_sold', count(g.id)::integer,
    'checked_in', count(*) filter (where g.checked_in)::integer,
    'total_people', coalesce(sum(1 + coalesce(g.plus_ones, 0)), 0)::integer,
    'gross_revenue', coalesce(sum(
      case g.ticket_type
        when 'Early Bird' then ep.price_early
        when 'General' then ep.price_general
        when 'VIP' then ep.price_vip
        else 0
      end
    ), 0),
    'by_type', jsonb_build_object(
      'Early Bird', count(*) filter (where g.ticket_type = 'Early Bird')::integer,
      'General', count(*) filter (where g.ticket_type = 'General')::integer,
      'VIP', count(*) filter (where g.ticket_type = 'VIP')::integer
    ),
    'prices', jsonb_build_object(
      'Early Bird', coalesce(max(ep.price_early), 0),
      'General', coalesce(max(ep.price_general), 0),
      'VIP', coalesce(max(ep.price_vip), 0)
    ),
    'checked_revenue', coalesce(sum(
      case when g.checked_in then
        case g.ticket_type
          when 'Early Bird' then ep.price_early
          when 'General' then ep.price_general
          when 'VIP' then ep.price_vip
          else 0
        end
      else 0 end
    ), 0),
    'recent_check_ins', count(*) filter (
      where g.checked_in
        and g.checked_in_at is not null
        and g.checked_in_at >= now() - interval '30 minutes'
    )::integer,
    'commission_percentage', v_commission
  )
  into v_stats
  from public.guests g
  cross join event_price ep
  where g.venue_id = p_venue_id;

  with hours as (
    select generate_series(0, 7) as idx
  ),
  hour_counts as (
    select h.idx, count(g.id)::integer as count
    from hours h
    left join public.guests g
      on g.venue_id = p_venue_id
      and g.checked_in_at >= date_trunc('hour', now()) - ((7 - h.idx) * interval '1 hour')
      and g.checked_in_at < date_trunc('hour', now()) - ((6 - h.idx) * interval '1 hour')
    group by h.idx
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('index', idx, 'count', count) order by idx),
    '[]'::jsonb
  )
  into v_hourly
  from hour_counts;

  return v_stats
    || jsonb_build_object(
      'hourly_counts', v_hourly,
      'commission_amount',
        round((coalesce((v_stats ->> 'gross_revenue')::numeric, 0) * v_commission) / 100, 2),
      'net_revenue',
        round(
          coalesce((v_stats ->> 'gross_revenue')::numeric, 0)
          - (coalesce((v_stats ->> 'gross_revenue')::numeric, 0) * v_commission / 100),
          2
        )
    );
end;
$function$;

revoke all on function public.get_venue_analytics_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_venue_analytics_summary(uuid) to authenticated;
