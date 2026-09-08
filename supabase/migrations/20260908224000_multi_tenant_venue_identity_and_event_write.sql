begin;

alter table public.venues add column if not exists slug text;

update public.venues
set slug = lower(trim(both '-' from regexp_replace(regexp_replace(name, '[^a-zA-Z0-9]+', '-', 'g'), '(^-|-$)', '', 'g')))
where slug is null or btrim(slug) = '';

update public.venues v
set slug = v.slug || '-' || right(v.id::text, 8)
where exists (
  select 1 from public.venues v2 where v2.slug = v.slug and v2.id <> v.id
);

alter table public.venues alter column slug set not null;
create unique index if not exists venues_slug_key on public.venues(slug);

grant select on table public.venues to anon;
drop policy if exists "Public can view venue routing" on public.venues;
create policy "Public can view venue routing"
on public.venues
for select
to anon
using (true);

grant insert, update on table public.public_event to authenticated;
drop policy if exists "Owner and coowner can insert public_event" on public.public_event;
create policy "Owner and coowner can insert public_event"
on public.public_event
for insert
to authenticated
with check (
  venue_id = (select private.my_venue_id())
  and (select private.my_role()) = any (array['owner'::text, 'coowner'::text])
);

drop policy if exists "Owner and coowner can update public_event" on public.public_event;
create policy "Owner and coowner can update public_event"
on public.public_event
for update
to authenticated
using (
  venue_id = (select private.my_venue_id())
  and (select private.my_role()) = any (array['owner'::text, 'coowner'::text])
)
with check (
  venue_id = (select private.my_venue_id())
  and (select private.my_role()) = any (array['owner'::text, 'coowner'::text])
);

create or replace function public.update_public_event_lineup(p_lineup text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_venue_id uuid;
  v_lineup jsonb;
  v_role text;
begin
  v_venue_id := (select private.my_venue_id());
  v_role := (select private.my_role());
  if v_venue_id is null then raise exception 'No venue is assigned to the authenticated user'; end if;
  if v_role not in ('owner', 'coowner') then raise exception 'Owner or coowner access required'; end if;
  v_lineup := coalesce(p_lineup::jsonb, '[]'::jsonb);
  if jsonb_typeof(v_lineup) <> 'array' then raise exception 'DJ lineup must be a JSON array'; end if;

  update public.event_settings
  set dj_lineup = v_lineup, updated_at = now()
  where venue_id = v_venue_id;
  if not found then raise exception 'Event settings row not found for venue'; end if;

  update public.public_event
  set dj_lineup = v_lineup
  where venue_id = v_venue_id;
  if not found then raise exception 'Public event row not found for venue'; end if;

  return jsonb_build_object('venue_id', v_venue_id, 'dj_lineup', v_lineup);
end;
$$;

grant execute on function public.update_public_event_lineup(text) to authenticated;

commit;
