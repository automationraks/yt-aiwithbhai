alter table public.publishing_targets
 add column if not exists channel_workspace_id uuid references public.channel_workspaces(id) on delete cascade,
 add column if not exists dispatch_attempts integer not null default 0,
 add column if not exists dispatch_lock_expires_at timestamptz,
 add column if not exists runner_run_id text;
alter table public.publishing_targets drop constraint if exists publishing_targets_dispatch_status_check;
alter table public.publishing_targets add constraint publishing_targets_dispatch_status_check
 check(dispatch_status in ('pending','dispatching','sent','running','completed','failed','not_configured'));
update public.publishing_targets set dispatch_status='pending',dispatch_attempts=0 where status='scheduled' and dispatch_status='not_configured';
update public.publishing_targets p set channel_workspace_id=i.channel_workspace_id from public.content_ideas i where i.id=p.idea_id and p.channel_workspace_id is null;\ncreate index if not exists publishing_targets_workspace_idx on public.publishing_targets(owner_id,channel_workspace_id,scheduled_at);\nupdate public.publishing_targets p set channel_workspace_id=i.channel_workspace_id from public.content_ideas i where i.id=p.idea_id and p.channel_workspace_id is null;
create index if not exists publishing_targets_workspace_idx on public.publishing_targets(owner_id,channel_workspace_id,scheduled_at);
create index if not exists publishing_targets_ephemeral_dispatch_idx on public.publishing_targets(dispatch_status,scheduled_at) where status='scheduled';

create or replace function public.recover_stale_ephemeral_publishing_targets() returns integer
language plpgsql security definer set search_path=public as $$
declare affected integer;
begin
 update public.publishing_targets set dispatch_status='failed',
 status=case when dispatch_attempts>=3 then 'failed' else status end,
 dispatch_lock_expires_at=null,
 error_message=coalesce(error_message,'Temporary GitHub Actions runner lease expired.'),
 updated_at=now()
 where status='scheduled' and dispatch_status in ('dispatching','sent','running')
 and dispatch_lock_expires_at is not null and dispatch_lock_expires_at<now();
 get diagnostics affected=row_count;return affected;
end;$$;

create or replace function public.claim_due_ephemeral_publishing_targets(p_limit integer default 10)
returns setof public.publishing_targets language plpgsql security definer set search_path=public as $$
begin
 return query with due as (
  select id from public.publishing_targets where status='scheduled'
   and dispatch_status in ('pending','failed') and dispatch_attempts<3
   and scheduled_at<=now()+interval '2 minutes' and scheduled_at>=now()-interval '1 day'
  order by scheduled_at for update skip locked limit greatest(1,least(coalesce(p_limit,10),20))
 )
 update public.publishing_targets p set dispatch_status='dispatching',
  dispatch_attempts=p.dispatch_attempts+1,dispatch_lock_expires_at=now()+interval '15 minutes',
  dispatch_attempted_at=now(),error_message=null,updated_at=now()
 from due where p.id=due.id returning p.*;
end;$$;

create or replace function public.claim_ephemeral_publishing_target(p_target_id uuid,p_runner_run_id text)
returns setof public.publishing_targets language plpgsql security definer set search_path=public as $$
begin
 return query update public.publishing_targets set dispatch_status='running',
  runner_run_id=p_runner_run_id,dispatch_lock_expires_at=now()+interval '60 minutes',updated_at=now()
 where id=p_target_id and status='scheduled' and dispatch_status in ('dispatching','sent')
 and (dispatch_lock_expires_at is null or dispatch_lock_expires_at>now()) returning *;
end;$$;

revoke all on function public.recover_stale_ephemeral_publishing_targets() from public,anon,authenticated;
revoke all on function public.claim_due_ephemeral_publishing_targets(integer) from public,anon,authenticated;
revoke all on function public.claim_ephemeral_publishing_target(uuid,text) from public,anon,authenticated;
grant execute on function public.recover_stale_ephemeral_publishing_targets() to service_role;
grant execute on function public.claim_due_ephemeral_publishing_targets(integer) to service_role;
grant execute on function public.claim_ephemeral_publishing_target(uuid,text) to service_role;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;
create or replace function public.invoke_ephemeral_n8n_publishing_dispatch() returns void
language plpgsql security definer set search_path=public,extensions,vault as $$
declare app_url text; cron_secret text;
begin
 select decrypted_secret into app_url from vault.decrypted_secrets where name='ephemeral_n8n_app_url' limit 1;
 select decrypted_secret into cron_secret from vault.decrypted_secrets where name='ephemeral_n8n_cron_secret' limit 1;
 if app_url is null or cron_secret is null then raise warning 'Ephemeral n8n Vault secrets are missing.';return;end if;
 perform net.http_post(url:=rtrim(app_url,'/')||'/api/cron/dispatch-ephemeral-n8n',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||cron_secret),
  body:='{}'::jsonb,timeout_milliseconds:=10000);
end;$$;
revoke all on function public.invoke_ephemeral_n8n_publishing_dispatch() from public,anon,authenticated;
select cron.unschedule(jobid) from cron.job where jobname='ephemeral-n8n-publishing-dispatch';
select cron.schedule('ephemeral-n8n-publishing-dispatch','* * * * *','select public.invoke_ephemeral_n8n_publishing_dispatch();');


-- Daily research also uses Supabase's minute scheduler. The application performs
-- the AI request directly; no n8n container is started for this single API call.
create or replace function public.claim_daily_content_schedule(p_schedule_id uuid,p_local_date date)
returns boolean language plpgsql security definer set search_path=public as $$
begin
 update public.automation_schedules
 set dispatching_on=p_local_date,updated_at=now()
 where id=p_schedule_id and enabled=true
   and last_dispatched_on is distinct from p_local_date
   and (dispatching_on is null or dispatching_on is distinct from p_local_date
        or updated_at < now()-interval '15 minutes');
 return found;
end;$$;
revoke all on function public.claim_daily_content_schedule(uuid,date) from public,anon,authenticated;
grant execute on function public.claim_daily_content_schedule(uuid,date) to service_role;

create or replace function public.invoke_daily_content_scheduler()
returns void language plpgsql security definer set search_path=public,extensions,vault as $$
declare app_url text; cron_secret text;
begin
 select decrypted_secret into app_url from vault.decrypted_secrets where name='ephemeral_n8n_app_url' limit 1;
 select decrypted_secret into cron_secret from vault.decrypted_secrets where name='ephemeral_n8n_cron_secret' limit 1;
 if app_url is null or cron_secret is null then raise warning 'Daily research scheduler Vault secrets are missing.';return;end if;
 perform net.http_get(
  url:=rtrim(app_url,'/')||'/api/cron/daily-content',
  headers:=jsonb_build_object('Authorization','Bearer '||cron_secret),
  timeout_milliseconds:=10000
 );
end;$$;
revoke all on function public.invoke_daily_content_scheduler() from public,anon,authenticated;
select cron.unschedule(jobid) from cron.job where jobname='aiwithbhai-daily-content-scheduler';
select cron.schedule('aiwithbhai-daily-content-scheduler','* * * * *','select public.invoke_daily_content_scheduler();');
