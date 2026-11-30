-- Idempotent repair for the owner-scoped content script revision RPC.\n-- Recreates the RPC if it was missing and asks PostgREST to refresh its schema cache.
create table if not exists public.content_idea_script_revisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  idea_id uuid not null references public.content_ideas(id) on delete cascade,
  version integer not null,
  previous_script_package jsonb not null default '{}'::jsonb,
  new_script_package jsonb not null,
  previous_approved_script text,
  previous_approved_script_hash text,
  created_at timestamptz not null default now(),
  unique (idea_id, version)
);

alter table public.content_idea_script_revisions enable row level security;
drop policy if exists "Owners can read their content script revisions" on public.content_idea_script_revisions;
create policy "Owners can read their content script revisions"
  on public.content_idea_script_revisions for select
  to authenticated using (owner_id = auth.uid());

revoke all on public.content_idea_script_revisions from anon, authenticated;
grant select on public.content_idea_script_revisions to authenticated;

create or replace function public.save_content_idea_script_revision(
  p_idea_id uuid,
  p_script_package jsonb,
  p_target_duration_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_idea public.content_ideas%rowtype;
  v_version integer;
  v_active_count integer;
begin
  if v_owner is null then
    raise exception 'Unauthorized';
  end if;
  if p_target_duration_seconds < 30 or p_target_duration_seconds > 60 then
    raise exception 'Target duration must be between 30 and 60 seconds';
  end if;
  if coalesce(trim(p_script_package->>'voiceover'), '') = '' then
    raise exception 'Narration cannot be empty';
  end if;

  select * into v_idea
  from public.content_ideas
  where id = p_idea_id and owner_id = v_owner and deleted_at is null
  for update;

  if not found then
    raise exception 'Content idea not found';
  end if;
  if v_idea.status = 'published' or v_idea.video_production_status in ('queued','processing','ready') then
    raise exception 'Published, queued, processing, or completed videos cannot be edited';
  end if;

  if to_regclass('public.video_render_jobs') is not null then
    execute 'select count(*) from public.video_render_jobs where idea_id = $1 and owner_id = $2 and status = $3'
      into v_active_count using p_idea_id, v_owner, 'processing';
    if v_active_count > 0 then
      raise exception 'A render worker is processing this idea. Wait for it to finish before editing.';
    end if;
    execute 'update public.video_render_jobs
      set status = $1, dispatch_status = $2,
          error = $3, claimed_by = null, lease_expires_at = null,
          dispatch_lock_expires_at = null, updated_at = now()
      where idea_id = $4 and owner_id = $5 and status = $6'
      using 'failed', 'failed', 'Superseded by a newer owner-approved script revision.', p_idea_id, v_owner, 'queued';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.content_idea_script_revisions
  where idea_id = p_idea_id;

  insert into public.content_idea_script_revisions (
    owner_id, idea_id, version, previous_script_package,
    new_script_package, previous_approved_script, previous_approved_script_hash
  ) values (
    v_owner, p_idea_id, v_version, coalesce(v_idea.script_package, '{}'::jsonb),
    p_script_package, v_idea.approved_script_snapshot, v_idea.approved_script_hash
  );

  update public.content_ideas
  set script_package = p_script_package,
      target_duration_seconds = p_target_duration_seconds,
      status = 'planned',
      approved_at = null,
      approved_script_snapshot = null,
      approved_script_hash = null,
      video_segments = null,
      video_verification = null,
      video_production_status = 'not_started',
      video_url = null,
      video_storage_path = null,
      video_transcript = null,
      video_completed_at = null
  where id = p_idea_id and owner_id = v_owner;

  return jsonb_build_object('ok', true, 'version', v_version, 'status', 'planned');
end;
$$;

revoke all on function public.save_content_idea_script_revision(uuid, jsonb, integer) from public, anon;
grant execute on function public.save_content_idea_script_revision(uuid, jsonb, integer) to authenticated;
\n\nnotify pgrst, 'reload schema';\n