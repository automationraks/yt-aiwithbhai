import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { data, error } = await supabase.from("app_notifications").select("*")
    .eq("owner_id", user.id).order("created_at", { ascending: false }).limit(30);
  if (error) return NextResponse.json({ error: "Could not load notifications.", details: error.message }, { status: 500 });
  return NextResponse.json({ notifications: data ?? [], unread: (data ?? []).filter(item => !item.read_at).length });
}
export async function PATCH(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  let body: { id?: unknown; markAllRead?: unknown; clearProductionNotifications?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }

  // Content Opportunities uses this action to clear every production notice,
  // including notices already marked as read. Keep other notification categories.
  if (body.clearProductionNotifications === true) {
    const productionTypes = [
      "video_production_failed",
      "video_review_required",
      "video_ready",
      "video_transcript_mismatch"
    ];
    const { data, error } = await supabase.from("app_notifications").delete()
      .eq("owner_id", user.id).in("notification_type", productionTypes).select("id");
    if (error) return NextResponse.json({ error: "Could not clear production notifications.", details: error.message }, { status: 500 });
    // Generic workflow_failure notices are also production notices when their
    // metadata identifies the video_production workflow. Preserve research/publishing failures.
    const { data: workflowFailures, error: workflowError } = await supabase.from("app_notifications").delete()
      .eq("owner_id", user.id).eq("notification_type", "workflow_failure")
      .contains("metadata", { workflow: "video_production" }).select("id");
    if (workflowError) return NextResponse.json({ error: "Production notices were partially cleared.", details: workflowError.message }, { status: 500 });
    return NextResponse.json({ ok: true, cleared: (data?.length ?? 0) + (workflowFailures?.length ?? 0) });
  }

  let query = supabase.from("app_notifications").update({ read_at: new Date().toISOString() }).eq("owner_id", user.id).is("read_at", null);
  if (body.markAllRead !== true) {
    if (typeof body.id !== "string") return NextResponse.json({ error: "Notification id is required." }, { status: 400 });
    query = supabase.from("app_notifications").update({ read_at: new Date().toISOString() }).eq("owner_id", user.id).eq("id", body.id).is("read_at", null);
  }
  const { error } = await query;
  if (error) return NextResponse.json({ error: "Could not update notification.", details: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
