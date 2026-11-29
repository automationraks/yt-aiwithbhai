-- Assign Instagram research captures to a workspace so intelligence reports
-- never mix data across separate channel brands.
alter table public.instagram_content_sources add column if not exists workspace_id uuid;
update public.instagram_content_sources s
set workspace_id=w.id
from public.channel_workspaces w
where s.owner_id=w.owner_id and w.is_default and s.workspace_id is null;
update public.instagram_content_sources s
set workspace_id=w.id
from public.channel_workspaces w
where s.owner_id=w.owner_id and s.workspace_id is null
 and w.id=(select w2.id from public.channel_workspaces w2 where w2.owner_id=s.owner_id and w2.is_active order by w2.created_at limit 1);
create index if not exists instagram_content_sources_workspace_idx
 on public.instagram_content_sources(owner_id,workspace_id,timestamp desc);
do $$
begin
 if not exists(select 1 from pg_constraint where conname='instagram_content_sources_workspace_owner_fkey' and conrelid='public.instagram_content_sources'::regclass) then
  alter table public.instagram_content_sources add constraint instagram_content_sources_workspace_owner_fkey
   foreign key(workspace_id,owner_id) references public.channel_workspaces(id,owner_id) on delete cascade;
 end if;
end $$;
