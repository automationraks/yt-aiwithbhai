"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, RefreshCw } from "lucide-react";

type EventRow = { id:string; workflow:string; stage:string; status:string; message:string; created_at:string };
type Stats = { queued:number; processing:number; completed:number; failed:number };
const initial:Stats={queued:0,processing:0,completed:0,failed:0};

export default function VideoIdeaStatsPage(){
 const [stats,setStats]=useState<Stats>(initial);
 const [events,setEvents]=useState<EventRow[]>([]);
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(true);
 const load=useCallback(async()=>{
  setLoading(true);setError("");
  try{
   const response=await fetch("/api/workflow-stats",{cache:"no-store"});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error||"Could not load current production status.");
   setStats(data.stats??initial);setEvents(data.events??[]);
  }catch(e){setError(e instanceof Error?e.message:"Could not load current production status.");}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();},[load]);
 const cards:[string,number][]=[
  ["Queued",stats.queued],["Processing",stats.processing],
  ["Completed / review",stats.completed],["Failed",stats.failed]
 ];
 return <main className="min-h-screen bg-[#090d14] p-4 text-slate-100 md:p-8">
  <div className="mx-auto max-w-7xl">
   <Link href="/" className="mb-5 inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#111925] px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white"><ArrowLeft size={15}/>Dashboard</Link>
   <div className="mb-7 flex flex-wrap items-end justify-between gap-3">
    <div><div className="mb-2 text-xs text-cyan-400">AIWITHBH@I · LIVE STATUS</div><h1 className="text-2xl font-semibold">Video Production Status</h1><p className="mt-2 text-sm text-slate-400">Current render queue and today&apos;s production activity. Historical totals and estimated usage are intentionally excluded.</p></div>
    <button onClick={()=>void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs"><RefreshCw size={14} className={loading?"animate-spin":""}/>Refresh</button>
   </div>
   {error&&<div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
   <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label,value])=><div key={label} className="rounded-xl border border-slate-800 bg-[#111925] p-4"><div className="text-xs text-slate-400">{label}</div><div className="mt-2 text-2xl font-semibold">{loading?"—":value}</div></div>)}</div>
   <section className="mt-6 rounded-xl border border-slate-800 bg-[#111925] p-5">
    <div className="mb-4 flex items-center gap-2"><Activity size={17} className="text-cyan-300"/><h2 className="font-semibold">Today&apos;s production activity</h2></div>
    {loading?<p className="text-sm text-slate-400">Loading current activity...</p>:events.length===0?<p className="text-sm text-slate-400">No production events recorded today.</p>:<div className="space-y-3">{events.map(event=><article key={event.id} className="flex gap-3 border-l border-slate-700 pl-4"><span className={"mt-1 h-2 w-2 shrink-0 rounded-full "+(event.status==="failed"?"bg-red-400":event.status==="completed"?"bg-emerald-400":"bg-cyan-400")}/><div className="min-w-0 flex-1"><div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{event.stage.replaceAll("_"," ")}</strong><span className="text-[10px] text-slate-500">{new Date(event.created_at).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata"})} IST</span></div><p className="mt-1 text-xs text-slate-400">{event.message}</p><p className="mt-1 text-[10px] uppercase tracking-wide text-slate-500">{event.workflow.replaceAll("_"," ")} · {event.status}</p></div></article>)}</div>}
   </section>
   <div className="mt-5 flex flex-wrap gap-4 text-xs"><Link className="text-cyan-300 underline" href="/content-opportunities">Content Opportunities</Link><Link className="text-cyan-300 underline" href="/approval-center">Approval Center</Link></div>
  </div>
 </main>;
}
