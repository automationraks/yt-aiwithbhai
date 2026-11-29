-- Separate scheduler fairness from successful-sync timestamps.
-- A failed workspace must not monopolize the first batch, and successful-sync
-- timestamps must continue to represent completed work rather than attempts.
alter table public.channel_workspaces
  add column if not exists last_trend_attempt_at timestamptz,
  add column if not exists last_analytics_attempt_at timestamptz;

create index if not exists channel_workspaces_trend_attempt_rotation_idx
  on public.channel_workspaces(is_active, last_trend_attempt_at nulls first, created_at);

create index if not exists channel_workspaces_analytics_attempt_rotation_idx
  on public.channel_workspaces(is_active, last_analytics_attempt_at nulls first, created_at);

-- Seed attempt timestamps from existing success timestamps so rollout does
-- not reset the rotation order for already-active workspaces.
update public.channel_workspaces
   set last_trend_attempt_at = last_trend_research_at
 where last_trend_attempt_at is null
   and last_trend_research_at is not null;

update public.channel_workspaces
   set last_analytics_attempt_at = last_analytics_sync_at
 where last_analytics_attempt_at is null
   and last_analytics_sync_at is not null;

-- Preserve Instagram's aggregate interaction metric without mislabelling it as likes.
alter table public.platform_analytics_daily
  add column if not exists total_interactions bigint;
