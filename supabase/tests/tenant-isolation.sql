-- Tenant isolation verification for the two synthetic admin accounts.
-- Run against a Supabase database with the synthetic test users present.
-- Every write test is wrapped in a transaction and rolled back.

-- Venue A owner must only see A's tenant rows.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','cfec26c9-70ca-47f8-85ed-5dd446f8d6d5',true);

do $$
begin
  if (select count(*) from public.event_settings) <> 1 then raise exception 'FAIL A event_settings visibility'; end if;
  if (select count(*) from public.public_event) <> 1 then raise exception 'FAIL A public_event visibility'; end if;
  if (select count(*) from public.guests) <> 2 then raise exception 'FAIL A guests visibility'; end if;
  if exists (select 1 from public.event_settings where venue_id='b0000000-0000-0000-0000-000000000002') then raise exception 'FAIL A can read B event_settings'; end if;
  if exists (select 1 from public.public_event where venue_id='b0000000-0000-0000-0000-000000000002') then raise exception 'FAIL A can read B public_event'; end if;
  if exists (select 1 from public.guests where venue_id='b0000000-0000-0000-0000-000000000002') then raise exception 'FAIL A can read B guests'; end if;
end $$;
rollback;

-- Venue B owner must only see B's tenant rows.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','cb35801d-dbfb-4aeb-b97d-ee552b05e578',true);

do $$
begin
  if (select count(*) from public.event_settings) <> 1 then raise exception 'FAIL B event_settings visibility'; end if;
  if (select count(*) from public.public_event) <> 1 then raise exception 'FAIL B public_event visibility'; end if;
  if (select count(*) from public.guests) <> 1 then raise exception 'FAIL B guests visibility'; end if;
  if exists (select 1 from public.event_settings where venue_id='a0000000-0000-0000-0000-000000000001') then raise exception 'FAIL B can read A event_settings'; end if;
  if exists (select 1 from public.public_event where venue_id='a0000000-0000-0000-0000-000000000001') then raise exception 'FAIL B can read A public_event'; end if;
  if exists (select 1 from public.guests where venue_id='a0000000-0000-0000-0000-000000000001') then raise exception 'FAIL B can read A guests'; end if;
end $$;
rollback;

-- Anonymous public visitors must still be able to read public_event rows.
begin;
set local role anon;

do $$
begin
  if (select count(*) from public.public_event) <> 2 then raise exception 'FAIL anon public_event access'; end if;
end $$;
rollback;

-- Database-layer write isolation: Venue A cannot update Venue B's event or guest rows.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','cfec26c9-70ca-47f8-85ed-5dd446f8d6d5',true);

do $$
declare
  affected integer;
begin
  update public.public_event
     set name = name
   where venue_id='b0000000-0000-0000-0000-000000000002';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL A updated B public_event'; end if;

  update public.guests
     set checked_in = checked_in
   where venue_id='b0000000-0000-0000-0000-000000000002';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'FAIL A updated B guests'; end if;
end $$;
rollback;
