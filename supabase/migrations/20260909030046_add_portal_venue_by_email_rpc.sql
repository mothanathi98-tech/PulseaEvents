create or replace function public.get_portal_venue_by_email(p_email text)
returns table (venue_name text, venue_slug text)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    v.name,
    v.slug
  from public.profiles p
  join public.venues v on v.id = p.venue_id
  where p.email is not null
    and lower(trim(p.email)) = lower(trim(p_email))
  limit 1;
$$;

revoke all on function public.get_portal_venue_by_email(text) from public;
grant execute on function public.get_portal_venue_by_email(text) to anon, authenticated;
