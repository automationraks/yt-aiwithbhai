# Final validation checklist — AIWithBh@i Studio

This is a completion and verification checklist for the existing application. It does not add product scope.

## Pull requests

1. Review and merge [PR #9](https://github.com/automationraks/yt-aiwithbhai/pull/9) into `main`.
2. Review and merge [PR #10](https://github.com/automationraks/yt-aiwithbhai/pull/10) after PR #9. PR #10 is based on PR #9's branch so the order matters.
3. Confirm the main-branch GitHub Actions run passes TypeScript, ESLint and production build. PR #10 additionally validates the n8n graph, renderer source syntax and renderer Docker image build.

## Supabase migrations

First inspect the remote migration history and compare it with the repository. Do not re-run migrations that are already recorded as applied. Apply all earlier unapplied migrations in timestamp order. The final operational migrations must be applied in this order:

1. `20261130000100_final_operational_hardening.sql`
2. `20261130000200_workspace_report_isolation.sql`
3. `20261130000300_instagram_research_workspace_scope.sql`
4. `20261130000400_render_retry_backoff.sql`
5. `20261130000500_scheduler_attempt_rotation.sql`

After applying, verify the following:
- `video_render_jobs.next_attempt_at` and `last_failed_at` exist.
- `channel_workspaces.last_trend_attempt_at` and `last_analytics_attempt_at` exist.
- `platform_analytics_daily.total_interactions` exists.
- RPC `claim_video_render_job(text)` is executable by `service_role` only.
- Workspace report and Instagram research rows retain the expected workspace IDs and foreign keys.

Do not treat a migration as applied solely because the SQL editor returned success; check the resulting columns, constraints and function privileges.

## Vercel application

Deploy the merged `main` branch after the PRs pass. The repository's previous Vercel checks returned the account build-rate-limit failure, not an application build result. If that limit is still active, wait for quota reset or resolve the plan/build limit before treating deployment as complete.

Confirm the production environment includes the existing app's required Supabase, Gemini, YouTube, OAuth, token-encryption, cron and n8n callback variables. In particular, check `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `N8N_PUBLISHING_WEBHOOK_URL`, `N8N_PUBLISHING_CALLBACK_SECRET`, `PLATFORM_TOKEN_ENCRYPTION_KEY`, `META_TOKEN_ENCRYPTION_KEY`, `YOUTUBE_OAUTH_CLIENT_ID`, and `YOUTUBE_OAUTH_CLIENT_SECRET`.

## Renderer worker deployment

Build the existing renderer from the `local-worker` directory using its Dockerfile. Configure a continuously running service, health check `/health`, and these required server-side secrets:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`
- `N8N_WEBHOOK_SECRET`

Set optional TTS voice/model and worker polling settings only if needed. Verify the worker health endpoint and logs, then queue one already-approved test video. Confirm the job is claimed, narration and segments render, final MP4 uploads to the private `generated-videos` bucket, and the existing callback marks it ready only after transcript verification.

The separate `scene-worker` remains optional for generated scene images. Deploy it only if the existing scene-image queue is being used; it is not a substitute for the video renderer.

## n8n publishing activation

Import the updated `n8n/platform-publishing.json` into n8n Cloud. Re-select the webhook header-auth credential, configure the documented Supabase and app URL environment variables, and activate the workflow only after validating the credentials.

Set `YOUTUBE_DEFAULT_PRIVACY_STATUS=private` for the first acceptance test. Verify:
- approved video schedule reaches n8n at the scheduled time;
- the signed video URL is created from the private storage object;
- missing/expired YouTube or Instagram credentials produce a failed target callback;
- YouTube resumable upload completes and the callback stores the video ID;
- Instagram Reel container reaches `FINISHED`, publishes, and callback stores the Reel ID;
- retries or callback failures do not silently leave a target marked as published.

Only switch the YouTube privacy setting to `public` after the private test passes and the owner explicitly approves public publishing. Instagram tests should use an account and media eligible under the connected Meta app permissions.

## Existing analytics and research verification

- Run one trend-research cycle and confirm workspace rotation advances even when a workspace fails.
- Run one analytics sync. A successful date window with zero new rows must still be reported as successful.
- Confirm Instagram aggregate interactions are stored in `total_interactions`, not mislabeled as likes.
- Confirm eligible YouTube Analytics revenue appears in USD and is not represented as video-level revenue.
- Confirm the weekly report compares two separate seven-day periods.

## Security and scope boundary

Workspace collaboration/invitations remain intentionally disabled; this project still uses owner-scoped authorization. Do not enable invitation acceptance or shared membership until all API routes, storage policies, cron jobs, n8n credential lookup and RLS policies have been migrated and tested together.

Do not enable unattended public publishing until the private/test publishing acceptance test passes.
