-- Phase V hardening: keep analytics history isolated by workspace.
alter table public.channel_metric_snapshots add column if not exists workspace_id uuid;
update public.channel_metric_snapshots s
set workspace_id = w.id
from public.channel_workspaces w
where s.owner_id = w.owner_id and w.is_default and s.workspace_id is null;
update public.channel_metric_snapshots s
set workspace_id = w.id
from public.channel_workspaces w
where s.owner_id = w.owner_id and s.workspace_id is null
  and w.id = (select w2.id from public.channel_workspaces w2 where w2.owner_id=s.owner_id and w2.is_active order by w2.created_at limit 1);
do $$
begin
 if exists(select 1 from public.channel_metric_snapshots where workspace_id is null) then
  raise exception 'Analytics workspace backfill incomplete; resolve owners without an active workspace before continuing.';
 end if;
end $$;
alter table public.channel_metric_snapshots alter column workspace_id set not null;
do $$
begin
 if not exists(select 1 from pg_constraint where conname='channel_metric_snapshots_workspace_owner_fkey' and conrelid='public.channel_metric_snapshots'::regclass) then
  alter table public.channel_metric_snapshots add constraint channel_metric_snapshots_workspace_owner_fkey
   foreign key(workspace_id,owner_id) references public.channel_workspaces(id,owner_id) on delete cascade;
 end if;
end $$;
alter table public.channel_metric_snapshots drop constraint if exists channel_metric_snapshots_owner_id_platform_snapshot_date_key;
create unique index if not exists channel_metric_snapshots_workspace_platform_date_uidx
 on public.channel_metric_snapshots(owner_id,workspace_id,platform,snapshot_date);
create index if not exists channel_metric_snapshots_workspace_date_idx
 on public.channel_metric_snapshots(owner_id,workspace_id,snapshot_date desc);

alter table public.channel_weekly_reports add column if not exists workspace_id uuid;
update public.channel_weekly_reports r
set workspace_id = w.id
from public.channel_workspaces w
where r.owner_id = w.owner_id and w.is_default and r.workspace_id is null;
update public.channel_weekly_reports r
set workspace_id = w.id
from public.channel_workspaces w
where r.owner_id = w.owner_id and r.workspace_id is null
  and w.id = (select w2.id from public.channel_workspaces w2 where w2.owner_id=r.owner_id and w2.is_active order by w2.created_at limit 1);
do $$
begin
 if exists(select 1 from public.channel_weekly_reports where workspace_id is null) then
  raise exception 'Weekly report workspace backfill incomplete; resolve owners without an active workspace before continuing.';
 end if;
end $$;
alter table public.channel_weekly_reports alter column workspace_id set not null;
do $$
begin
 if not exists(select 1 from pg_constraint where conname='channel_weekly_reports_workspace_owner_fkey' and conrelid='public.channel_weekly_reports'::regclass) then
  alter table public.channel_weekly_reports add constraint channel_weekly_reports_workspace_owner_fkey
   foreign key(workspace_id,owner_id) references public.channel_workspaces(id,owner_id) on delete cascade;
 end if;
end $$;
alter table public.channel_weekly_reports drop constraint if exists channel_weekly_reports_owner_id_week_start_week_end_key;
create unique index if not exists channel_weekly_reports_workspace_week_uidx
 on public.channel_weekly_reports(owner_id,workspace_id,week_start,week_end);
create index if not exists channel_weekly_reports_workspace_week_idx
 on public.channel_weekly_reports(owner_id,workspace_id,week_start desc);
