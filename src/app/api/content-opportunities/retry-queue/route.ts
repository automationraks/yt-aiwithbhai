import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAppUser } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request: Request) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body: { id?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (!body.id) return NextResponse.json({ error: "Provide a content idea id." }, { status: 400 });
  const db = createSupabaseAdminClient();
  const { data: idea, error: ideaError } = await db.from("content_ideas").select("id,status,video_production_status,approved_script_hash").eq("id", body.id).eq("owner_id", user.id).maybeSingle();
  if (ideaError || !idea) return NextResponse.json({ error: "Content idea not found." }, { status: 404 });
  if (idea.status !== "approved" || !idea.approved_script_hash) return NextResponse.json({ error: "Only an approved idea with a frozen script can be resubmitted." }, { status: 409 });
  if (idea.video_production_status === "processing" || idea.video_production_status === "ready") return NextResponse.json({ error: "This video is already processing or complete." }, { status: 409 });
  const { data: jobs, error: jobError } = await db.from("video_render_jobs").select("id,status,attempts,max_attempts,dispatch_status").eq("owner_id", user.id).eq("idea_id", idea.id).order("created_at", { ascending: false }).limit(1);
  if (jobError) return NextResponse.json({ error: "Could not inspect render queue.", details: jobError.message }, { status: 500 });
  const job = jobs?.[0];
  if (!job) return NextResponse.json({ error: "No existing render job was found. Use Approve and Submit to create a new job." }, { status: 404 });
  if (job.status === "processing") return NextResponse.json({ error: "A render worker has already claimed this job." }, { status: 409 });
  if (job.status === "completed") return NextResponse.json({ error: "This render job is already completed; review the generated video instead." }, { status: 409 });
  const { error: updateError } = await db.from("video_render_jobs").update({
    status: "queued", attempts: 0, dispatch_status: "pending", dispatch_attempts: 0,
    dispatch_lock_expires_at: null, claimed_by: null, lease_expires_at: null,
    next_attempt_at: new Date().toISOString(), error: null, completed_at: null,
    updated_at: new Date().toISOString()
  }).eq("id", job.id).eq("owner_id", user.id);
  if (updateError) return NextResponse.json({ error: "Could not reset failed render job.", details: updateError.message }, { status: 500 });
  await db.from("content_ideas").update({ video_production_status: "queued", video_verification: { stage: "manual_queue_retry", jobId: job.id } }).eq("id", idea.id).eq("owner_id", user.id);
  await logWorkflowEvent({ ownerId: user.id, ideaId: idea.id, workflow: "video_production", eventKey: "manual_queue_retry", stage: "queued_for_retry", status: "queued", message: "Owner manually resubmitted the existing render job to the durable queue.", metadata: { jobId: job.id } });
  return NextResponse.json({ ok: true, jobId: job.id, status: "queued" });
}
