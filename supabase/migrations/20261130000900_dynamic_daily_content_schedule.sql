create table if not exists public.automation_schedule_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.automation_schedules(id) on delete cascade,
  owner_id uuid not null references public.app_users(id) on delete cascade,
  local_date date not null,
  configured_time text not null check (configured_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  schedule_revision timestamptz not null,
  status text not null default 'running' check (status in ('running','completed','completed_no_new_ideas','failed')),
  attempt_count integer not null default 1 check (attempt_count between 1 and 3),
  generated_count integer not null default 0,
  saved_count integer not null default 0,
  provider text,
  fallback_used boolean not null default false,
  error_message text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  response_metadata jsonb not null default '{}'::jsonb,
  constraint automation_schedule_runs_revision_unique unique(schedule_id, local_date, schedule_revision)
);
create index if not exists automation_schedule_runs_owner_started_idx
  on public.automation_schedule_runs(owner_id, started_at desc);
alter table public.automation_schedule_runs enable row level security;
drop policy if exists automation_schedule_runs_owner_read on public.automation_schedule_runs;
create policy automation_schedule_runs_owner_read on public.automation_schedule_runs
  for select to authenticated using (owner_id = auth.uid());

create or replace function public.claim_daily_content_schedule(
  p_schedule_id uuid,
  p_local_date date,
  p_configured_time text,
  p_schedule_revision timestamptz
) returns uuid
language plpgsql security definer set search_path=public as $$
declare run_id uuid;
begin
  insert into public.automation_schedule_runs(
    schedule_id, owner_id, local_date, configured_time, schedule_revision, status, attempt_count
  )
  select s.id, s.owner_id, p_local_date, p_configured_time, p_schedule_revision, 'running', 1
  from public.automation_schedules s
  where s.id=p_schedule_id and s.enabled=true
    and s.schedule_time=p_configured_time and s.updated_at=p_schedule_revision
  on conflict (schedule_id, local_date, schedule_revision) do nothing
  returning id into run_id;

  if run_id is not null then return run_id; end if;

  update public.automation_schedule_runs r
    set status='running', started_at=now(), completed_at=null,
        error_message=null, generated_count=0, saved_count=0,
        attempt_count=attempt_count+1
  where r.schedule_id=p_schedule_id and r.local_date=p_local_date
    and r.schedule_revision=p_schedule_revision and r.attempt_count < 3
    and (r.status='failed' or (r.status='running' and r.started_at < now()-interval '15 minutes'))
  returning r.id into run_id;
  return run_id;
end;
$$;
revoke all on function public.claim_daily_content_schedule(uuid,date,text,timestamptz) from public, anon, authenticated;
grant execute on function public.claim_daily_content_schedule(uuid,date,text,timestamptz) to service_role;
