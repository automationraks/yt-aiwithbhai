import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAppUser } from "@/lib/auth/session";
export const runtime="nodejs";
export const dynamic="force-dynamic";

async function listFiles(db: ReturnType<typeof createSupabaseAdminClient>, bucket: string, root: string) {
  const paths: string[] = [];
  const pending = [root];
  while (pending.length) {
    const folder = pending.shift()!;
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: 1000 });
    if (error) throw new Error("Could not inspect generated-video storage: " + error.message);
    for (const item of data ?? []) {
      const path = folder + "/" + item.name;
      if (item.id === null) pending.push(path);
      else paths.push(path);
    }
  }
  return paths;
}

export async function POST(request: Request) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body: { confirmation?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (body.confirmation !== "DELETE ALL CONTENT") return NextResponse.json({ error: "Explicit reset confirmation is required." }, { status: 400 });
  const db = createSupabaseAdminClient();
  const { data: ideas, error: ideaError } = await db.from("content_ideas").select("id,video_production_status").eq("owner_id", user.id);
  if (ideaError) return NextResponse.json({ error: "Could not inspect content opportunities.", details: ideaError.message }, { status: 500 });
  const ids = (ideas ?? []).map((x: { id: string }) => x.id);
  if (ids.length) {
    const { data: active, error } = await db.from("video_render_jobs").select("id,idea_id,status").eq("owner_id", user.id).in("idea_id", ids).eq("status", "processing");
    if (error) return NextResponse.json({ error: "Could not verify render workers are idle.", details: error.message }, { status: 500 });
    if (active?.length) return NextResponse.json({ error: "Reset blocked: " + active.length + " video render job(s) are actively processing. Wait for them to finish, then retry." }, { status: 409 });
  }
  let files: string[];
  try { files = await listFiles(db, "generated-videos", user.id); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Storage inspection failed." }, { status: 500 }); }
  for (let i = 0; i < files.length; i += 100) {
    const { error } = await db.storage.from("generated-videos").remove(files.slice(i, i + 100));
    if (error) return NextResponse.json({ error: "Could not delete generated video files. Database records were not reset.", details: error.message, deletedFilesBeforeFailure: Math.min(i, files.length) }, { status: 500 });
  }
  if (ids.length) {
    const { error: jobsError } = await db.from("video_render_jobs").delete().eq("owner_id", user.id).in("idea_id", ids);
    if (jobsError) return NextResponse.json({ error: "Videos were removed, but render queue cleanup failed.", details: jobsError.message }, { status: 500 });
    const { error: targetsError } = await db.from("publishing_targets").delete().eq("owner_id", user.id).in("idea_id", ids).neq("status", "published");
    if (targetsError) return NextResponse.json({ error: "Videos and render jobs were removed, but scheduled publishing cleanup failed.", details: targetsError.message }, { status: 500 });
    const { error: deleteError } = await db.from("content_ideas").delete().eq("owner_id", user.id).in("id", ids);
    if (deleteError) return NextResponse.json({ error: "Video files and render jobs were removed, but content records could not be deleted.", details: deleteError.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, deletedIdeas: ids.length, deletedFiles: files.length });
}
