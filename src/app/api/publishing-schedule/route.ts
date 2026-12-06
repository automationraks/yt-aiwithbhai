import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { logWorkflowEvent } from "@/lib/workflow-events";
import { getActiveWorkspace } from "@/lib/workspaces/context";
export const dynamic="force-dynamic";
const validPlatform=(x:unknown):x is "youtube"|"instagram"=>x==="youtube"||x==="instagram";
export async function GET(){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const{data:{user},error}=await db.auth.getUser();if(error||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({targets:[],activeWorkspace:null});
 const{data,error:loadError}=await db.from("publishing_targets").select("*").eq("owner_id",user.id).eq("channel_workspace_id",ws.id).order("scheduled_at",{ascending:true});
 if(loadError)return NextResponse.json({error:"Could not load publishing schedule.",details:loadError.message},{status:500});return NextResponse.json({targets:data??[]});
}
export async function POST(req:Request){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const{data:{user},error}=await db.auth.getUser();if(error||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({error:"Create a workspace first."},{status:409});
 let body:Record<string,unknown>;try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 if(typeof body.ideaId!=="string"||!Array.isArray(body.targets))return NextResponse.json({error:"Provide ideaId and platform targets."},{status:400});
 const{data:idea,error:ideaError}=await db.from("content_ideas").select("id,title,status,video_production_status,video_storage_path,video_verification,target_duration_seconds,script_package").eq("id",body.ideaId).eq("owner_id",user.id).eq("channel_workspace_id",ws.id).is("deleted_at",null).maybeSingle();
 if(ideaError||!idea)return NextResponse.json({error:"Video idea not found.",details:ideaError?.message},{status:404});
 if(idea.status!=="approved"||idea.video_production_status!=="ready"||!idea.video_storage_path||idea.video_verification?.transcriptMatchesApprovedScript!==true)return NextResponse.json({error:"Only an approved, rendered video with a verified approved-script transcript can be scheduled."},{status:409});
 const requested=body.targets as Array<Record<string,unknown>>;
 if(requested.length<1||requested.length>2||requested.some(x=>!validPlatform(x.platform)||typeof x.scheduledAt!=="string"||!Number.isFinite(Date.parse(x.scheduledAt))))return NextResponse.json({error:"Provide one or two valid YouTube or Instagram publishing schedules."},{status:400});
 const{data:controls}=await db.from("operations_controls").select("control_key,enabled").eq("owner_id",user.id).in("control_key",["publishing_all","publishing_youtube","publishing_instagram"]);
 const cm=new Map((controls??[]).map(x=>[x.control_key,x.enabled]));const blocked=requested.map(x=>String(x.platform)).filter(p=>cm.get("publishing_all")===false||cm.get("publishing_"+p)===false);
 if(blocked.length)return NextResponse.json({error:"Publishing is paused for: "+blocked.join(", ")},{status:423});
 if(new Set(requested.map(x=>x.platform)).size!==requested.length)return NextResponse.json({error:"Each platform can only have one schedule per video."},{status:400});
 const{data:previous,error:pe}=await db.from("publishing_targets").select("platform,status").eq("owner_id",user.id).eq("idea_id",idea.id);
 if(pe)return NextResponse.json({error:"Could not verify existing schedules.",details:pe.message},{status:500});
 const alreadyPublished=requested.map(x=>String(x.platform)).filter(platform=>(previous??[]).some(x=>x.platform===platform&&x.status==="published"));if(alreadyPublished.length)return NextResponse.json({error:"Already published on: "+alreadyPublished.join(", ")+". Schedule only the remaining platform."},{status:409});
 if(requested.some(x=>Date.parse(String(x.scheduledAt))<Date.now()-60000))return NextResponse.json({error:"Schedule times must be in the future."},{status:400});
 const rows=requested.map(x=>({owner_id:user.id,channel_workspace_id:ws.id,idea_id:idea.id,platform:x.platform,scheduled_at:new Date(String(x.scheduledAt)).toISOString(),status:"scheduled",dispatch_status:"pending",dispatch_attempts:0,dispatch_lock_expires_at:null,runner_run_id:null,updated_at:new Date().toISOString()}));
 const{data:saved,error:se}=await db.from("publishing_targets").upsert(rows,{onConflict:"owner_id,idea_id,platform"}).select("*");
 if(se)return NextResponse.json({error:"Could not save platform schedules.",details:se.message},{status:500});
 await logWorkflowEvent({ownerId:user.id,ideaId:idea.id,workflow:"publishing",eventKey:"platforms_scheduled",stage:"scheduled",status:"queued",message:"Approved video scheduled for just-in-time YouTube and/or Instagram publishing.",metadata:{targets:saved?.map(x=>({platform:x.platform,scheduledAt:x.scheduled_at}))}});
 return NextResponse.json({targets:saved??[],dispatch:"pending",dispatchPending:true,runner:"github-actions-ephemeral"});
}