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
 const savedScenes = Array.isArray(script.scenes) ? script.scenes as Array<Record<string, unknown>> : [];
 if (!savedScenes.length) return NextResponse.json({ error: "No approved storyboard exists. Re-approve the script to create a narration-aligned storyboard." }, { status: 409 });
 const words = (value: string) => String(value ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().split(/\\s+/).filter(Boolean);
 const expected = words(approvedNarration);
 const actual = words(savedScenes.map(scene => String(scene.narration ?? "")).join(" "));
 if (expected.length !== actual.length || expected.some((word, index) => word !== actual[index]))
  return NextResponse.json({ error: "Saved storyboard narration does not exactly cover the approved script. Re-approve the script before generating images." }, { status: 409 });
 const rows = savedScenes.map((scene, index) => {
  const sequence = index + 1;
  const startSeconds = Number(scene.startSeconds), endSeconds = Number(scene.endSeconds);
  const narration = String(scene.narration ?? "").trim();
  const visualPrompt = String(scene.visualPrompt ?? "").trim();
  if (Number(scene.sequence) !== sequence || startSeconds !== index * 3 || endSeconds !== Math.min(duration, (index + 1) * 3) || !narration || !visualPrompt || !String(scene.cameraMotion ?? "").trim()) return null;
  return {
   owner_id: user.id, workspace_id: ws.id, idea_id: idea.id, sequence,
   prompt: visualPrompt.slice(0, 4000), negative_prompt: "generic abstract technology, unrelated objects, random flowchart, text, logos, watermark",
   provider: "cloudflare-workers-ai", status: "queued", attempts: 0, max_attempts: 3, asset_storage_path: null, asset_url: null, error_message: null, claimed_by: null, lease_expires_at: null,
   metadata: { narration, startSeconds, endSeconds, cameraMotion: scene.cameraMotion, overlayText: scene.onScreenText ?? null, approvedScriptHash: idea.approved_script_hash }
  };
 });
 if (rows.some(row => row === null)) return NextResponse.json({ error: "Saved storyboard contains invalid scene timing or missing visual directions. Re-approve the script." }, { status: 409 });
 const validRows = rows.filter((row): row is NonNullable<typeof row> => row !== null);
 const { data, error: saveError } = await db.from("scene_asset_jobs").upsert(validRows, { onConflict: "owner_id,idea_id,sequence" }).select("*");
 if (saveError) return NextResponse.json({ error: "Could not queue scene asset jobs.", details: saveError.message }, { status: 500 });
 return NextResponse.json({ jobs: data ?? [], queued: rows.length, providerStatus: "queued_for_automated_cloudflare_workers_ai_generation", storyboardSource: "approved_script_package" });
}
