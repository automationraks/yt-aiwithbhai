import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  if ((targets ?? []).some((target) => ["scheduled", "published", "publishing"].includes(String(target.status)) || ["dispatching", "running"].includes(String(target.dispatch_status)))) {
    return NextResponse.json({ error: "This video has an active or completed publishing record. Resolve its publishing schedule before discarding the video." }, { status: 409 });
  }

  const expectedPath = user.id + "/" + id + "/final.mp4";
  if (idea.video_storage_path && idea.video_storage_path !== expectedPath) {
    return NextResponse.json({ error: "The stored video path does not match this user's video folder. No files were deleted." }, { status: 409 });
  }
  if (idea.video_storage_path === expectedPath) {
    const { data: objects, error: listError } = await admin.storage.from("generated-videos")
      .list(user.id + "/" + id, { search: "final.mp4", limit: 20 });
    if (listError) return NextResponse.json({ error: "Could not verify the video file.", details: listError.message }, { status: 500 });
    if ((objects ?? []).some((object) => object.name === "final.mp4" && object.id !== null)) {
      const { error: removeError } = await admin.storage.from("generated-videos").remove([expectedPath]);
      if (removeError) return NextResponse.json({ error: "Could not delete the generated MP4.", details: removeError.message }, { status: 500 });
    }
  }

  const { error: updateError } = await auth.from("content_ideas").update({
    video_storage_path: null,
    video_production_status: "not_started",
    video_verification: { stage: "video_discarded", discardedAt: new Date().toISOString(), retainedApprovedScript: true },
  }).eq("id", id).eq("owner_id", user.id);
  if (updateError) return NextResponse.json({ error: "The MP4 was removed, but the video record could not be updated.", details: updateError.message }, { status: 500 });

  await logWorkflowEvent({
    ownerId: user.id, ideaId: id, workflow: "video_production",
    eventKey: "generated_video_discarded", stage: "discarded", status: "completed",
    message: "Owner discarded the generated MP4 while retaining the approved script and uploaded scene images.",
    metadata: { storagePath: expectedPath },
  });
  return NextResponse.json({ ok: true, discarded: true, retainedScript: true, retainedSceneAssets: true });
}
