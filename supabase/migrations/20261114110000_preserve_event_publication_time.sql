-- Preserve the first time a public event was published.
-- Editing its countdown, name or settings must not reset the 30-day listing clock.

begin;

create or replace function private.track_public_event_publication()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_fee_credit smallint := 0;
  v_feature_credit boolean := false;
begin
  if new.event_start_at is null then
    new.event_start_at := new.countdown_target;
  end if;

  if tg_op = 'INSERT' then
    new.published_at := coalesce(new.published_at, clock_timestamp());

    select v.next_event_fee_discount_percentage,
           v.next_event_featured_banner_credit
      into v_fee_credit, v_feature_credit
    from public.venues v
    where v.id = new.venue_id;

    if coalesce(v_fee_credit, 0) > 0 or coalesce(v_feature_credit, false) then
      new.partner_fee_discount_percentage :=
        greatest(coalesce(new.partner_fee_discount_percentage, 0), coalesce(v_fee_credit, 0));
      new.featured_banner_credit := coalesce(v_feature_credit, false);
      update public.venues
      set next_event_fee_discount_percentage = 0,
          next_event_featured_banner_credit = false
      where id = new.venue_id;
    end if;
  else
    -- First publication time is immutable for this event.
    new.published_at := coalesce(old.published_at, new.published_at, clock_timestamp());

    if new.countdown_target is distinct from old.countdown_target
       or new.event_start_at is distinct from old.event_start_at then
      if new.countdown_target is distinct from old.countdown_target
         and (new.event_start_at is null or old.event_start_at is not distinct from old.countdown_target) then
        new.event_start_at := new.countdown_target;
      end if;

      new.post_event_rewards_processed_at := null;
      new.partner_tier_evaluated_at := null;

      select v.next_event_fee_discount_percentage,
             v.next_event_featured_banner_credit
        into v_fee_credit, v_feature_credit
      from public.venues v
      where v.id = new.venue_id;

      if coalesce(v_fee_credit, 0) > 0 or coalesce(v_feature_credit, false) then
        new.partner_fee_discount_percentage :=
          greatest(coalesce(new.partner_fee_discount_percentage, 0), coalesce(v_fee_credit, 0));
        new.featured_banner_credit := coalesce(v_feature_credit, false);
        update public.venues
        set next_event_fee_discount_percentage = 0,
            next_event_featured_banner_credit = false
        where id = new.venue_id;
      end if;
    end if;
  end if;

  return new;
end;
$function$;

commit;