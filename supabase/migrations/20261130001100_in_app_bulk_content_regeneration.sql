-- Preserve old generated videos when an approved content package is regenerated.
alter table public.content_idea_script_revisions
  add column if not exists archived_video_storage_path text,
  add column if not exists previous_title text,
  add column if not exists previous_hook text,
  add column if not exists previous_outline jsonb,
  add column if not exists previous_topic text,
  add column if not exists new_title text,
  add column if not exists new_hook text,
  add column if not exists new_outline jsonb,
  add column if not exists new_topic text;

-- Permit regeneration of previously completed (but not published or actively rendering) ideas.
-- Queued jobs are superseded; processing jobs are rejected to avoid racing a live worker.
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
  if v_owner is null then raise exception 'Unauthorized'; end if;
  if p_target_duration_seconds < 30 or p_target_duration_seconds > 60 then
    raise exception 'Target duration must be between 30 and 60 seconds';
  end if;
  if coalesce(trim(p_script_package->>'voiceover'), '') = '' then
    raise exception 'Narration cannot be empty';
  end if;

  select * into v_idea from public.content_ideas
  where id = p_idea_id and owner_id = v_owner and deleted_at is null
  for update;
  if not found then raise exception 'Content idea not found'; end if;
  if v_idea.status = 'published' then raise exception 'Published content cannot be regenerated'; end if;

  if to_regclass('public.video_render_jobs') is not null then
    execute 'select count(*) from public.video_render_jobs where idea_id = $1 and owner_id = $2 and status = $3'
      into v_active_count using p_idea_id, v_owner, 'processing';
    if v_active_count > 0 then raise exception 'A render worker is processing this idea. Wait for it to finish before editing.'; end if;
    execute 'update public.video_render_jobs
      set status = $1, dispatch_status = $2, error = $3,
          claimed_by = null, lease_expires_at = null,
          dispatch_lock_expires_at = null, updated_at = now()
      where idea_id = $4 and owner_id = $5 and status = $6'
      using 'failed', 'failed', 'Superseded by a newer owner-requested content revision.', p_idea_id, v_owner, 'queued';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.content_idea_script_revisions where idea_id = p_idea_id;

  insert into public.content_idea_script_revisions (
    owner_id, idea_id, version, previous_script_package,
    new_script_package, previous_approved_script, previous_approved_script_hash,
    previous_title, previous_hook, previous_outline, previous_topic,
    new_title, new_hook, new_outline, new_topic
  ) values (
    v_owner, p_idea_id, v_version, coalesce(v_idea.script_package, '{}'::jsonb),
    p_script_package - '_revisionMetadata', v_idea.approved_script_snapshot, v_idea.approved_script_hash,
    v_idea.title, v_idea.hook, v_idea.outline, v_idea.topic,
    coalesce(p_script_package->'_revisionMetadata'->>'title', v_idea.title),
    coalesce(p_script_package->'_revisionMetadata'->>'hook', v_idea.hook),
    coalesce(p_script_package->'_revisionMetadata'->'outline', v_idea.outline),
    coalesce(p_script_package->'_revisionMetadata'->>'topic', v_idea.topic)
  );

  update public.content_ideas set
    script_package = p_script_package - '_revisionMetadata',
    title = coalesce(p_script_package->'_revisionMetadata'->>'title', v_idea.title),
    hook = coalesce(p_script_package->'_revisionMetadata'->>'hook', v_idea.hook),
    outline = coalesce(p_script_package->'_revisionMetadata'->'outline', v_idea.outline),
    topic = coalesce(p_script_package->'_revisionMetadata'->>'topic', v_idea.topic),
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
notify pgrst, 'reload schema';
