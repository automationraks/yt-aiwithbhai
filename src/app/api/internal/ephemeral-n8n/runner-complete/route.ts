import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(req: Request) {
  const secret = process.env.N8N_RUNNER_SECRET;
  if (!secret || !safeEqual(secret, req.headers.get("x-ephemeral-runner-secret") ?? "")) {
    return NextResponse.json({ error: "Unauthorized runner." }, { status: 401 });
  }

  let body: { targetId?: unknown; runId?: unknown; success?: unknown; error?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (typeof body.targetId !== "string" || typeof body.runId !== "string" || typeof body.success !== "boolean") {
    return NextResponse.json({ error: "targetId, runId and success are required." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: target, error } = await db
    .from("publishing_targets")
    .select("id,status,dispatch_status,runner_run_id,dispatch_attempts,error_message")
    .eq("id", body.targetId)
    .maybeSingle();

  if (error || !target) {
    return NextResponse.json({ error: "Publishing target not found." }, { status: 404 });
  }
  if (target.runner_run_id !== body.runId) {
    return NextResponse.json({ error: "Runner ID mismatch." }, { status: 409 });
  }
  if (target.dispatch_status === "completed") {
    return NextResponse.json({
      ok: target.status === "published",
      alreadyCompleted: true,
      status: target.status
    });
  }
  if (target.dispatch_status !== "running") {
    return NextResponse.json({ error: "Runner is not marked as running." }, { status: 409 });
  }

  // A runner finishing is not proof of publication. Only the platform callback
  // can set a terminal published/failed status. If it did not arrive, fail closed
  // and keep the target out of the automatic due-target retry query.
  const published = target.status === "published";
  const finalStatus = published ? "published" : "failed";
  const message = published
    ? null
    : String(target.error_message || body.error || (body.success
      ? "Runner returned successfully without a terminal platform publication callback."
      : "Temporary publishing runner failed before platform publication was confirmed.")).slice(0, 1000);

  const { error: updateError } = await db
    .from("publishing_targets")
    .update({
      status: finalStatus,
      dispatch_status: published ? "completed" : "failed",
      error_message: message,
      dispatch_lock_expires_at: null,
      updated_at: new Date().toISOString()
    })
    .eq("id", body.targetId)
    .eq("runner_run_id", body.runId)
    .eq("dispatch_status", "running");

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: published,
    status: finalStatus,
    dispatchStatus: published ? "completed" : "failed",
    error: message
  });
}
