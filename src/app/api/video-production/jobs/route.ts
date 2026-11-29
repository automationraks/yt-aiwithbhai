import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const sessionClient = await createSupabaseServerClient();
  if (!sessionClient) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  const { data: { user }, error: authError } = await sessionClient.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from("video_render_jobs")
    .select("id,idea_id,status,attempts,max_attempts,dispatch_status,dispatch_attempts,started_at,completed_at,last_heartbeat_at,next_attempt_at,error,updated_at")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    // Keep the dashboard usable before the cloud-render migration is applied.
    return NextResponse.json({ jobs: [], warning: "Cloud render job details are unavailable until the render queue migration is applied." });
  }
  return NextResponse.json({ jobs: data ?? [] });
}
