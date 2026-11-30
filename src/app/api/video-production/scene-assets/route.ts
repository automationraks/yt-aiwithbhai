import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveWorkspace } from "@/lib/workspaces/context";
import { generateResearchJson } from "@/lib/ai/research";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
 const db = await createSupabaseServerClient();
 if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
 const { data: { user } } = await db.auth.getUser();
 if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
 const ws = await getActiveWorkspace(db, user.id);
 if (!ws) return NextResponse.json({ jobs: [] });
 const { data, error } = await db.from("scene_asset_jobs").select("*").eq("owner_id", user.id)
  .eq("workspace_id", ws.id).order("created_at", { ascending: false }).limit(100);
 if (error) return NextResponse.json({ error: "Required database updates are missing. Apply the latest database migrations and try again.", details: error.message }, { status: 503 });
 return NextResponse.json({ jobs: data ?? [] });
}
export async function POST(request: Request) {
 const db = await createSupabaseServerClient();
 if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
 const { data: { user } } = await db.auth.getUser();
 if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
 let body: { ideaId?: unknown };
 try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
 if (typeof body.ideaId !== "string") return NextResponse.json({ error: "ideaId is required." }, { status: 400 });
 const ws = await getActiveWorkspace(db, user.id);
 if (!ws) return NextResponse.json({ error: "Create a workspace first." }, { status: 409 });
 const { data: idea, error } = await db.from("content_ideas")
  .select("id,title,status,script_package,approved_script_snapshot,approved_script_hash,channel_workspace_id")
  .eq("id", body.ideaId).eq("owner_id", user.id).maybeSingle();
 if (error || !idea) return NextResponse.json({ error: "Content idea not found." }, { status: 404 });
 if (idea.status !== "approved" || !idea.approved_script_hash || !idea.approved_script_snapshot)
  return NextResponse.json({ error: "Only owner-approved ideas with an immutable approved script can enter scene asset generation." }, { status: 409 });
 if (idea.channel_workspace_id && idea.channel_workspace_id !== ws.id)
  return NextResponse.json({ error: "This idea belongs to another workspace. Switch workspaces before continuing." }, { status: 409 });
 const approvedNarration = String(idea.approved_script_snapshot ?? "").trim();
 if (approvedNarration.length < 80) return NextResponse.json({ error: "The approved narration is too short or missing." }, { status: 409 });
 const script = idea.script_package ?? {};
 const duration = Math.max(30, Math.min(60, Math.round(Number(script.estimatedDurationSeconds) || 42)));
 const words = approvedNarration.split(/\s+/).filter(Boolean);
 const count = Math.ceil(duration / 3);
 const storyboardInputs = Array.from({ length: count }, (_, i) => {
  const from = Math.floor(i * words.length / count), to = Math.floor((i + 1) * words.length / count);
  return { sequence: i + 1, startSeconds: i * 3, endSeconds: Math.min(duration, (i + 1) * 3), narration: words.slice(from, to).join(" ") };
 });
 const prompt = "The narration is frozen and must not be rewritten. Return JSON only with a scenes array containing exactly one object per supplied scene. Copy sequence, startSeconds, endSeconds and narration exactly. Add visualPrompt, negativePrompt, cameraMotion and overlayText. Every visual prompt must depict the specific nouns, people, objects, environment and action in that scene's narration. Describe a standalone photorealistic vertical 9:16 documentary shot with subject, setting, action, framing, lighting and focal point. Vary the shot type and composition across adjacent scenes. Avoid generic technology backgrounds, abstract networks, repeated cards, flowcharts unless essential, text in image, logos and watermarks. No generic prompt. Input scenes: " + JSON.stringify({ title: idea.title, topic: script._revisionMetadata?.topic ?? idea.title, scenes: storyboardInputs });
 let generated: { data: unknown; provider: string; model: string };
 try {
  generated = await generateResearchJson("You are a strict visual documentary director. Do not modify narration. Return valid JSON only.", prompt, { task: "approved_script_scene_storyboard" });
 } catch (e) {
  return NextResponse.json({ error: e instanceof Error ? e.message : "AI scene storyboard generation failed." }, { status: 503 });
 }
 const result = generated.data as { scenes?: Array<{ sequence?: number; startSeconds?: number; endSeconds?: number; narration?: string; visualPrompt?: string; negativePrompt?: string; cameraMotion?: string; overlayText?: string }> };
 if (!Array.isArray(result.scenes) || result.scenes.length !== count)
  return NextResponse.json({ error: "AI returned an incomplete storyboard. No scene jobs were queued." }, { status: 502 });
 const rows = storyboardInputs.map((input, i) => {
  const scene = result.scenes![i];
  if (Number(scene.sequence) !== input.sequence || Number(scene.startSeconds) !== input.startSeconds || Number(scene.endSeconds) !== input.endSeconds || String(scene.narration ?? "") !== input.narration || !String(scene.visualPrompt ?? "").trim() || !String(scene.cameraMotion ?? "").trim()) return null;
  return {
   owner_id: user.id, workspace_id: ws.id, idea_id: idea.id, sequence: input.sequence,
   prompt: String(scene.visualPrompt).slice(0, 4000), negative_prompt: String(scene.negativePrompt ?? "generic abstract technology, unrelated objects, random flowchart, text, logos, watermark").slice(0, 1500),
   provider: "cloudflare-workers-ai", status: "queued", attempts: 0, max_attempts: 3, asset_storage_path: null, asset_url: null, error_message: null, claimed_by: null, lease_expires_at: null,
   metadata: { narration: input.narration, startSeconds: input.startSeconds, endSeconds: input.endSeconds, cameraMotion: scene.cameraMotion, overlayText: scene.overlayText ?? null, storyboardProvider: generated.provider, storyboardModel: generated.model, approvedScriptHash: idea.approved_script_hash }
  };
 });
 const validRows = rows.filter((row): row is NonNullable<typeof row> => row !== null);
 if (validRows.length !== count) return NextResponse.json({ error: "AI changed the approved narration or returned incomplete visual directions. No scene jobs were queued." }, { status: 502 });
 const { data, error: saveError } = await db.from("scene_asset_jobs").upsert(validRows, { onConflict: "owner_id,idea_id,sequence" }).select("*");
 if (saveError) return NextResponse.json({ error: "Could not queue scene asset jobs.", details: saveError.message }, { status: 500 });
 return NextResponse.json({ jobs: data ?? [], queued: rows.length, providerStatus: "queued_for_automated_cloudflare_workers_ai_generation", aiProvider: generated.provider });
}
