import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type RenderJob = { id: string; owner_id: string; idea_id: string; dispatch_attempts: number };

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const token = process.env.GITHUB_ACTIONS_DISPATCH_TOKEN;
  const repository = process.env.GITHUB_ACTIONS_REPOSITORY || "automationraks/yt-aiwithbhai";
  if (!token) return NextResponse.json({ error: "GitHub Actions dispatch is not configured." }, { status: 503 });
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    return NextResponse.json({ error: "Invalid GITHUB_ACTIONS_REPOSITORY." }, { status: 500 });
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db.rpc("claim_due_video_render_jobs", { p_limit: 3 });
  if (error) return NextResponse.json({ error: "Could not claim render jobs.", details: error.message }, { status: 500 });

  const jobs = (data ?? []) as RenderJob[];
  const results: Array<{ jobId: string; dispatched: boolean; error?: string }> = [];

  for (const job of jobs) {
    try {
      const response = await fetch(
        `https://api.github.com/repos/${repository}/actions/workflows/ephemeral-video-render.yml/dispatches`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ ref: "main", inputs: { job_id: job.id } }),
          signal: AbortSignal.timeout(20000)
        }
      );
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 800);
        throw new Error(`GitHub dispatch returned ${response.status}: ${detail}`);
      }
      const { error: updateError } = await db.from("video_render_jobs").update({
        dispatch_status: "sent",
        dispatch_lock_expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        updated_at: new Date().toISOString()
      }).eq("id", job.id).eq("dispatch_status", "dispatching");
      if (updateError) throw updateError;
      results.push({ jobId: job.id, dispatched: true });
    } catch (e) {
      const message = e instanceof Error ? e.message : "GitHub dispatch failed.";
      const exhausted = Number(job.dispatch_attempts) >= 5;
      await db.from("video_render_jobs").update({
        dispatch_status: exhausted ? "failed" : "queued",
        dispatch_status: exhausted ? "failed" : "pending",
        dispatch_lock_expires_at: null,
        error: message.slice(0, 1200),
        updated_at: new Date().toISOString()
      }).eq("id", job.id).eq("dispatch_status", "dispatching");
      if (exhausted) {
        await db.from("content_ideas").update({ video_production_status: "failed", video_verification: { stage: "runner_dispatch_failed", jobId: job.id, detail: message.slice(0, 800) } }).eq("id", job.idea_id).eq("owner_id", job.owner_id);
      }
      await db.from("workflow_event_logs").insert({
        owner_id: job.owner_id,
        idea_id: job.idea_id,
        workflow: "video_production",
        event_key: "render_runner_dispatch_failed",
        stage: "runner_dispatch",
        status: exhausted ? "failed" : "retry_scheduled",
        message: "Could not start the temporary cloud rendering runner.",
        metadata: { jobId: job.id, error: message.slice(0, 800), dispatchAttempts: job.dispatch_attempts }
      });
      results.push({ jobId: job.id, dispatched: false, error: message });
    }
  }

  return NextResponse.json({ ok: true, claimed: jobs.length, dispatched: results.filter(x => x.dispatched).length, results });
}
