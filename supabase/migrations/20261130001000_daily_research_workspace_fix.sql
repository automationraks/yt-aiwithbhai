-- Keep existing scheduled ideas visible in the default Content Opportunities workspace.
-- This only fills missing workspace assignments; it does not move ideas already assigned elsewhere.
update public.content_ideas i
set channel_workspace_id = w.id
from public.channel_workspaces w
where i.owner_id = w.owner_id
  and w.is_active = true
  and w.is_default = true
  and i.channel_workspace_id is null;

create index if not exists content_ideas_workspace_recent_idx
  on public.content_ideas(owner_id, channel_workspace_id, created_at desc);
