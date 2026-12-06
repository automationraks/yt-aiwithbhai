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

  let body: { targetId?: unknown; runId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (typeof body.targetId !== "string" || typeof body.runId !== "string") {
    return NextResponse.json({ error: "targetId and runId are required." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: target, error } = await db
    .from("publishing_targets")
    .select("id,status,dispatch_status,runner_run_id,platform_post_id,published_url,error_message")
    .eq("id", body.targetId)
    .maybeSingle();

  if (error || !target) {
    return NextResponse.json({ error: "Publishing target not found.", details: error?.message }, { status: 404 });
  }
  if (target.runner_run_id !== body.runId) {
    return NextResponse.json({ error: "Runner ID mismatch." }, { status: 409 });
  }

  const terminal = target.status === "published" || target.status === "failed";
  return NextResponse.json({
    ok: true,
    terminal,
    status: target.status,
    dispatchStatus: target.dispatch_status,
    platformPostId: target.platform_post_id,
    publishedUrl: target.published_url,
    error: target.error_message
  });
}
