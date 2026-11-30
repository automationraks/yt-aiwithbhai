import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const auth = await createSupabaseServerClient();
  if (!auth) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { data: ideas, error } = await auth
    .from("content_ideas")
    .select("id,title,created_at,video_production_status,video_storage_path,video_verification")
    .eq("owner_id", user.id)
    .in("video_production_status", ["ready", "review_required"])
    .not("video_storage_path", "is", null)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ error: "Could not load generated video records.", details: error.message }, { status: 500 });

  // Use the service role only after authenticating the caller, so the dashboard
  // can verify actual objects in the private bucket without exposing storage keys.
  const storage = createSupabaseAdminClient();
  const candidates = (ideas ?? []).filter((idea) =>
    idea.video_storage_path === user.id + "/" + idea.id + "/final.mp4"
  );

  const checks = await Promise.all(candidates.map(async (idea) => {
    const folder = user.id + "/" + idea.id;
    const { data: objects, error: storageError } = await storage.storage
      .from("generated-videos")
      .list(folder, { search: "final.mp4", limit: 20 });

    if (storageError) throw new Error("Could not verify generated video in Supabase Storage: " + storageError.message);
    const exists = (objects ?? []).some((object) => object.name === "final.mp4" && object.id !== null);
    return exists ? idea : null;
  }));

  return NextResponse.json({
    videos: checks.filter((idea): idea is NonNullable<typeof idea> => idea !== null),
    verifiedAgainstBucket: "generated-videos",
  }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
