import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getActiveWorkspace } from "@/lib/workspaces/context";

export const dynamic = "force-dynamic";

function tokenState(expiresAt?: string | null) {
  if (!expiresAt) return "connected";
  const expiry = new Date(expiresAt).getTime();
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return "expired";
  if (expiry - Date.now() <= 7 * 24 * 60 * 60 * 1000) return "expiring_soon";
  return "connected";
}

export async function GET() {
  const db = await createSupabaseServerClient();
  if (!db) return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });

  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const ws = await getActiveWorkspace(db, user.id);
  if (!ws) {
    return NextResponse.json({
      activeWorkspace: null,
      connections: [],
      readiness: {
        n8nWebhook: Boolean(process.env.N8N_PUBLISHING_WEBHOOK_URL),
        callbackSecret: Boolean(process.env.N8N_PUBLISHING_CALLBACK_SECRET),
        youtubeOAuth: false,
        instagramOAuth: false,
        canDispatch: Boolean(process.env.N8N_PUBLISHING_WEBHOOK_URL && process.env.N8N_PUBLISHING_CALLBACK_SECRET),
      },
    });
  }

  const [accountsResult, youtubeResult, instagramResult] = await Promise.all([
    db.from("channel_accounts")
      .select("id,platform,account_name,handle,connection_status,last_verified_at,profile_url")
      .eq("owner_id", user.id).eq("workspace_id", ws.id).order("platform"),
    db.from("youtube_connections")
      .select("channel_id,channel_title,channel_handle,connection_status,last_verified_at,token_expires_at,encrypted_refresh_token,scopes")
      .eq("owner_id", user.id).eq("workspace_id", ws.id).maybeSingle(),
    db.from("instagram_connections")
      .select("instagram_user_id,instagram_username,facebook_page_id,facebook_page_name,connected_at,token_expires_at,scopes")
      .eq("owner_id", user.id).eq("workspace_id", ws.id).maybeSingle(),
  ]);

  if (accountsResult.error || youtubeResult.error || instagramResult.error) {
    const message = accountsResult.error?.message || youtubeResult.error?.message || instagramResult.error?.message;
    return NextResponse.json({ error: "Could not load publishing connections.", details: message }, { status: 500 });
  }

  const youtube = youtubeResult.data;
  const instagram = instagramResult.data;
  const youtubeTokenState = youtube?.connection_status !== "connected" ? "not_connected" : youtube.encrypted_refresh_token ? "connected" : "reauthorization_required";
  const instagramTokenState = instagram?.instagram_user_id ? tokenState(instagram.token_expires_at) : "not_connected";
  const youtubeConnected = youtubeTokenState === "connected";
  const instagramConnected = instagramTokenState === "connected" || instagramTokenState === "expiring_soon";
  const n8nWebhook = Boolean(process.env.N8N_PUBLISHING_WEBHOOK_URL);
  const callbackSecret = Boolean(process.env.N8N_PUBLISHING_CALLBACK_SECRET);

  return NextResponse.json({
    activeWorkspace: { id: ws.id, name: ws.name },
    connections: accountsResult.data ?? [],
    platforms: {
      youtube: {
        status: youtubeTokenState,
        connected: youtubeConnected,
        accountName: youtube?.channel_title ?? null,
        handle: youtube?.channel_handle ?? null,
        accountId: youtube?.channel_id ?? null,
        lastVerifiedAt: youtube?.last_verified_at ?? null,
        tokenExpiresAt: youtube?.token_expires_at ?? null,
        refreshTokenPresent: Boolean(youtube?.encrypted_refresh_token),
        scopes: youtube?.scopes ?? [],
      },
      instagram: {
        status: instagramTokenState,
        connected: instagramConnected,
        accountName: instagram?.instagram_username ?? null,
        handle: instagram?.instagram_username ? "@" + instagram.instagram_username : null,
        accountId: instagram?.instagram_user_id ?? null,
        pageName: instagram?.facebook_page_name ?? null,
        lastVerifiedAt: instagram?.connected_at ?? null,
        tokenExpiresAt: instagram?.token_expires_at ?? null,
        scopes: instagram?.scopes ?? [],
      },
    },
    readiness: {
      n8nWebhook,
      callbackSecret,
      youtubeOAuth: youtubeConnected,
      instagramOAuth: instagramConnected,
      canDispatch: n8nWebhook && callbackSecret,
      note: "A saved OAuth connection confirms authorization was completed. Token expiry and publishing-provider configuration are shown separately.",
    },
  });
}
