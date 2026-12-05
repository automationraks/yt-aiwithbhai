# Phase T — Platform OAuth and publishing setup

## Vercel environment variables

### YouTube OAuth
- `YOUTUBE_OAUTH_CLIENT_ID`
- `YOUTUBE_OAUTH_CLIENT_SECRET`
- `YOUTUBE_OAUTH_REDIRECT_URI` — `https://YOUR_APP_DOMAIN/api/youtube/callback`
- `PLATFORM_TOKEN_ENCRYPTION_KEY` — base64 encoding of 32 cryptographically random bytes.

### Meta / Instagram OAuth
- `META_APP_ID`
- `META_APP_SECRET`
- `META_REDIRECT_URI` — `https://YOUR_APP_DOMAIN/api/instagram/callback`
- `META_LOGIN_CONFIG_ID`
- `META_GRAPH_VERSION`
- `META_TOKEN_ENCRYPTION_KEY` — base64 encoding of 32 cryptographically random bytes.

Generate each encryption key independently. Never reuse one key for both token stores. Do not commit secrets or expose them as NEXT_PUBLIC variables.

## OAuth provider configuration

Google Cloud Console: configure an OAuth consent screen, enable YouTube Data API v3, create a Web application OAuth client, and add the exact callback URL above as an authorized redirect URI. Add the required test users while the consent screen is in testing.

Meta Developers: configure Facebook Login for Business and Instagram Graph API permissions in the login configuration; add the exact callback URL as a valid OAuth redirect URI. The Instagram account must be a Business or Creator account linked to a Facebook Page. App review / business verification may be required for users outside app roles.

## Database
Apply migration `20261127000800_phase_t_platform_oauth.sql` after the workspace and Phase R/S migrations. It migrates the existing Instagram connection into the default workspace and creates the YouTube token table.

## Connect accounts
Sign in, choose a workspace, open Publishing Connections, and connect the YouTube and Instagram accounts for that workspace. Verify account names and token status. OAuth callbacks require the same signed-in browser session.

## AIWithBh@i Instagram approval rollout
The initial publishing rollout is Instagram-only and requires owner approval for each rendered video. In Approval Center, choose a future Instagram Reel publishing time and select **Approve & schedule Instagram Reel**. The API rejects YouTube targets during this rollout, and the existing production/render routes are unchanged. The scheduled Instagram target is dispatched by the ephemeral GitHub Actions publishing runner near its scheduled time. Keep the Meta professional-account OAuth connection and n8n publishing callback configuration active. YouTube OAuth and publishing remain available for a later rollout but are not exposed as an approval target in this phase.

## n8n credential broker
The application exposes `POST /api/internal/publishing/credentials`. Send:
```json
{"ownerId":"<app user id>","workspaceId":"<workspace uuid>","platform":"youtube"}
```
or platform `instagram`, with header `x-publishing-callback-secret: <N8N_PUBLISHING_CALLBACK_SECRET>`.

The endpoint returns a short-lived access token to the trusted workflow only. Configure n8n to call it immediately before each platform upload, use the returned token for the platform request, and never log or persist the response. The YouTube access token is refreshed using its encrypted refresh token when near expiry. Instagram Page tokens are long-lived; reconnect when the API reports expiry.

## Important limitations
- Google OAuth verification and Meta app review are external provider tasks.
- Instagram publishing requires eligible professional account permissions and supported media; platform publishing may reject videos that do not meet current media requirements.
- The existing `n8n/platform-publishing.json` workflow still needs to be updated/imported and activated to call the credential broker for each platform. Until that is done, the legacy workflow may still use static n8n environment tokens.
- A successful OAuth connection does not prove a live post. Test with a private/unlisted YouTube upload and an Instagram test Reel before enabling unattended publishing.

## Final integration updates (2026-11-30)

The publishing workflow now obtains YouTube and Instagram access tokens from the encrypted workspace connection broker. YouTube publishing uses the Google resumable upload endpoint rather than an n8n-managed Google OAuth credential. Instagram container-status polling uses the same workspace token broker as container creation and publishing. The YouTube download node references the named signed-URL builder output because the credential broker replaces the current item JSON.

After updating the repository, re-import `n8n/platform-publishing.json` into n8n Cloud, map the webhook header-auth credential, verify the environment variables below, and activate the workflow. A GitHub commit does not update an already imported n8n workflow.

### Workspace analytics and research

Daily trend research and platform analytics sync rotate through active workspaces using `last_trend_research_at` and `last_analytics_sync_at`. The Vercel Hobby cron configuration is daily; it cannot guarantee daily sync for every workspace if the workspace count exceeds the daily batch size. Weekly reports, daily content-intelligence records, Instagram research sources, and YouTube channel analytics now use the selected workspace.

### Additional migrations added

Apply these after the existing migrations in timestamp order:

- `20261130000100_final_operational_hardening.sql`
- `20261130000200_workspace_report_isolation.sql`
- `20261130000300_instagram_research_workspace_scope.sql`

Also apply any earlier pending migrations, especially the Phase U/V/W/Y, Phase V analytics, Phase T OAuth, and Phase R/S worker migrations.

### Required external activation

- Vercel: set `CRON_SECRET`, OAuth secrets, token encryption keys, `NEXT_PUBLIC_APP_URL`, `N8N_PUBLISHING_WEBHOOK_URL`, and `N8N_PUBLISHING_CALLBACK_SECRET`.
- Google Cloud: enable YouTube Data API v3 and YouTube Analytics API; register the exact callback URL and grant upload/read/analytics scopes. Existing connections must reconnect to receive the analytics scope.
- Meta: complete the Facebook Login for Business configuration, use the matching redirect URL and app permissions, and connect an eligible Instagram professional account.
- n8n Cloud: re-import and activate the updated publishing workflow, set Supabase URL/service-role key and callback secret, and configure the webhook header credential.
- Scene worker: deploy the Docker service with the documented Supabase and Gemini environment variables.
- Supabase: apply migrations and verify RLS/unique constraints before testing.

### Acceptance tests still require live provider accounts

1. Connect one YouTube channel and one eligible Instagram professional account in the same workspace.
2. Run a daily analytics sync and verify rows in `platform_analytics_daily`.
3. Run trend research and verify quota reservations and saved opportunity rows.
4. Queue one scene image and verify the cloud scene worker stores the PNG.
5. Approve one rendered video, schedule it privately on YouTube and as an Instagram Reel, and verify callback state transitions.
6. Verify one workspace cannot read another workspace's reports or channel records.

The application repository cannot complete these provider-side steps without access to the owner's Supabase, Vercel, Google, Meta and n8n accounts. Workspace invitation records are schema groundwork; role-aware shared access is not yet enforced across all owner-scoped APIs and must not be treated as production-ready collaboration.


## Final worker reliability update

Migration `20261130000400_render_retry_backoff.sql` adds bounded exponential retry scheduling for transient render failures and expired worker leases. The renderer retries up to each job's configured `max_attempts` (default 3), with delays starting at 30 seconds and capped at 6 hours. Exhausted jobs are marked failed and only then send the terminal failure callback. Apply this migration after the Phase Q reliability migration and before deploying the updated renderer.

The worker still requires a continuously running cloud container. The local-worker health endpoint is bound to loopback by default; place it behind a private service/network or configure an authenticated health proxy rather than exposing the worker control surface publicly.
