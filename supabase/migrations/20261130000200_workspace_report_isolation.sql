-- Ensure intelligence and weekly reports are independently keyed per workspace.
alter table public.content_intelligence_reports add column if not exists workspace_id uuid;
update public.content_intelligence_reports r
set workspace_id=w.id
from public.channel_workspaces w
where r.owner_id=w.owner_id and w.is_default and r.workspace_id is null;
update public.content_intelligence_reports r
set workspace_id=w.id
from public.channel_workspaces w
where r.owner_id=w.owner_id and r.workspace_id is null
 and w.id=(select w2.id from public.channel_workspaces w2 where w2.owner_id=r.owner_id and w2.is_active order by w2.created_at limit 1);
do $$
begin
 if exists(select 1 from public.content_intelligence_reports where workspace_id is null) then
  raise exception 'Content intelligence workspace backfill incomplete.';
 end if;
end $$;
alter table public.content_intelligence_reports alter column workspace_id set not null;
do $$
begin
 if not exists(select 1 from pg_constraint where conname='content_intelligence_reports_workspace_owner_fkey' and conrelid='public.content_intelligence_reports'::regclass) then
  alter table public.content_intelligence_reports add constraint content_intelligence_reports_workspace_owner_fkey
   foreign key(workspace_id,owner_id) references public.channel_workspaces(id,owner_id) on delete cascade;
 end if;
end $$;
alter table public.content_intelligence_reports drop constraint if exists content_intelligence_reports_owner_id_report_date_key;
create unique index if not exists content_intelligence_reports_workspace_date_uidx
 on public.content_intelligence_reports(owner_id,workspace_id,report_date);
create unique index if not exists channel_weekly_reports_workspace_week_uidx
 on public.channel_weekly_reports(owner_id,workspace_id,week_start,week_end);
