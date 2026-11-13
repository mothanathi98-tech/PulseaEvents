-- Send referrer notifications shortly after verified ticket insertion.
-- Reuse the protected Vault-backed scheduler credential.

begin;

do $schedule$
declare
  v_job_id bigint;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    raise exception 'pg_net and Supabase Vault are required for referral scheduling';
  end if;

  select jobid into v_job_id
  from cron.job
  where jobname = 'pulsea-referral-notifications';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'pulsea-referral-notifications',
    '* * * * *',
    $command$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pulsea_project_url')
             || '/functions/v1/referral-notifications',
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
$schedule$;

commit;