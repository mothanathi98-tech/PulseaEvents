-- Securely schedule verified-attendee rewards for 10:01 AM Africa/Johannesburg.
-- The scheduler token lives only in Supabase Vault and is checked by a
-- service-role-only RPC. The Edge Function gateway does not accept caller JWTs.

begin;

create or replace function public.verify_rewards_cron_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '');
begin
  if v_role <> 'service_role' then
    return false;
  end if;

  return exists (
    select 1
    from vault.decrypted_secrets s
    where s.name = 'pulsea_rewards_cron_secret'
      and s.decrypted_secret = p_token
  );
end;
$function$;

revoke all on function public.verify_rewards_cron_token(text) from public, anon, authenticated;
grant execute on function public.verify_rewards_cron_token(text) to service_role;

do $setup$
declare
  v_secret text;
  v_job_id bigint;
begin
  if to_regnamespace('net') is null
     or to_regclass('vault.decrypted_secrets') is null then
    raise exception 'pg_net and Supabase Vault are required for post-event scheduling';
  end if;

  if not exists (
    select 1 from vault.decrypted_secrets where name = 'pulsea_project_url'
  ) then
    perform vault.create_secret(
      'https://zmtowqobvcrghtnuossz.supabase.co',
      'pulsea_project_url',
      'Pulsea Staging Supabase API URL for internal scheduled jobs'
    );
  end if;

  if not exists (
    select 1 from vault.decrypted_secrets where name = 'pulsea_publishable_key'
  ) then
    perform vault.create_secret(
      'sb_publishable_lccbyRTnve25INEuybQrGQ_WuWvQhFC',
      'pulsea_publishable_key',
      'Pulsea Staging publishable API key for Edge Function gateway requests'
    );
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'pulsea_rewards_cron_secret'
  limit 1;

  if v_secret is null then
    v_secret := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(
      v_secret,
      'pulsea_rewards_cron_secret',
      'Private bearer credential for the post-event rewards scheduler'
    );
  end if;

  select jobid into v_job_id
  from cron.job
  where jobname = 'pulsea-post-event-rewards';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'pulsea-post-event-rewards',
    '1 8 * * *',
    $command$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_project_url')
             || '/functions/v1/post-event-rewards',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_publishable_key'),
        'Authorization', 'Bearer ' ||
          (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_rewards_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    );
    $command$
  );
end;
$setup$;

commit;