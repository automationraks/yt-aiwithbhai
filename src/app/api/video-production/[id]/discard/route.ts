import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function removeTree(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  prefix: string
): Promise<number> {
  const { data, error } = await admin.storage.from("generated-videos").list(prefix, { limit: 1000 });
  if (error) throw error;
  const files: string[] = [];
  let removed = 0;
  for (const item of data ?? []) {
    const path = prefix + "/" + item.name;
    if (item.id === null) removed += await removeTree(admin, path);
    else files.push(path);
  }
  if (files.length) {
    const { error: removeError } = await admin.storage.from("generated-videos").remove(files);
    if (removeError) throw removeError;
    removed += files.length;
  }
  return removed;
}

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await createSupabaseServerClient();
  if (!auth) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { id } = await context.params;
  const { data: idea, error } = await auth.from("content_ideas")
    .select("id,status,video_production_status,video_storage_path")
    .eq("id", id).eq("owner_id", user.id).maybeSingle();
  if (error || !idea) return NextResponse.json({ error: "Generated video not found." }, { status: 404 });
  if (idea.video_production_status === "processing" || idea.video_production_status === "queued") {
    return NextResponse.json({ error: "This video is queued or processing. Wait until rendering finishes before discarding it." }, { status: 409 });
  }

  const admin = createSupabaseAdminClient();
  const { data: targets, error: targetError } = await admin.from("publishing_targets")
    .select("id,status,dispatch_status")
    .eq("owner_id", user.id).eq("idea_id", id);
  if (targetError) return NextResponse.json({ error: "Could not verify publishing state.", details: targetError.message }, { status: 500 });
  const activeTargets = (targets ?? []).filter((target) =>
    ["scheduled", "publishing"].includes(String(target.status)) ||
    ["dispatching", "running"].includes(String(target.dispatch_status))
  );
  if (activeTargets.length) {
    return NextResponse.json({ error: "This topic still has an active publishing job. Cancel or finish it before discarding the generated media." }, { status: 409 });
  }

  const expectedPath = user.id + "/" + id + "/final.mp4";
  if (idea.video_storage_path && idea.video_storage_path !== expectedPath) {
    return NextResponse.json({ error: "The stored video path does not match this user's video folder. No files were deleted." }, { status: 409 });
  }

  let deletedFiles = 0;
  try {
    // Remove the entire topic folder: final render, scene clips and archived revisions.
    deletedFiles = await removeTree(admin, user.id + "/" + id);
  } catch (e) {
    return NextResponse.json({
      error: "Could not delete every generated video asset for this topic.",
      details: e instanceof Error ? e.message : "Storage cleanup failed",
      deletedFiles,
    }, { status: 500 });
  }

  // Remove the topic's scene-image job records and all historical script revisions.
  const { error: sceneDeleteError } = await admin.from("scene_asset_jobs")
    .delete().eq("owner_id", user.id).eq("idea_id", id);
  if (sceneDeleteError) return NextResponse.json({ error: "Generated media was deleted, but scene-image records could not be cleared.", details: sceneDeleteError.message, deletedFiles }, { status: 500 });

  const { error: revisionDeleteError } = await admin.from("content_idea_script_revisions")
    .delete().eq("owner_id", user.id).eq("idea_id", id);
  if (revisionDeleteError) return NextResponse.json({ error: "Generated media and scene records were deleted, but script revision history could not be cleared.", details: revisionDeleteError.message, deletedFiles }, { status: 500 });

  const { error: updateError } = await auth.from("content_ideas").update({
    script_package: {},
    hook: null,
    outline: null,
    approved_script_snapshot: null,
    approved_script_hash: null,
    video_segments: null,
    video_storage_path: null,
    video_url: null,
    video_transcript: null,
    video_completed_at: null,
    approved_at: null,
    video_production_status: "not_started",
    video_verification: { stage: "topic_content_discarded", discardedAt: new Date().toISOString(), deletedGeneratedFiles: deletedFiles },
  }).eq("id", id).eq("owner_id", user.id);
  if (updateError) return NextResponse.json({ error: "Media was deleted, but the topic's script and production records could not be cleared.", details: updateError.message, deletedFiles }, { status: 500 });

  await logWorkflowEvent({
    ownerId: user.id, ideaId: id, workflow: "video_production",
    eventKey: "generated_video_discarded", stage: "discarded", status: "completed",
    message: "Owner discarded all generated media, scene-image records, script content and script revisions for this topic. Publishing history was retained.",
    metadata: { storagePrefix: user.id + "/" + id, deletedFiles, deletedSceneRecords: true, deletedScriptRevisions: true },
  });
  return NextResponse.json({ ok: true, discarded: true, deletedFiles, deletedSceneRecords: true, deletedScriptRevisions: true, clearedScriptFields: true, retainedTopicMetadata: true, retainedPublishingHistory: true });
}
