# AIWithBh@i Video Renderer Worker

Cloud container for the existing approved-video production queue. It polls Supabase, synthesizes the approved narration with Gemini, renders the approved scenes, verifies the final transcript, uploads the result, and calls the existing production callback.

## Deploy

Create a Docker web service with:

- Repository: `automationraks/yt-aiwithbhai`
- Root directory / build context: `local-worker`
- Dockerfile: `Dockerfile`
- Health check path: `/health`
- Port: `8787`
- Persistent disk: optional; temporary render files are safe to recreate, but a disk can reduce repeated model downloads/cache work.

Required environment variables:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`
- `N8N_WEBHOOK_SECRET` (must match the production callback secret used by the existing video-production workflow)

Optional environment variables:

- `GEMINI_TTS_MODEL` (default `gemini-2.5-flash-preview-tts`)
- `GEMINI_TTS_VOICE` (default `Kore`)
- `GEMINI_TTS_LANGUAGE` (default `en-IN`)
- `WHISPER_MODEL` (default `small.en`)
- `POLL_INTERVAL_MS` (default `5000`)
- `OUTPUT_DIR`, `TEMP_DIR`, `STOCK_ASSETS_DIR`
- `WORKER_ID`

Do not expose the Supabase service-role key or Gemini key in client-side environment variables. Keep the service private if the hosting provider supports private services; the only HTTP route exposed by this worker is the read-only health endpoint.

## Validate

1. Confirm `GET /health` returns `ok: true`.
2. Confirm worker logs show successful Supabase polling without missing environment errors.
3. Queue one already-approved test video from the existing dashboard.
4. Confirm the render job moves through processing to completed and the final object appears in the private `generated-videos` bucket.
5. Confirm the production callback marks the idea ready only after transcript verification.
6. Force a test failure in a non-production job and verify bounded retry/backoff, then terminal failure after `max_attempts`.

## Important

- Apply `20261130000400_render_retry_backoff.sql` before deploying this worker.
- The container requires CPU and memory for FFmpeg and Faster-Whisper. Set the hosting plan accordingly; a free sleeping service is not suitable for continuous queue processing.
- Gemini TTS, Whisper model downloads and FFmpeg rendering have real resource and provider quota costs.
- This renderer is separate from `scene-worker`, which generates optional scene images.
