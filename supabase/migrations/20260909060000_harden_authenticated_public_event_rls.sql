-- Keep public_event publicly readable for anonymous visitors while preventing
-- authenticated tenant users (Admin) from reading another venue's event row.
-- Tenant isolation for authenticated users is based on profiles.venue_id.

drop policy if exists "Public can view public events" on public.public_event;

create policy "Anon can view public events"
  on public.public_event
  for select
  to anon
  using (true);

create policy "Authenticated users can view public event in own venue"
  on public.public_event
  for select
  to authenticated
  using (venue_id = (select private.my_venue_id()));
