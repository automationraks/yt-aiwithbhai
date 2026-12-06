-- A dispatch lock is a valid lease while it is in the future.
-- The runner must be allowed to claim the target during that lease; only an
-- expired lease should prevent a claim.
create or replace function public.claim_ephemeral_publishing_target(
  p_target_id uuid,
  p_runner_run_id text
)
returns setof public.publishing_targets
language plpgsql
security definer
set search_path=public
as $$
begin
  return query
  update public.publishing_targets
  set status='scheduled',
      dispatch_status='running',
      runner_run_id=p_runner_run_id,
      dispatch_lock_expires_at=now()+interval '60 minutes',
      updated_at=now()
  where id=p_target_id
    and status in ('scheduled','failed')
    and dispatch_attempts<3
    and dispatch_status in ('dispatching','sent','failed')
    and (dispatch_lock_expires_at is null or dispatch_lock_expires_at>now())
  returning *;
end;
$$;

revoke all on function public.claim_ephemeral_publishing_target(uuid,text) from public,anon,authenticated;
grant execute on function public.claim_ephemeral_publishing_target(uuid,text) to service_role;
