# Ephemeral n8n publishing on GitHub Actions

## Design

The publishing workflow runs in a disposable Docker container on a standard GitHub-hosted Ubuntu runner. The container is bound to 127.0.0.1 only; it is not a public n8n server.

Supabase pg_cron calls two Vercel endpoints every minute. One runs the existing daily research API at each owner's configured Asia/Kolkata time, directly without n8n. The other claims platform targets due within two minutes and dispatches one GitHub Actions run per platform. The runner retrieves the target payload from a secret-protected Vercel endpoint, imports and publishes the n8n workflow into temporary SQLite, runs the local webhook, waits for the publishing callbacks, reports completion and deletes the container and database volume.

The existing scheduled-time Wait node is retained. The runner starts approximately two minutes before the target time and remains alive while n8n waits or polls Instagram. It is shut down only after execution completes.

Daily content research is executed directly by the existing Vercel route. Approved video production continues to use the existing Supabase render queue and rendering worker. Neither needs n8n hosting.

## Vercel environment

Set:
- CRON_SECRET (existing protected cron secret)
- GITHUB_ACTIONS_DISPATCH_TOKEN (fine-grained GitHub token with Actions: Read and write for this repository)
- GITHUB_ACTIONS_REPOSITORY=automationraks/yt-aiwithbhai
- N8N_RUNNER_SECRET (new random secret)
- N8N_PUBLISHING_CALLBACK_SECRET (shared callback secret)
- NEXT_PUBLIC_APP_URL (deployed Vercel base URL)

Never expose the dispatch token or Supabase service-role key through a NEXT_PUBLIC variable.

## GitHub repository secrets

Under Settings → Secrets and variables → Actions, add:
- NEXT_PUBLIC_APP_URL
- N8N_RUNNER_SECRET (same value as Vercel)
- N8N_PUBLISHING_CALLBACK_SECRET (same value as Vercel)
- META_GRAPH_API_VERSION (optional, defaults to v25.0)
- YOUTUBE_DEFAULT_PRIVACY_STATUS (optional, defaults to public; use private for acceptance testing)

The private MP4 URL is issued by the protected Vercel signed-video endpoint. The GitHub runner does not receive the Supabase service-role key. Platform OAuth access tokens continue to be retrieved through the existing encrypted credential broker.

## Supabase setup

Before applying migration 20261130000600_ephemeral_n8n_publishing.sql, create two Vault secrets in Supabase SQL Editor. Replace placeholders with the deployed app URL and the exact CRON_SECRET configured in Vercel:

    select vault.create_secret('https://YOUR-VERCEL-DOMAIN.vercel.app', 'ephemeral_n8n_app_url');
    select vault.create_secret('YOUR_VERCEL_CRON_SECRET', 'ephemeral_n8n_cron_secret');

Then apply the migration. It adds workspace backfill, dispatch leases, bounded attempts and atomic claim functions, and schedules two one-minute pg_cron jobs: daily research and just-in-time publishing. Both cron functions do nothing until both Vault secrets exist. Do not commit secrets.

## Operational notes

- The two-minute lead is a dispatch target, not a guaranteed startup SLA; GitHub runner queue time can vary.
- One runner handles one platform target.
- Database claims prevent duplicate runner execution for a target.
- Dispatch attempts are bounded to three; stale leases are recovered by the next cron tick.
- GitHub Actions timeout is 45 minutes.
- The n8n SQLite database and container are deleted after each run.
- Public-repository standard hosted Ubuntu runners have no Actions compute charge under GitHub's current policy. Vercel, Supabase and external AI/platform services may still have usage costs.
- This is not a persistent n8n editor or public webhook endpoint.

## Acceptance checklist

1. Add Vault secrets and apply the migration.
2. Add Vercel environment variables and GitHub repository secrets.
3. Merge the workflow file to main; workflow_dispatch requires it on the default branch.
4. Test YouTube-only publishing with privacy set to private.
5. Confirm pending → dispatching → sent → running → completed and verify the publication callback.
6. Repeat for Instagram and test retry/cancellation.
7. Confirm the GitHub job ends and the temporary Docker container and SQLite volume are removed.

Live publishing still requires valid YouTube and Meta OAuth connections and account-level acceptance tests.
