-- Final reliability hardening: retry transient render failures with bounded exponential backoff.
alter table public.video_render_jobs
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_failed_at timestamptz;

create index if not exists video_render_jobs_retry_queue_idx
  on public.video_render_jobs(status, next_attempt_at, created_at)
  where status = 'queued';

create or replace function public.claim_video_render_job(p_worker_id text)
returns setof public.video_render_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_worker_id is null or length(trim(p_worker_id)) = 0 then
    raise exception 'worker_id is required';
  end if;

  -- Recover expired leases and apply the same bounded backoff as normal failures.
  with expired as (
    update public.video_render_jobs
       set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
           error = case when attempts >= max_attempts
                        then coalesce(error, 'Worker lease expired after maximum attempts.')
                        else coalesce(error, 'Worker lease expired; retry scheduled.') end,
           last_failed_at = now(),
           next_attempt_at = case when attempts >= max_attempts then null
             else now() + make_interval(secs => least(21600, (30 * power(2, greatest(attempts - 1, 0)))::integer)) end,
           completed_at = case when attempts >= max_attempts then now() else null end,
           claimed_by = null,
           lease_expires_at = null,
           updated_at = now()
     where status = 'processing'
       and lease_expires_at is not null
       and lease_expires_at < now()
    returning idea_id, owner_id, status, id, error
  )
  update public.content_ideas i
     set video_production_status = 'failed',
         video_verification = jsonb_build_object(
           'stage', 'render_failed',
           'jobId', expired.id,
           'error', expired.error
         )
    from expired
   where expired.status = 'failed'
     and i.id = expired.idea_id
     and i.owner_id = expired.owner_id;

  return query
  with candidate as (
    select id
      from public.video_render_jobs
     where status = 'queued'
       and attempts < max_attempts
       and (next_attempt_at is null or next_attempt_at <= now())
     order by coalesce(next_attempt_at, created_at) asc, created_at asc
     for update skip locked
     limit 1
  )
  update public.video_render_jobs j
     set status = 'processing',
         claimed_by = p_worker_id,
         attempts = j.attempts + 1,
         started_at = now(),
         last_heartbeat_at = now(),
         lease_expires_at = now() + interval '2 hours',
         next_attempt_at = null,
         updated_at = now()
    from candidate
   where j.id = candidate.id
  returning j.*;
end;
$$;

revoke all on function public.claim_video_render_job(text) from public, anon, authenticated;
grant execute on function public.claim_video_render_job(text) to service_role;
