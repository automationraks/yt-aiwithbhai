import {NextRequest,NextResponse} from "next/server";
import {createSupabaseServerClient} from "@/lib/supabase/server";
import {getActiveWorkspace} from "@/lib/workspaces/context";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest){const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Database unavailable."},{status:503});const {data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized."},{status:401});const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({incidents:[]});const status=req.nextUrl.searchParams.get("status");let q=db.from("automation_incidents").select("*").eq("owner_id",user.id).or("workspace_id.eq."+ws.id+",workspace_id.is.null").order("last_seen_at",{ascending:false}).limit(200);if(status&&["open","retrying","resolved","ignored"].includes(status))q=q.eq("status",status);const {data,error}=await q;if(error)return NextResponse.json({error:error.message},{status:500});return NextResponse.json({incidents:data??[]});}
export async function POST(req:NextRequest){const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Database unavailable."},{status:503});const {data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized."},{status:401});const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({error:"Create a workspace first."},{status:409});const b=await req.json().catch(()=>null);if(!b||typeof b.id!=="string"||!["resolved","ignored","retry"].includes(b.status))return NextResponse.json({error:"Incident id and resolved/ignored/retry action are required."},{status:400});
 const {data:incident,error:loadError}=await db.from("automation_incidents").select("*").eq("id",b.id).eq("owner_id",user.id).or("workspace_id.eq."+ws.id+",workspace_id.is.null").maybeSingle();
 if(loadError)return NextResponse.json({error:loadError.message},{status:500});if(!incident)return NextResponse.json({error:"Incident not found."},{status:404});
 if(b.status==="retry"){
  if(incident.status!=="open"||!incident.job_id)return NextResponse.json({error:"Only open incidents with a linked job can be retried."},{status:409});
  if(incident.workflow==="video_production"){
   const {data:job,error}=await db.from("video_render_jobs").select("id,status,attempts,max_attempts").eq("id",incident.job_id).eq("owner_id",user.id).maybeSingle();
   if(error)return NextResponse.json({error:error.message},{status:500});if(!job||job.status!=="failed")return NextResponse.json({error:"Render job is not in failed state; active or queued jobs are never retried."},{status:409});
   if(Number(job.attempts??0)>=Number(job.max_attempts??3))return NextResponse.json({error:"Render job has exhausted its retry limit."},{status:409});
   const {error:updateError}=await db.from("video_render_jobs").update({status:"queued",dispatch_status:"pending",dispatch_attempts:0,dispatch_lock_expires_at:null,runner_run_id:null,next_attempt_at:null,error:null,claimed_by:null,lease_expires_at:null,updated_at:new Date().toISOString()}).eq("id",job.id).eq("status","failed");
   if(updateError)return NextResponse.json({error:updateError.message},{status:500});
  }else if(incident.workflow==="scene_asset_generation"){
   const {data:job,error}=await db.from("scene_asset_jobs").select("id,status,attempts,max_attempts").eq("id",incident.job_id).eq("owner_id",user.id).eq("workspace_id",ws.id).maybeSingle();
   if(error)return NextResponse.json({error:error.message},{status:500});if(!job||job.status!=="failed")return NextResponse.json({error:"Scene asset job is not in failed state."},{status:409});
   if(Number(job.attempts??0)>=Number(job.max_attempts??3))return NextResponse.json({error:"Scene asset job has exhausted its retry limit."},{status:409});
   const {error:updateError}=await db.from("scene_asset_jobs").update({status:"queued",error_message:null,claimed_by:null,lease_expires_at:null,updated_at:new Date().toISOString()}).eq("id",job.id).eq("status","failed");
   if(updateError)return NextResponse.json({error:updateError.message},{status:500});
  }else return NextResponse.json({error:"This incident type does not support safe in-app retry."},{status:409});
 }
 const patch=b.status==="retry"?{status:"retrying",resolved_at:null,next_retry_at:new Date().toISOString()}:{status:b.status,resolved_at:new Date().toISOString()};
 const {data,error}=await db.from("automation_incidents").update(patch).eq("id",b.id).eq("owner_id",user.id).or("workspace_id.eq."+ws.id+",workspace_id.is.null").select("*").maybeSingle();
 if(error)return NextResponse.json({error:error.message},{status:500});return NextResponse.json({incident:data});}
