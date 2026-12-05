"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Clock3, Instagram, RefreshCw, ShieldAlert, Youtube, XCircle } from "lucide-react";

type Platform = {
  status: "connected" | "expiring_soon" | "expired" | "not_connected" | "reauthorization_required";
  connected: boolean;
  accountName: string | null;
  handle: string | null;
  accountId: string | null;
  pageName?: string | null;
  lastVerifiedAt: string | null;
  tokenExpiresAt: string | null;
  refreshTokenPresent?: boolean;
  scopes: string[];
};
type Payload = {
  activeWorkspace: { id: string; name?: string } | null;
  platforms: { youtube: Platform; instagram: Platform };
  readiness: { n8nWebhook: boolean; callbackSecret: boolean; canDispatch: boolean };
};

function dateLabel(value: string | null) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toLocaleString();
}
function Status({ status }: { status: Platform["status"] }) {
  if (status === "connected") return <span className="inline-flex items-center gap-1.5 text-emerald-300"><CheckCircle2 size={15}/>Connected</span>;
  if (status === "expiring_soon") return <span className="inline-flex items-center gap-1.5 text-amber-300"><Clock3 size={15}/>Expires within 7 days</span>;
  if (status === "reauthorization_required") return <span className="inline-flex items-center gap-1.5 text-amber-300"><ShieldAlert size={15}/>Reconnect required · no refresh token</span>;
  if (status === "expired") return <span className="inline-flex items-center gap-1.5 text-red-300"><ShieldAlert size={15}/>Token expired · reconnect</span>;
  return <span className="inline-flex items-center gap-1.5 text-slate-400"><XCircle size={15}/>Not connected</span>;
}
export default function PublishingConnectionsPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"youtube" | "instagram" | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/publishing-connections", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load connection status.");
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load connection status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const query = new URLSearchParams(window.location.search);
    if (query.get("youtube_connected") === "1") setNotice("YouTube channel connected successfully.");
    if (query.get("connected") === "1") setNotice("Instagram professional account connected successfully.");
    const callbackError = query.get("youtube_error") || query.get("error");
    if (callbackError) setError(callbackError);
    if (query.has("youtube_connected") || query.has("youtube_error") || query.has("connected") || query.has("error")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [load]);

  async function disconnect(platform: "youtube" | "instagram") {
    if (!window.confirm("Disconnect " + (platform === "youtube" ? "YouTube" : "Instagram") + " from this workspace?")) return;
    setBusy(platform);
    setError("");
    try {
      const response = await fetch("/api/" + platform + "/status", { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Disconnect failed.");
      setNotice((platform === "youtube" ? "YouTube" : "Instagram") + " disconnected.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed.");
    } finally {
      setBusy(null);
    }
  }

  const cards = data ? [
    { key: "youtube" as const, title: "YouTube", platform: data.platforms.youtube, icon: Youtube, connect: "/api/youtube/connect", color: "text-red-300", button: "Connect YouTube" },
    { key: "instagram" as const, title: "Instagram", platform: data.platforms.instagram, icon: Instagram, connect: "/api/instagram/connect", color: "text-fuchsia-300", button: "Connect Instagram" },
  ] : [];

  return <main className="min-h-screen bg-[#090d14] p-4 text-slate-100 md:p-8">
    <div className="mx-auto max-w-5xl">
      <Link href="/" className="mb-5 inline-flex items-center gap-2 text-xs text-slate-400"><ArrowLeft size={14}/>Dashboard</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Publishing Connections</h1><p className="mt-2 text-sm text-slate-400">Live OAuth connection status for the active workspace.</p></div>
        <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs disabled:opacity-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""}/>Refresh status</button>
      </div>
      {error && <div className="mt-5 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="mt-5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</div>}
      {loading && !data ? <p className="mt-6 text-sm text-slate-400">Checking platform connections…</p> : data && <>
        {!data.activeWorkspace && <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">No active workspace found. Create or activate a workspace before connecting publishing accounts.</div>}
        <section className="mt-6 grid gap-4 md:grid-cols-2">
          {cards.map(card => {
            const Icon = card.icon;
            const p = card.platform;
            return <article key={card.key} className="rounded-xl border border-slate-800 bg-[#111925] p-5">
              <div className="flex items-center justify-between"><div className="flex items-center gap-3"><Icon size={23} className={card.color}/><h2 className="font-semibold">{card.title}</h2></div><Status status={p.status}/></div>
              <div className="mt-5 rounded-lg bg-slate-900/80 p-4">
                <p className="text-xs text-slate-500">Connected account</p>
                <p className="mt-1 text-base font-medium">{p.accountName || "No account connected"}</p>
                {p.handle && <p className="mt-1 text-sm text-slate-400">{p.handle}</p>}
                {card.key === "instagram" && p.pageName && <p className="mt-2 text-xs text-slate-500">Facebook Page: {p.pageName}</p>}
                {p.accountId && <p className="mt-2 break-all text-[11px] text-slate-600">Account ID: {p.accountId}</p>}
              </div>
              <div className="mt-4 space-y-2 text-xs text-slate-400">
                <div className="flex justify-between gap-3"><span>Last authorized / verified</span><span className="text-right">{dateLabel(p.lastVerifiedAt)}</span></div>
                <div className="flex justify-between gap-3"><span>{card.key === "youtube" ? "Access token expiry (auto-renews)" : "Token expiry"}</span><span className="text-right">{dateLabel(p.tokenExpiresAt)}</span></div>
                <div className="flex justify-between gap-3"><span>Granted permissions</span><span>{p.scopes.length || 0}</span></div>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <a href={card.connect} className="rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950">{p.connected ? "Reconnect account" : card.button}</a>
                {p.connected && <button onClick={() => void disconnect(card.key)} disabled={busy === card.key} className="rounded-lg border border-slate-700 px-4 py-2.5 text-xs disabled:opacity-50">{busy === card.key ? "Disconnecting…" : "Disconnect"}</button>}
              </div>
              {card.key === "youtube" && p.status === "connected" && <p className="mt-3 text-xs text-emerald-300">A refresh token is stored. The one-hour access token is renewed automatically when required; its expiry does not mean you need to reconnect.</p>}
              {p.status === "reauthorization_required" && <p className="mt-3 text-xs text-amber-300">No refresh token is stored. Reconnect YouTube and grant offline access before relying on automated publishing.</p>}
              {p.status === "expired" && <p className="mt-3 text-xs text-red-300">The stored authorization has expired. Reconnect before attempting to publish.</p>}
              {p.status === "expiring_soon" && <p className="mt-3 text-xs text-amber-300">Authorization expires soon. Reconnect now to avoid an interrupted publishing workflow.</p>}
            </article>;
          })}
        </section>
        <section className="mt-5 rounded-xl border border-slate-800 bg-[#111925] p-5">
          <h2 className="font-semibold">Publishing service readiness</h2>
          <p className="mt-1 text-xs text-slate-400">These are backend prerequisites, separate from platform OAuth authorization.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {[["YouTube OAuth",data.platforms.youtube.connected],["Instagram OAuth",data.platforms.instagram.connected],["n8n dispatch",data.readiness.canDispatch]].map(([label,ok])=><div key={String(label)} className="rounded-lg bg-slate-900 p-3 text-xs"><p className="text-slate-400">{label}</p><p className={ok ? "mt-2 text-emerald-300" : "mt-2 text-amber-300"}>{ok ? "Ready" : "Not ready"}</p></div>)}
          </div>
        </section>
      </>}
      <p className="mt-5 text-xs leading-5 text-slate-500">A connected status means OAuth credentials were saved and their recorded expiry has not passed. It does not guarantee that Meta or Google will accept a publish request; the first live publishing test and provider permissions must still be verified.</p>
    </div>
  </main>;
}
