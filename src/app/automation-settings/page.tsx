"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {ArrowLeft,Clock3,Save,RefreshCw} from "lucide-react";
type Schedule={schedule_time:string;timezone:string;enabled:boolean;last_dispatched_on:string|null;updated_at:string};
type Run={id:string;local_date:string;configured_time:string;status:string;generated_count:number;saved_count:number;provider:string|null;fallback_used:boolean;error_message:string|null;started_at:string;completed_at:string|null};
function ist(value:string){return new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"}).format(new Date(value))+" IST";}
function statusLabel(status:string){return status==="completed"?"Completed":status==="completed_no_new_ideas"?"Completed · no new ideas":status==="running"?"Running":status==="failed"?"Failed":status;}
export default function AutomationSettingsPage(){
 const[time,setTime]=useState("12:00"),[enabled,setEnabled]=useState(true),[lastRun,setLastRun]=useState<string|null>(null);
 const[runs,setRuns]=useState<Run[]>([]),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 async function load(showLoading=true){
  if(showLoading)setLoading(true);setError("");
  try{const r=await fetch("/api/automation-schedule",{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error||"Could not load schedule.");
   const s=d.schedule as Schedule;setTime(s.schedule_time||"12:00");setEnabled(s.enabled!==false);setLastRun(s.last_dispatched_on||null);setRuns((d.runs||[]) as Run[]);
  }catch(e){setError(e instanceof Error?e.message:"Could not load schedule.");}finally{if(showLoading)setLoading(false);}
 }
 useEffect(()=>{void load();},[]);
 async function save(){
  setSaving(true);setError("");setNotice("");
  try{const r=await fetch("/api/automation-schedule",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({scheduleTime:time,enabled})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Could not save schedule.");
   await load(false);setNotice("Schedule saved. This saved revision can run once today, independently of earlier schedule times.");
  }catch(e){setError(e instanceof Error?e.message:"Could not save schedule.");}finally{setSaving(false);}
 }
 return <main className="min-h-screen bg-[#090d14] p-4 text-slate-100 md:p-8"><div className="mx-auto max-w-4xl">
  <Link href="/" className="mb-5 inline-flex items-center gap-2 text-xs text-slate-400"><ArrowLeft size={14}/>Dashboard</Link>
  <div className="mb-6"><div className="mb-2 text-xs text-cyan-400">AIWITHBH@I · SYSTEM</div><h1 className="text-2xl font-semibold">Automation Schedule</h1><p className="mt-2 text-sm text-slate-400">Set the daily YouTube Shorts and Instagram Reels idea-generation time. You can change it repeatedly throughout the day.</p></div>
  {error&&<p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
  {notice&&<p className="mb-4 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}
  <section className="rounded-xl border border-slate-800 bg-[#111925] p-5">
   <div className="flex items-center gap-2"><Clock3 size={18} className="text-cyan-300"/><h2 className="font-semibold">Daily content suggestions</h2></div>
   {loading?<p className="mt-5 text-sm text-slate-400">Loading schedule...</p>:<>
    <label className="mt-5 block text-xs text-slate-400">Generation time (India Standard Time)
     <input type="time" value={time} onChange={e=>setTime(e.target.value)} className="mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-lg text-white sm:max-w-xs"/>
    </label>
    <label className="mt-5 flex items-center gap-3 text-sm"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} className="h-4 w-4 accent-cyan-400"/>Enable daily suggestions</label>
    <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs leading-6 text-slate-400">
     <p><strong className="text-slate-200">Timezone:</strong> Asia/Kolkata (IST, UTC+5:30)</p>
     <p><strong className="text-slate-200">Selected time:</strong> {time} IST every day</p>
     <p><strong className="text-slate-200">Last dispatch date:</strong> {lastRun||"No successful dispatch recorded"}</p>
     <p><strong className="text-slate-200">Change behavior:</strong> Every save creates a new schedule revision. If its selected time has already passed today, it becomes due on the next one-minute scheduler check.</p>
     <p><strong className="text-slate-200">Duplicate protection:</strong> Each saved revision runs at most once per date; previous runs are retained in the history below.</p>
     <p><strong className="text-slate-200">Scheduler:</strong> Supabase checks every minute. n8n is not required for daily idea generation.</p>
    </div>
    <div className="mt-5 flex flex-wrap gap-3">
     <button onClick={()=>void save()} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"><Save size={15}/>{saving?"Saving...":"Save schedule"}</button>
     <button onClick={()=>void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-4 py-2.5 text-sm text-slate-300"><RefreshCw size={14}/>Reload</button>
    </div>
   </>}
  </section>
  <section className="mt-5 rounded-xl border border-slate-800 bg-[#111925] p-5">
   <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Recent execution history</h2><button onClick={()=>void load(false)} className="text-xs text-cyan-300">Refresh</button></div>
   {runs.length===0?<p className="mt-4 text-sm text-slate-400">No schedule executions recorded yet.</p>:<div className="mt-4 space-y-3">
    {runs.map(run=><div key={run.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm">
     <div className="flex flex-wrap items-center justify-between gap-2"><strong>{run.configured_time} IST · {run.local_date}</strong><span className={run.status==="failed"?"text-red-300":run.status==="running"?"text-amber-300":"text-emerald-300"}>{statusLabel(run.status)}</span></div>
     <p className="mt-1 text-xs text-slate-400">Started {ist(run.started_at)} · Generated {run.generated_count} · Newly saved {run.saved_count}{run.provider?" · "+run.provider:""}{run.fallback_used?" · Fallback used":""}</p>
     {run.error_message&&<p className="mt-2 text-xs text-red-300">{run.error_message}</p>}
    </div>)}
   </div>}
  </section>
 </div></main>;
}
