import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { decryptToken } from "@/lib/instagram/crypto";
import { getActiveWorkspace } from "@/lib/workspaces/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type YouTubeVideo = { id: string; title: string; publishedAt: string; thumbnail: string | null; views: number; likes: number; comments: number; url: string };
type InstagramMedia = { id: string; caption: string; media_type: string; permalink: string; timestamp: string; like_count?: number; comments_count?: number; view_count?: number };

async function getYouTube(db: Awaited<ReturnType<typeof createSupabaseServerClient>>, ownerId: string, workspaceId: string) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return { connected: false, error: "YOUTUBE_API_KEY is not configured." };
  const base = "https://www.googleapis.com/youtube/v3/";
  const channelUrl = new URL(base + "channels");
  const {data:connection,error:connectionError}=await db!.from("youtube_connections").select("channel_id").eq("owner_id",ownerId).eq("workspace_id",workspaceId).maybeSingle();
  if(connectionError)throw new Error("Could not load the selected workspace YouTube connection: "+connectionError.message);
  const channelHandle = (process.env.YOUTUBE_CHANNEL_HANDLE || "AiWithBhai-ytb").replace(/^@/, "").trim();
  channelUrl.search = new URLSearchParams({ part: "snippet,statistics,contentDetails", ...(connection?.channel_id?{id:connection.channel_id}:{forHandle:channelHandle}), key }).toString();
  const channelResponse = await fetch(channelUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  const channelData = await channelResponse.json();
  if (!channelResponse.ok) throw new Error(channelData.error?.message || "YouTube channel lookup failed.");
  const channel = channelData.items?.[0];
  if (!channel) return { connected: false, error: "YouTube channel @AiWithBhai-ytb was not found. Check the configured handle." };
  const uploads = channel.contentDetails?.relatedPlaylists?.uploads;
  let recentVideos: YouTubeVideo[] = [];
  if (uploads) {
    const playlistUrl = new URL(base + "playlistItems");
    playlistUrl.search = new URLSearchParams({ part: "snippet,contentDetails", playlistId: uploads, maxResults: "10", key }).toString();
    let playlistResponse = await fetch(playlistUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    let playlistData = await playlistResponse.json();
    let playlistItems: Array<{ contentDetails?: { videoId?: string } }> | null = playlistResponse.ok
      ? (playlistData.items ?? [])
      : null;

    // Retry once using the immutable channel ID if YouTube rejects the first
    // uploads-playlist reference.
    if (!playlistResponse.ok && playlistData?.error?.errors?.some((item: { reason?: string }) => item.reason === "playlistNotFound")) {
      const refreshUrl = new URL(base + "channels");
      refreshUrl.search = new URLSearchParams({ part: "contentDetails", id: channel.id, key }).toString();
      const refreshResponse = await fetch(refreshUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const refreshData = await refreshResponse.json();
      const refreshedUploads = refreshData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
      if (refreshResponse.ok && refreshedUploads) {
        playlistUrl.search = new URLSearchParams({ part: "snippet,contentDetails", playlistId: refreshedUploads, maxResults: "10", key }).toString();
        playlistResponse = await fetch(playlistUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
        playlistData = await playlistResponse.json();
        if (playlistResponse.ok) playlistItems = playlistData.items ?? [];
      }
    }

    // Last-resort public feed fallback: the channel RSS feed exposes recent
    // public uploads without requiring the uploads playlist endpoint.
    if (!playlistItems && playlistData?.error?.errors?.some((item: { reason?: string }) => item.reason === "playlistNotFound")) {
      const feedUrl = new URL("https://www.youtube.com/feeds/videos.xml");
      feedUrl.searchParams.set("channel_id", channel.id);
      const feedResponse = await fetch(feedUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (feedResponse.ok) {
        const feedXml = await feedResponse.text();
        const feedIds = [...feedXml.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>/g)]
          .map((match) => match[1])
          .filter(Boolean)
          .slice(0, 10);
        playlistItems = feedIds.map((videoId) => ({ contentDetails: { videoId } }));
      }
    }
    if (!playlistItems) {
      const reason = playlistData?.error?.errors?.[0]?.reason;
      const message = playlistData?.error?.message || "Could not load YouTube uploads.";
      if (reason === "playlistNotFound") {
        throw new Error(`YouTube rejected the uploads playlist for channel ${channel.id}, and the public channel feed fallback could not be used. Verify the channel's public uploads and API project restrictions. API detail: ${message}`);
      }
      throw new Error(message);
    }
    const ids = playlistItems.map((item) => item.contentDetails?.videoId).filter((id: string | undefined): id is string => Boolean(id));
    if (ids.length) {
      const videosUrl = new URL(base + "videos");
      videosUrl.search = new URLSearchParams({ part: "snippet,statistics", id: ids.join(","), key }).toString();
      const videosResponse = await fetch(videosUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const videosData = await videosResponse.json();
      if (!videosResponse.ok) throw new Error(videosData.error?.message || "Could not load YouTube video statistics.");
      recentVideos = (videosData.items ?? []).map((v: { id: string; snippet?: { title?: string; publishedAt?: string; thumbnails?: { medium?: { url?: string } } }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }) => ({
        id: v.id, title: v.snippet?.title ?? "Untitled video", publishedAt: v.snippet?.publishedAt ?? "",
        thumbnail: v.snippet?.thumbnails?.medium?.url ?? null, views: Number(v.statistics?.viewCount ?? 0),
        likes: Number(v.statistics?.likeCount ?? 0), comments: Number(v.statistics?.commentCount ?? 0),
        url: "https://www.youtube.com/watch?v=" + v.id
      }));
    }
  }
  const s = channel.statistics ?? {};
  return { connected: true, channel: { id: channel.id, title: channel.snippet?.title ?? "YouTube channel", url: "https://www.youtube.com/channel/" + channel.id, subscribers: Number(s.subscriberCount ?? 0), totalViews: Number(s.viewCount ?? 0), videos: Number(s.videoCount ?? 0), hiddenSubscribers: s.hiddenSubscriberCount === true }, recentVideos };
}

async function getInstagram(db: Awaited<ReturnType<typeof createSupabaseServerClient>>, ownerId: string, workspaceId: string) {
  if (!db) return { connected: false, error: "Supabase is not configured." };
  const { data, error } = await db.from("instagram_connections").select("instagram_username,instagram_user_id,encrypted_page_access_token,token_expires_at").eq("owner_id", ownerId).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error("Could not read Instagram connection: " + error.message);
  if (!data?.instagram_user_id || !data.encrypted_page_access_token) return { connected: false, error: "Connect Instagram in Instagram Discovery to load account analytics." };
  if (data.token_expires_at && new Date(data.token_expires_at).getTime() < Date.now()) return { connected: false, error: "Instagram access token has expired. Reconnect the account." };
  const token = decryptToken(data.encrypted_page_access_token);
  const version = process.env.META_GRAPH_VERSION || "v25.0";
  const url = new URL("https://graph.facebook.com/" + version + "/" + data.instagram_user_id);
  url.searchParams.set("fields", "username,followers_count,follows_count,media_count,media.limit(10){id,caption,media_type,permalink,timestamp,like_count,comments_count}");
  url.searchParams.set("access_token", token);
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Instagram Graph API analytics request failed.");
  const media = (result.media?.data ?? []) as InstagramMedia[];
  return { connected: true, account: { username: result.username ?? data.instagram_username, followers: Number(result.followers_count ?? 0), following: Number(result.follows_count ?? 0), mediaCount: Number(result.media_count ?? 0), profileUrl: "https://www.instagram.com/" + (result.username ?? data.instagram_username) + "/" }, recentMedia: media.map(item => ({ id: item.id, caption: item.caption ?? "", type: item.media_type, url: item.permalink, publishedAt: item.timestamp, likes: Number(item.like_count ?? 0), comments: Number(item.comments_count ?? 0), views: Number(item.view_count ?? 0) })) };
}

export async function GET() {
  const db = await createSupabaseServerClient();
  if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const workspace = await getActiveWorkspace(db, user.id);
  const results = await Promise.allSettled([workspace ? getYouTube(db, user.id, workspace.id) : Promise.resolve({ connected: false, error: "Select an active workspace to load YouTube analytics." }), workspace ? getInstagram(db, user.id, workspace.id) : Promise.resolve({ connected: false, error: "Select an active workspace to load Instagram analytics." })]);
  const youtube = results[0].status === "fulfilled" ? results[0].value : { connected: false, error: results[0].reason instanceof Error ? results[0].reason.message : "YouTube analytics unavailable." };
  const instagram = results[1].status === "fulfilled" ? results[1].value : { connected: false, error: results[1].reason instanceof Error ? results[1].reason.message : "Instagram analytics unavailable." };
  const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const snapshots: Array<Record<string, unknown>> = [];
  if (workspace && youtube.connected && "channel" in youtube && youtube.channel) {
    const videos = youtube.recentVideos ?? [];
    const recentViews = videos.reduce((sum, video) => sum + Number(video.views ?? 0), 0);
    const recentLikes = videos.reduce((sum, video) => sum + Number(video.likes ?? 0), 0);
    const recentComments = videos.reduce((sum, video) => sum + Number(video.comments ?? 0), 0);
    snapshots.push({ owner_id: user.id, workspace_id: workspace?.id, platform: "youtube", snapshot_date: localDate, subscribers: youtube.channel.subscribers, total_views: youtube.channel.totalViews, video_count: youtube.channel.videos, media_count: youtube.channel.videos, recent_views: recentViews, recent_likes: recentLikes, recent_comments: recentComments, engagement_rate: recentViews ? ((recentLikes + recentComments) / recentViews) * 100 : 0, source: "live_api", metadata: { channel_id: youtube.channel.id } });
  }
  if (workspace && instagram.connected && "account" in instagram && instagram.account) {
    const media = instagram.recentMedia ?? [];
    const recentViews = media.reduce((sum, item) => sum + Number(item.views ?? 0), 0);
    const recentLikes = media.reduce((sum, item) => sum + Number(item.likes ?? 0), 0);
    const recentComments = media.reduce((sum, item) => sum + Number(item.comments ?? 0), 0);
    snapshots.push({ owner_id: user.id, workspace_id: workspace?.id, platform: "instagram", snapshot_date: localDate, followers: instagram.account.followers, media_count: instagram.account.mediaCount, recent_views: recentViews, recent_likes: recentLikes, recent_comments: recentComments, engagement_rate: recentViews ? ((recentLikes + recentComments) / recentViews) * 100 : 0, source: "live_api", metadata: { username: instagram.account.username } });
  }
  let snapshotWarning: string | null = null;
  if (snapshots.length) {
    const { error: snapshotError } = await db.from("channel_metric_snapshots").upsert(snapshots, { onConflict: "owner_id,workspace_id,platform,snapshot_date" });
    if (snapshotError) snapshotWarning = "Live metrics loaded, but historical snapshots could not be saved. Apply the channel growth intelligence migration.";
  }
  return NextResponse.json({ youtube, instagram, fetchedAt: new Date().toISOString(), snapshotDate: localDate, snapshotWarning }, { headers: { "Cache-Control": "no-store" } });
}
