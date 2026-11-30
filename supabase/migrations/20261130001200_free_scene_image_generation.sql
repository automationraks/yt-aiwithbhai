-- Free, automated scene-image generation via Cloudflare Workers AI.
-- The generated-videos bucket is also used for private scene image assets.
alter table public.scene_asset_jobs
  drop constraint if exists scene_asset_jobs_provider_check;
alter table public.scene_asset_jobs
  add constraint scene_asset_jobs_provider_check
  check (provider in ('pending','gemini','external_worker','stock_fallback','cloudflare-workers-ai'));

update storage.buckets
set allowed_mime_types = array['video/mp4','video/webm','image/jpeg','image/png']
where id = 'generated-videos';
