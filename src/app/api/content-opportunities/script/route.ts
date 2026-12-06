import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function narrationDurationSeconds(value: string) {
  const words = value.normalize("NFKC").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(30, Math.min(60, Math.round(words * 60 / 145)));
}

export async function POST(request: Request) {
  const db = await createSupabaseServerClient();
  if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  let body: { ideaId?: unknown; voiceover?: unknown; script?: unknown; targetDurationSeconds?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (typeof body.ideaId !== "string" || typeof body.voiceover !== "string")
    return NextResponse.json({ error: "Provide ideaId and narration." }, { status: 400 });

  const voiceover = body.voiceover.trim();
  if (voiceover.length < 80 || voiceover.length > 5000)
    return NextResponse.json({ error: "Narration must contain between 80 and 5,000 characters." }, { status: 400 });

  const { data: idea, error } = await db.from("content_ideas")
    .select("id,owner_id,title,status,script_package,target_duration_seconds,video_production_status,deleted_at")
    .eq("id", body.ideaId).eq("owner_id", user.id).is("deleted_at", null).maybeSingle();
  if (error || !idea) return NextResponse.json({ error: "Content idea not found.", details: error?.message }, { status: 404 });

  const duration = narrationDurationSeconds(voiceover);
  const words = voiceover.split(/\\s+/).filter(Boolean);
  const oldPackage = (idea.script_package ?? {}) as Record<string, unknown>;
  const oldScenes = Array.isArray(oldPackage.scenes) ? oldPackage.scenes as Array<Record<string, unknown>> : [];
  const count = 10;
  const scenes = Array.from({ length: count }, (_, index) => {
    const startSeconds = Number((index * duration / count).toFixed(2));
    const endSeconds = Number(((index + 1) * duration / count).toFixed(2));
    const from = Math.floor(index * words.length / count);
    const to = Math.floor((index + 1) * words.length / count);
    const old = oldScenes.find(scene => Number(scene.endSeconds) > startSeconds && Number(scene.startSeconds) < endSeconds) ?? {};
    return {
      startSeconds, endSeconds, narration: words.slice(from, to).join(" "),
      visualPrompt: String(old.visualPrompt ?? "Technically accurate visual illustrating this narration"),
      cameraMotion: String(old.cameraMotion ?? "Slow push-in with subtle parallax"),
      onScreenText: String(old.onScreenText ?? ""),
      audioDirection: String(old.audioDirection ?? "Indian English narration, clear pronunciation")
    };
  });
  const scriptPackage = { ...oldPackage, script: typeof body.script === "string" && body.script.trim() ? body.script.trim() : voiceover,
    voiceover, estimatedDurationSeconds: duration, scenes };

  const { data: saved, error: saveError } = await db.rpc("save_content_idea_script_revision", {
    p_idea_id: idea.id, p_script_package: scriptPackage, p_target_duration_seconds: duration
  });
  if (saveError) return NextResponse.json({ error: saveError.message }, { status: 409 });
  return NextResponse.json({ ok: true, revision: saved, message: "Script saved as a new version. Previous approval was invalidated; review and approve again." });
}
