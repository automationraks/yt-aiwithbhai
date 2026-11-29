-- Temporary GitHub Actions renderer: dispatch leases, recovery and targeted atomic claims.
alter table public.video_render_jobs
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_failed_at timestamptz,
  add column if not exists dispatch_status text not null default 'pending',
  add column if not exists dispatch_attempts integer not null default 0,
  add column if not exists dispatch_lock_expires_at timestamptz,
  add column if not exists runner_run_id text;

alter table public.video_render_jobs drop constraint if exists video_render_jobs_dispatch_status_check;
alter table public.video_render_jobs add constraint video_render_jobs_dispatch_status_check
  check (dispatch_status in ('pending','dispatching','sent','running','completed','failed'));

create index if not exists video_render_jobs_dispatch_queue_idx
  on public.video_render_jobs(status, dispatch_status, next_attempt_at, created_at)
  where status in ('queued','processing');

create or replace function public.claim_due_video_render_jobs(p_limit integer default 3)
returns setof public.video_render_jobs
language plpgsql security definer set search_path=public as $$
begin
  -- Recover a runner that disappeared after claiming a job.
  update public.video_render_jobs
     set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
         dispatch_status = case when attempts >= max_attempts then 'failed' else 'pending' end,
         error = case when attempts >= max_attempts then 'Render runner lease expired after maximum attempts.' else coalesce(error, 'Render runner lease expired; job recovered.') end,
         claimed_by = null,
         lease_expires_at = null,
         dispatch_lock_expires_at = null,
         next_attempt_at = case when attempts >= max_attempts then null
           else now() + make_interval(secs => least(21600, (30 * power(2, greatest(attempts - 1, 0)))::integer)) end,
         completed_at = case when attempts >= max_attempts then now() else null end,
         updated_at = now()
   where status = 'processing'
     and lease_expires_at is not null
     and lease_expires_at < now();

  update public.content_ideas i
     set video_production_status = case when j.status = 'failed' then 'failed' else 'queued' end,
         video_verification = jsonb_build_object('stage', case when j.status = 'failed' then 'runner_lease_exhausted' else 'runner_lease_recovered' end, 'jobId', j.id, 'detail', j.error)
    from public.video_render_jobs j
   where j.idea_id = i.id
     and j.status in ('queued','failed')
     and j.error in ('Render runner lease expired; job recovered.', 'Render runner lease expired after maximum attempts.');

  -- Recover a dispatched workflow that never claimed its job.
  update public.video_render_jobs
     set dispatch_status = 'pending',
         dispatch_lock_expires_at = null,
         runner_run_id = null,
         updated_at = now()
   where status = 'queued'
     and dispatch_status in ('dispatching','sent')
     and dispatch_lock_expires_at is not null
     and dispatch_lock_expires_at < now();

  return query
  with due as (
    select id
      from public.video_render_jobs
     where status = 'queued'
       and attempts < max_attempts
       and dispatch_attempts < 5
       and dispatch_status in ('pending','failed')
       and (next_attempt_at is null or next_attempt_at <= now())
       and (dispatch_lock_expires_at is null or dispatch_lock_expires_at < now())
     order by coalesce(next_attempt_at, created_at), created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 3), 10))
  )
  update public.video_render_jobs j
     set dispatch_status = 'dispatching',
         dispatch_attempts = j.dispatch_attempts + 1,
         dispatch_lock_expires_at = now() + interval '2 hours',
         updated_at = now()
    from due
   where j.id = due.id
  returning j.*;
end;
$$;

create or replace function public.claim_video_render_job_by_id(p_job_id uuid, p_worker_id text)
returns setof public.video_render_jobs
language plpgsql security definer set search_path=public as $$
begin
  if p_worker_id is null or length(trim(p_worker_id)) = 0 then
    raise exception 'worker_id is required';
  end if;

  return query
  update public.video_render_jobs
     set status = 'processing',
         dispatch_status = 'running',
         claimed_by = p_worker_id,
         attempts = attempts + 1,
         started_at = now(),
         last_heartbeat_at = now(),
         lease_expires_at = now() + interval '2 hours',
         dispatch_lock_expires_at = now() + interval '2 hours',
         next_attempt_at = null,
         updated_at = now()
   where id = p_job_id
     and status = 'queued'
     and dispatch_status in ('dispatching','sent')
     and attempts < max_attempts
     and (dispatch_lock_expires_at is null or dispatch_lock_expires_at > now())
  returning *;
end;
$$;

revoke all on function public.claim_due_video_render_jobs(integer) from public, anon, authenticated;
revoke all on function public.claim_video_render_job_by_id(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_due_video_render_jobs(integer) to service_role;
grant execute on function public.claim_video_render_job_by_id(uuid,text) to service_role;

-- Reuse the existing Supabase Vault values created for the publishing dispatcher.
create or replace function public.invoke_video_render_dispatcher()
returns void language plpgsql security definer set search_path=public,extensions,vault as $$
declare app_url text; cron_secret text;
begin
  select decrypted_secret into app_url
    from vault.decrypted_secrets where name='ephemeral_n8n_app_url' limit 1;
  select decrypted_secret into cron_secret
    from vault.decrypted_secrets where name='ephemeral_n8n_cron_secret' limit 1;
  if app_url is null or cron_secret is null then
    raise warning 'Video render dispatcher Vault secrets are missing.';
    return;
  end if;
  perform net.http_post(
    url:=rtrim(app_url,'/')||'/api/cron/dispatch-video-render',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||cron_secret),
    body:='{}'::jsonb,
    timeout_milliseconds:=10000
  );
end;
$$;
revoke all on function public.invoke_video_render_dispatcher() from public,anon,authenticated;
select cron.unschedule(jobid) from cron.job where jobname='aiwithbhai-video-render-dispatch';
select cron.schedule('aiwithbhai-video-render-dispatch','* * * * *','select public.invoke_video_render_dispatcher();');
