create or replace function public.get_public_event_by_venue_slug(p_slug text)
returns table (
  venue_id uuid,
  venue_name text,
  venue_slug text,
  event_id integer,
  event_slug text,
  event_name text,
  event_date text,
  event_time text,
  event_location text,
  price_early text,
  price_general text,
  price_vip text,
  organiser_wa text,
  countdown_target timestamptz,
  img_banner text,
  img_flyer text,
  img_gallery text,
  img_slide4 text,
  img_slide5 text,
  dj_lineup jsonb
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    v.id, v.name, v.slug,
    e.id, e.slug, e.name, e.date, e.time, e.location,
    e.price_early, e.price_general, e.price_vip, e.organiser_wa,
    e.countdown_target, e.img_banner, e.img_flyer, e.img_gallery,
    e.img_slide4, e.img_slide5, e.dj_lineup
  from public.venues v
  join public.public_event e on e.venue_id = v.id
  where v.slug = lower(trim(p_slug))
  limit 1;
$$;

grant execute on function public.get_public_event_by_venue_slug(text) to anon, authenticated;
