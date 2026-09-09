create or replace function public.create_team_profile(p_user_id uuid, p_role text)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role text;
  actor_venue uuid;
  created_profile public.profiles;
begin
  select p.role, p.venue_id
    into actor_role, actor_venue
  from public.profiles p
  where p.id = auth.uid()
  limit 1;

  if actor_venue is null then
    raise exception 'Authenticated user is not assigned to a venue';
  end if;

  if p_role not in ('owner', 'coowner', 'security') then
    raise exception 'Invalid team role';
  end if;

  if p_role = 'owner' and actor_role <> 'owner' then
    raise exception 'Only an owner can create owner accounts';
  end if;

  if p_role in ('coowner', 'security') and actor_role not in ('owner', 'coowner') then
    raise exception 'Only an owner or coowner can create this team role';
  end if;

  if exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'Team user already has a profile';
  end if;

  insert into public.profiles (id, role, venue_id)
  values (p_user_id, p_role, actor_venue)
  returning * into created_profile;

  return created_profile;
end;
$$;

revoke all on function public.create_team_profile(uuid, text) from public;
grant execute on function public.create_team_profile(uuid, text) to authenticated;
