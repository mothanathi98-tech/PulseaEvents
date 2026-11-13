-- Never trust a browser timestamp for attendance or reward eligibility.
-- Keep the legacy main scanner's update contract, but stamp the transition on
-- the database server before evaluating the first-hour window.

begin;

create or replace function private.prepare_first_hour_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event_start timestamptz;
  v_first_hour_reward text;
begin
  if coalesce(old.checked_in, false) = false and coalesce(new.checked_in, false) = true then
    new.checked_in_at := clock_timestamp();

    select pe.event_start_at,
           coalesce(pe.first_hour_reward_type, 'FREE_WELCOME_DRINK')
      into v_event_start, v_first_hour_reward
    from public.public_event pe
    where pe.venue_id = new.venue_id
    limit 1;

    if v_event_start is not null
       and new.checked_in_at >= v_event_start
       and new.checked_in_at <= v_event_start + interval '60 minutes' then
      new.first_hour_reward_unlocked := true;
      new.reward_unlocked := true;
      new.reward_type := coalesce(new.reward_type, v_first_hour_reward);
      if not (v_first_hour_reward = any(coalesce(new.reward_types, '{}'::text[]))) then
        new.reward_types := array_append(coalesce(new.reward_types, '{}'::text[]), v_first_hour_reward);
      end if;
    end if;
  end if;

  return new;
end;
$function$;

commit;