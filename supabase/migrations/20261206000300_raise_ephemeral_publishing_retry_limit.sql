-- Temporary testing allowance: permit up to 100 dispatch/runner attempts.
create or replace function public.recover_stale_ephemeral_publishing_targets() returns integer
language plpgsql security definer set search_path=public as $$
declare affected integer;
begin
 update public.publishing_targets set dispatch_status='failed',
 status=case when dispatch_attempts>=100 then 'failed' else status end,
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
   and dispatch_status in ('pending','failed') and dispatch_attempts<100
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
 return query update public.publishing_targets set status='scheduled',
  dispatch_status='running',runner_run_id=p_runner_run_id,
  dispatch_lock_expires_at=now()+interval '60 minutes',updated_at=now()
 where id=p_target_id and status in ('scheduled','failed')
 and dispatch_attempts<100
 and dispatch_status in ('dispatching','sent','failed')
 and (dispatch_lock_expires_at is null or dispatch_lock_expires_at>now()) returning *;
end;$$;

revoke all on function public.recover_stale_ephemeral_publishing_targets() from public,anon,authenticated;
revoke all on function public.claim_due_ephemeral_publishing_targets(integer) from public,anon,authenticated;
revoke all on function public.claim_ephemeral_publishing_target(uuid,text) from public,anon,authenticated;
grant execute on function public.recover_stale_ephemeral_publishing_targets() to service_role;
grant execute on function public.claim_due_ephemeral_publishing_targets(integer) to service_role;
grant execute on function public.claim_ephemeral_publishing_target(uuid,text) to service_role;
