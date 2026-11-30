import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticated() {
  const db = await createSupabaseServerClient();
  if (!db) return { error: NextResponse.json({ error: "Supabase is not configured." }, { status: 503 }) };
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return { error: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  return { db, user };
}

export async function GET() {
  const auth = await authenticated();
  if (auth.error) return auth.error;
  const { data: schedule, error } = await auth.db!.from("automation_schedules")
    .upsert({ owner_id: auth.user!.id, schedule_key: "daily_content_research", schedule_time: "12:00", timezone: "Asia/Kolkata", enabled: true }, { onConflict: "owner_id", ignoreDuplicates: true })
    .select("id,schedule_time,timezone,enabled,last_dispatched_on,updated_at").maybeSingle();
  if (error) return NextResponse.json({ error: "Could not load automation schedule. Apply the schedule migration first.", details: error.message }, { status: 500 });
  let current = schedule;
  if (!current) {
    const result = await auth.db!.from("automation_schedules").select("id,schedule_time,timezone,enabled,last_dispatched_on,updated_at")
      .eq("owner_id", auth.user!.id).eq("schedule_key", "daily_content_research").single();
    if (result.error) return NextResponse.json({ error: "Could not read saved schedule.", details: result.error.message }, { status: 500 });
    current = result.data;
  }
  const { data: runs, error: runsError } = await auth.db!.from("automation_schedule_runs")
    .select("id,local_date,configured_time,status,generated_count,saved_count,provider,fallback_used,error_message,started_at,completed_at")
    .eq("owner_id", auth.user!.id).order("started_at", { ascending: false }).limit(10);
  if (runsError) return NextResponse.json({ error: "Could not load execution history. Apply the dynamic schedule migration.", details: runsError.message }, { status: 500 });
  return NextResponse.json({ schedule: current, runs: runs ?? [] });
}

export async function PUT(request: Request) {
  const auth = await authenticated();
  if (auth.error) return auth.error;
  let body: { scheduleTime?: unknown; enabled?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  const scheduleTime = String(body.scheduleTime ?? "");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(scheduleTime)) return NextResponse.json({ error: "Choose a valid time in 24-hour HH:MM format." }, { status: 400 });
  const enabled = body.enabled === undefined ? true : body.enabled === true;
  const { data: current, error: readError } = await auth.db!.from("automation_schedules")
    .select("id,schedule_time,timezone,enabled,last_dispatched_on,updated_at")
    .eq("owner_id", auth.user!.id).eq("schedule_key", "daily_content_research").maybeSingle();
  if (readError) return NextResponse.json({ error: "Could not read current schedule.", details: readError.message }, { status: 500 });
  if (current && current.schedule_time === scheduleTime && current.enabled === enabled) {
    return NextResponse.json({ schedule: current, unchanged: true, message: "Schedule is unchanged; no additional run was queued." });
  }
  const { data, error } = await auth.db!.from("automation_schedules").upsert({
    owner_id: auth.user!.id, schedule_key: "daily_content_research", schedule_time: scheduleTime,
    timezone: "Asia/Kolkata", enabled, updated_at: new Date().toISOString()
  }, { onConflict: "owner_id" }).select("id,schedule_time,timezone,enabled,last_dispatched_on,updated_at").single();
  if (error) return NextResponse.json({ error: "Could not save schedule.", details: error.message }, { status: 500 });
  return NextResponse.json({ schedule: data, message: "Schedule saved. The new schedule revision is eligible independently of earlier runs today." });
}
