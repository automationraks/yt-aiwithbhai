# Temporary cloud video renderer

Production renders run as one-shot GitHub Actions Ubuntu jobs. Vercel remains the control plane and Supabase remains the durable queue/storage. The existing local polling worker is retained for development.

## GitHub Actions secrets

Add these repository Actions secrets before enabling cloud rendering:

- `SUPABASE_URL`: same project URL as `NEXT_PUBLIC_SUPABASE_URL` in Vercel.
- `SUPABASE_SERVICE_ROLE_KEY`: same Supabase service-role key used by Vercel server-side routes.
- `GEMINI_API_KEY`: key used for Gemini TTS.
- `RENDER_WORKER_SECRET`: must exactly match the Vercel Production `RENDER_WORKER_SECRET`; it authenticates render completion callbacks. Keep this separate from `N8N_WEBHOOK_SECRET`, which remains for internal queue authentication.

Optional Actions variables:
- `GEMINI_TTS_MODEL` (defaults to `gemini-2.5-flash-preview-tts`)
- `GEMINI_TTS_VOICE` (defaults to `Kore`)

Never add these values to repository files or client-side environment variables.

## Vercel environment variables

Verify Production has:
- `RENDER_WORKER_SECRET` (a separate random secret for render callbacks)
- `CRON_SECRET`
- `GITHUB_ACTIONS_DISPATCH_TOKEN` with Actions read/write access for this repository
- `GITHUB_ACTIONS_REPOSITORY=automationraks/yt-aiwithbhai`
- Existing `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`

The dispatcher reuses the existing Supabase Vault entries `ephemeral_n8n_app_url` and `ephemeral_n8n_cron_secret`. They must point to the production Vercel URL and match Production `CRON_SECRET`.

## Supabase migration

Apply `supabase/migrations/20261130000700_ephemeral_video_rendering.sql` in the Supabase SQL Editor after the earlier render queue, lease and retry migrations. It adds dispatch tracking, atomic targeted claims, lease recovery and a one-minute cron dispatcher.

Verify:
```sql
select column_name
from information_schema.columns
where table_schema='public' and table_name='video_render_jobs'
  and column_name in ('next_attempt_at','last_failed_at','dispatch_status',
    'dispatch_attempts','dispatch_lock_expires_at','runner_run_id')
order by column_name;

select jobname, schedule, active
from cron.job
where jobname='aiwithbhai-video-render-dispatch';
```

Expected: six columns and one active cron schedule.

## Daily operation

1. Approve a video in the dashboard. The existing queue API inserts one durable job.
2. The Supabase cron calls Vercel every minute.
3. Vercel atomically claims up to three due jobs (normal production is one per day) and dispatches one workflow per job.
4. The GitHub runner claims only its supplied job ID, renders, uploads and calls the existing completion endpoint.
5. The runner exits; GitHub destroys the hosted VM.

## Important free-tier notes

- The zero-runner-cost target assumes an eligible public repository using GitHub-hosted standard runners. Private repository minutes and policy changes can create charges.
- Gemini API, Supabase storage/egress and GitHub account limits are separate from runner hosting.
- Supabase Free storage is not suitable for retaining unlimited finished videos. Define retention/archive before accumulating a video library.
- Do not enable automatic deletion of published videos without an owner-approved retention policy.

## Manual verification

- Use GitHub Actions > Ephemeral cloud video renderer to inspect a run.
- Check Supabase `video_render_jobs` for status, attempts, dispatch_status, error and timestamps.
- Check `workflow_event_logs` for worker stage events.
- Check the dashboard for `ready` or `review_required`; a rendered file is not publishable until the existing transcript validation passes.
