-- Daily platform analytics snapshots populated by authorized first-party APIs.
create table if not exists public.platform_analytics_daily (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.app_users(id) on delete cascade,
 workspace_id uuid not null,
 platform text not null check(platform in ('youtube','instagram')),
 metric_date date not null,
 views bigint,
 reach bigint,
 watch_time_minutes numeric(16,2),
 average_view_duration_seconds numeric(12,2),
 average_percentage_viewed numeric(7,3),
 likes bigint,
 comments bigint,
 shares bigint,
 saves bigint,
 followers_gained bigint,
 subscribers_gained bigint,
 followers_total bigint,
 revenue numeric(14,2),
 currency text not null default 'INR',
 source text not null default 'platform_api',
 raw_metrics jsonb not null default '{}'::jsonb,
 synced_at timestamptz not null default now(),
 foreign key(workspace_id,owner_id) references public.channel_workspaces(id,owner_id) on delete cascade,
 unique(owner_id,workspace_id,platform,metric_date)
);
create index if not exists platform_analytics_daily_workspace_date_idx
 on public.platform_analytics_daily(owner_id,workspace_id,platform,metric_date desc);
alter table public.platform_analytics_daily enable row level security;
drop policy if exists platform_analytics_daily_owner_all on public.platform_analytics_daily;
create policy platform_analytics_daily_owner_all on public.platform_analytics_daily for all to authenticated
 using(owner_id=(select id from public.app_users where id=auth.uid()))
 with check(owner_id=(select id from public.app_users where id=auth.uid()));
