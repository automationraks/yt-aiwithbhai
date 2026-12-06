import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { id } = await context.params;
  const { data: idea, error: ideaError } = await supabase
    .from("content_ideas")
    .select("id,status,video_production_status,approved_script_hash")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();

  if (ideaError || !idea) return NextResponse.json({ error: "Video production record not found." }, { status: 404 });
  if (idea.status !== "approved" || !idea.approved_script_hash) {
    return NextResponse.json({ error: "Only an already-approved, frozen script can be retried." }, { status: 409 });
  }

  const admin = createSupabaseAdminClient();
  const { data: job, error: jobError } = await admin
    .from("video_render_jobs")
    .select("id,status,script_hash,attempts")
    .eq("idea_id", id)
    .eq("owner_id", user.id)
    .eq("script_hash", idea.approved_script_hash)
    .maybeSingle();

  if (jobError || !job) return NextResponse.json({ error: "Original render job was not found." }, { status: 404 });
  if (job.status === "processing" || idea.video_production_status === "processing") {
    return NextResponse.json({ error: "This video is already processing. Wait for the active render to finish." }, { status: 409 });
  }
  if (!["failed", "queued", "completed"].includes(String(job.status))) {
    return NextResponse.json({ error: "This render job cannot be retried from its current state." }, { status: 409 });
  }

  // A completed video may be explicitly re-rendered after a renderer build update,
  // but only when all 15 uploaded images still belong to this frozen script.
  const { data: assets, error: assetError } = await admin
    .from("scene_asset_jobs")
    .select("sequence,status,asset_storage_path,metadata")
    .eq("owner_id", user.id)
    .eq("idea_id", id)
    .order("sequence", { ascending: true });

  if (assetError) {
    return NextResponse.json({ error: "Could not verify uploaded scene images.", details: assetError.message }, { status: 500 });
  }
  const validAssets = Array.isArray(assets)
    && assets.length === 15
    && assets.every((asset, index) =>
      Number(asset.sequence) === index + 1
      && asset.status === "completed"
      && Boolean(asset.asset_storage_path)
      && asset.metadata?.approvedScriptHash === idea.approved_script_hash
    );

  if (!validAssets) {
    return NextResponse.json({
      error: "Re-render blocked. Upload all 15 scene images for the current approved script before retrying.",
    }, { status: 409 });
  }

  const previousAttempts = Number(job.attempts) || 0;
  const { data: requeuedJob, error: updateJobError } = await admin
    .from("video_render_jobs")
    .update({
      status: "queued",
      dispatch_status: "pending",
      dispatch_attempts: 0,
      dispatch_lock_expires_at: null,
      runner_run_id: null,
      next_attempt_at: null,
      attempts: 0,
      claimed_by: null,
      lease_expires_at: null,
      last_heartbeat_at: null,
      error: null,
      completed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.id)
    .in("status", ["failed", "queued", "completed"])
    .select("id")
    .maybeSingle();

  if (updateJobError) {
    return NextResponse.json({ error: "Could not requeue render job.", details: updateJobError.message }, { status: 500 });
  }
  if (!requeuedJob) {
    return NextResponse.json({ error: "The render job changed state. Refresh and check its status before retrying." }, { status: 409 });
  }

  const { error: updateIdeaError } = await supabase
    .from("content_ideas")
    .update({
      video_production_status: "queued",
      video_verification: {
        stage: "retry_queued",
        jobId: job.id,
        previousAttempts,
        replacingCompletedRender: job.status === "completed",
      },
    })
    .eq("id", id)
    .eq("owner_id", user.id);

  if (updateIdeaError) {
    return NextResponse.json({
      error: "The render job was requeued, but the idea status could not be updated.",
      details: updateIdeaError.message,
    }, { status: 500 });
  }

  await logWorkflowEvent({
    ownerId: user.id,
    ideaId: id,
    workflow: "video_production",
    eventKey: "render_retry_queued",
    stage: "retry_queued",
    status: "queued",
    message: job.status === "completed"
      ? "Owner requested a fresh render of the approved video using the current renderer build."
      : "Owner manually requeued the previously approved render job.",
    metadata: { jobId: job.id, previousAttempts, replacingCompletedRender: job.status === "completed" },
  });

  return NextResponse.json({ ok: true, queued: true, jobId: job.id, replacingCompletedRender: job.status === "completed" }, { status: 202 });
}
