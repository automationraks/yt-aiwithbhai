import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAppUser } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type TimelineSegment = Record<string, unknown> & {
  sequence?: number;
  startSeconds?: number;
  endSeconds?: number;
  durationSeconds?: number;
};

function durationFromNarration(value: string) {
  const words = value.normalize("NFKC").toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(30, Math.min(60, Math.round(words * 60 / 145)));
}

function retimeSegments(segments: TimelineSegment[], duration: number) {
  const count = segments.length;
  return segments.map((segment, index) => {
    const startSeconds = Number((index * duration / count).toFixed(2));
    const endSeconds = Number(((index + 1) * duration / count).toFixed(2));
    return {
      ...segment,
      startSeconds,
      endSeconds,
      durationSeconds: Number((endSeconds - startSeconds).toFixed(2))
    };
  });
}

export async function POST(request: Request) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  let body: { id?: string };
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (!body.id) return NextResponse.json({ error: "Provide a content idea id." }, { status: 400 });

  const db = createSupabaseAdminClient();
  const { data: idea, error: ideaError } = await db.from("content_ideas")
    .select("id,status,video_production_status,approved_script_hash,approved_script_snapshot,target_duration_seconds,script_package,video_segments")
    .eq("id", body.id).eq("owner_id", user.id).maybeSingle();
  if (ideaError || !idea) return NextResponse.json({ error: "Content idea not found." }, { status: 404 });
  if (idea.status !== "approved" || !idea.approved_script_hash || !idea.approved_script_snapshot) {
    return NextResponse.json({ error: "Only an approved idea with a frozen script can be retried." }, { status: 409 });
  }
  if (idea.video_production_status === "processing") {
    return NextResponse.json({ error: "This video is currently processing. Wait for the active render to finish." }, { status: 409 });
  }

  const { data: jobs, error: jobError } = await db.from("video_render_jobs")
    .select("id,status,attempts,max_attempts,dispatch_status,script_hash,payload")
    .eq("owner_id", user.id).eq("idea_id", idea.id)
    .order("created_at", { ascending: false }).limit(1);
  if (jobError) return NextResponse.json({ error: "Could not inspect render queue.", details: jobError.message }, { status: 500 });
  const job = jobs?.[0];
  if (!job) return NextResponse.json({ error: "No existing render job was found. Approve and submit the frozen script to create one." }, { status: 404 });
  if (job.script_hash !== idea.approved_script_hash) {
    return NextResponse.json({ error: "The render job does not match the currently approved script. Re-approve the script to create a matching job." }, { status: 409 });
  }
  if (job.status === "processing" || job.dispatch_status === "running") {
    return NextResponse.json({ error: "A render worker has already claimed this job." }, { status: 409 });
  }

  const payload = job.payload && typeof job.payload === "object"
    ? job.payload as Record<string, unknown>
    : null;
  const payloadSegments = Array.isArray(payload?.segments)
    ? payload.segments as TimelineSegment[]
    : [];
  const ideaSegments = Array.isArray(idea.video_segments)
    ? idea.video_segments as TimelineSegment[]
    : [];
  if (!payload || !payloadSegments.length || payloadSegments.length !== ideaSegments.length) {
    return NextResponse.json({
      error: "The saved render payload or approved scene timeline is incomplete. The job was not changed."
    }, { status: 409 });
  }

  // Repair the existing job using the frozen narration. The previous retry
  // path only reset attempts and kept the stale 45-second payload unchanged.
  const targetDurationSeconds = durationFromNarration(String(idea.approved_script_snapshot));
  const retimedPayloadSegments = retimeSegments(payloadSegments, targetDurationSeconds);
  const retimedIdeaSegments = retimeSegments(ideaSegments, targetDurationSeconds);
  const scriptPackage = idea.script_package && typeof idea.script_package === "object"
    ? idea.script_package as Record<string, unknown>
    : {};
  const packageScenes = Array.isArray(scriptPackage.scenes)
    ? scriptPackage.scenes as TimelineSegment[]
    : [];
  const retimedScenes = packageScenes.length
    ? retimeSegments(packageScenes, targetDurationSeconds)
    : packageScenes;
  const repairedPayload = {
    ...payload,
    targetDurationSeconds,
    segments: retimedPayloadSegments
  };
  const repairedScriptPackage = {
    ...scriptPackage,
    estimatedDurationSeconds: targetDurationSeconds,
    ...(packageScenes.length ? { scenes: retimedScenes } : {})
  };

  const now = new Date().toISOString();

  const { error: sceneResetError } = await db.from("scene_asset_jobs").update({
    status: "queued",
    attempts: 0,
    error_message: null,
    claimed_by: null,
    lease_expires_at: null,
    updated_at: now
  }).eq("owner_id", user.id).eq("idea_id", idea.id).eq("status", "failed");
  if (sceneResetError) {
    return NextResponse.json({
      error: "Could not reset failed scene-image attempts. The render job was not requeued.",
      details: sceneResetError.message
    }, { status: 500 });
  }

  const { data: updatedJob, error: updateError } = await db.from("video_render_jobs").update({
    payload: repairedPayload,
    status: "queued",
    attempts: 0,
    dispatch_status: "pending",
    dispatch_attempts: 0,
    dispatch_lock_expires_at: null,
    runner_run_id: null,
    claimed_by: null,
    lease_expires_at: null,
    last_heartbeat_at: null,
    next_attempt_at: now,
    error: null,
    completed_at: null,
    updated_at: now
  }).eq("id", job.id).eq("owner_id", user.id)
    .neq("status", "processing")
    .select("id,status").maybeSingle();

  if (updateError) return NextResponse.json({ error: "Could not repair and reset render job.", details: updateError.message }, { status: 500 });
  if (!updatedJob) return NextResponse.json({ error: "The render job changed state while retry was being requested. Refresh and try again." }, { status: 409 });

  const { error: ideaUpdateError } = await db.from("content_ideas").update({
    target_duration_seconds: targetDurationSeconds,
    script_package: repairedScriptPackage,
    video_segments: retimedIdeaSegments,
    video_production_status: "queued",
    video_url: null,
    video_verification: {
      stage: "manual_retry_queued",
      jobId: job.id,
      previousAttempts: job.attempts,
      previousTargetDurationSeconds: Number(idea.target_duration_seconds) || null,
      repairedTargetDurationSeconds: targetDurationSeconds,
      requestedAt: now
    }
  }).eq("id", idea.id).eq("owner_id", user.id);
  if (ideaUpdateError) {
    return NextResponse.json({
      error: "Render payload was repaired and queued, but the content record could not be updated.",
      details: ideaUpdateError.message,
      jobId: job.id,
      targetDurationSeconds
    }, { status: 500 });
  }

  await logWorkflowEvent({
    ownerId: user.id, ideaId: idea.id, workflow: "video_production",
    eventKey: "manual_render_retry", stage: "retry_queued", status: "queued",
    message: "Existing render job repaired from the frozen narration: target duration and scene timeline were recalculated before requeueing.",
    metadata: {
      jobId: job.id,
      previousAttempts: job.attempts,
      previousStatus: job.status,
      previousTargetDurationSeconds: Number(idea.target_duration_seconds) || null,
      repairedTargetDurationSeconds: targetDurationSeconds,
      sceneCount: retimedPayloadSegments.length
    }
  });

  let dispatch: "sent" | "queued" = "queued";
  let dispatchDetail: string | undefined;
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    try {
      const dispatchResponse = await fetch(new URL("/api/cron/dispatch-video-render", request.url), {
        method: "POST",
        headers: { authorization: "Bearer " + cronSecret, "content-type": "application/json" },
        body: "{}",
        cache: "no-store",
        signal: AbortSignal.timeout(25000)
      });
      const result = await dispatchResponse.json().catch(() => ({})) as { dispatched?: number; error?: string };
      if (dispatchResponse.ok && Number(result.dispatched) > 0) dispatch = "sent";
      else dispatchDetail = result.error || "The job remains queued for the next scheduled dispatcher run.";
    } catch (error) {
      dispatchDetail = error instanceof Error ? error.message : "Immediate dispatch was unavailable.";
    }
  } else {
    dispatchDetail = "CRON_SECRET is not configured; the scheduled dispatcher must pick up this queued job.";
  }

  return NextResponse.json({
    ok: true,
    jobId: job.id,
    status: "queued",
    dispatch,
    targetDurationSeconds,
    message: dispatch === "sent"
      ? "Existing render job repaired and dispatched to the cloud worker."
      : "Existing render job repaired and saved; the scheduled dispatcher will pick it up.",
    ...(dispatchDetail ? { dispatchDetail } : {})
  }, { status: 202 });
}
