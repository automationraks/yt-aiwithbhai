-- Final operational hardening: rotate daily cron work across workspaces.
alter table public.channel_workspaces
 add column if not exists last_trend_research_at timestamptz,
 add column if not exists last_analytics_sync_at timestamptz;
create index if not exists channel_workspaces_trend_rotation_idx
 on public.channel_workspaces(is_active,last_trend_research_at nulls first,created_at);
create index if not exists channel_workspaces_analytics_rotation_idx
 on public.channel_workspaces(is_active,last_analytics_sync_at nulls first,created_at);

-- Workspace grants are invitation records; an accepted grant is bound to an
-- authenticated Supabase user, never just an editable email string.
alter table public.workspace_access_grants
 add column if not exists member_user_id uuid references auth.users(id) on delete cascade,
 add column if not exists accepted_at timestamptz,
 add column if not exists invitation_expires_at timestamptz,
 add column if not exists updated_at timestamptz not null default now();
create index if not exists workspace_access_grants_member_idx
 on public.workspace_access_grants(member_user_id,status) where member_user_id is not null;
