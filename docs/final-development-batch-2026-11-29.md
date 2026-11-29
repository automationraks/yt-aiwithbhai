# Final development batch — 29 November 2026

This batch is based on `development/final-project-hardening` (PR #9), so merge PR #9 before merging this branch.

## Code changes in this batch

- Add separate workspace scheduler attempt timestamps for trend research and analytics sync. This prevents a repeatedly failing workspace from monopolizing the first three slots and preserves the meaning of the existing success timestamps.
- Update both scheduled routes to rotate by attempt time, record attempts before dispatch, and advance success timestamps only after successful downstream responses.
- Import YouTube Analytics `estimatedRevenue` into daily analytics where the connected channel is eligible. The value is stored in USD and remains a channel-level estimate; it is not a payout guarantee or video-level attribution.
- Correct weekly report comparison windows to use two distinct, non-overlapping seven-day periods.

## Supabase migration

Apply `20261130000500_scheduler_attempt_rotation.sql` after the existing final operational hardening migration. It adds two nullable timestamp columns and supporting indexes, then seeds the attempt timestamps from the existing successful-run timestamps.

The migration is additive and safe to re-run. It does not change existing ownership or RLS policies.

## Required production configuration

- YouTube Analytics API enabled in Google Cloud.
- Reconnect YouTube accounts if they do not have the `yt-analytics.readonly` OAuth scope.
- Keep `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, and token-encryption secrets configured in Vercel.
- Confirm Vercel cron schedules and inspect logs after deployment.

## Deliberately not enabled

Workspace invitations and shared-member access remain disabled. The application currently authorizes data access using owner-scoped filters and RLS. Marking a grant active without migrating every protected API, storage policy, scheduled job, publishing credential lookup, and RLS policy to membership-aware authorization would risk cross-workspace data exposure. Implement this as a separate security project with full route and RLS coverage; do not treat the invitation schema as functional collaboration.

## Still requires account-side activation and acceptance testing

- Apply all unapplied migrations in chronological order, including PR #9's render retry migration and this batch's scheduler migration.
- Deploy the updated application and worker.
- Re-import and activate the n8n publishing workflow.
- Verify YouTube and Instagram OAuth, token refresh, private test publishing, callbacks, and failure recovery.
- Verify the daily analytics sync with an eligible YouTube Analytics connection and compare stored USD revenue against YouTube Studio.
- Verify that the weekly report uses the expected snapshot source and that both seven-day windows contain the correct dates.
- Run workspace-isolation, worker lease-expiry, retry-limit, and publishing idempotency tests.

Passing CI does not replace these provider-side and live-data checks.
