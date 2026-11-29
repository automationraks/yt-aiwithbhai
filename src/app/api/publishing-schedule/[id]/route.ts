import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { logWorkflowEvent } from "@/lib/workflow-events";
import { getActiveWorkspace } from "@/lib/workspaces/context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(_request:Request,context:{params:Promise<{id:string}>}){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const{data:{user},error:ae}=await db.auth.getUser();if(ae||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({error:"Create a workspace first."},{status:409});
 const{id}=await context.params;const{data:target,error}=await db.from("publishing_targets").select("*").eq("id",id).eq("owner_id",user.id).eq("channel_workspace_id",ws.id).maybeSingle();
 if(error||!target)return NextResponse.json({error:"Publishing target not found."},{status:404});
 if(target.status!=="failed")return NextResponse.json({error:"Only failed platform targets can be retried."},{status:409});
 const{data:controls}=await db.from("operations_controls").select("control_key,enabled").eq("owner_id",user.id).in("control_key",["publishing_all","publishing_"+target.platform]);
 if((controls??[]).some(x=>x.enabled===false))return NextResponse.json({error:"Publishing is paused in Automation Control."},{status:423});
 const{data:idea,error:ie}=await db.from("content_ideas").select("id,video_storage_path,video_production_status,video_verification").eq("id",target.idea_id).eq("owner_id",user.id).eq("channel_workspace_id",ws.id).maybeSingle();
 if(ie||!idea?.video_storage_path||idea.video_production_status!=="ready"||idea.video_verification?.transcriptMatchesApprovedScript!==true)return NextResponse.json({error:"The verified rendered video is no longer available."},{status:409});
 const scheduledAt=new Date(Date.now()+2*60000).toISOString();
 const{data:updated,error:ue}=await db.from("publishing_targets").update({status:"scheduled",scheduled_at:scheduledAt,dispatch_status:"pending",dispatch_attempts:0,dispatch_lock_expires_at:null,runner_run_id:null,error_message:null,updated_at:new Date().toISOString()}).eq("id",id).eq("owner_id",user.id).eq("channel_workspace_id",ws.id).eq("status","failed").select("*").single();
 if(ue||!updated)return NextResponse.json({error:"Could not requeue publishing target.",details:ue?.message},{status:500});
 await logWorkflowEvent({ownerId:user.id,ideaId:target.idea_id,workflow:"publishing",eventKey:"platform_publish_retry_queued",stage:"retry_queued",status:"queued",message:"Failed "+target.platform+" target queued for temporary GitHub Actions n8n publishing.",metadata:{targetId:id,scheduledAt}});
 return NextResponse.json({ok:true,target:updated,dispatch:"pending",dispatchPending:true});
}
export async function DELETE(_request:Request,context:{params:Promise<{id:string}>}){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const{data:{user},error:ae}=await db.auth.getUser();if(ae||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({error:"Create a workspace first."},{status:409});
 const{id}=await context.params;const{data:target,error}=await db.from("publishing_targets").select("id,idea_id,status,dispatch_status").eq("id",id).eq("owner_id",user.id).eq("channel_workspace_id",ws.id).maybeSingle();
 if(error||!target)return NextResponse.json({error:"Publishing target not found."},{status:404});
 if(target.status!=="scheduled"||["dispatching","sent","running"].includes(target.dispatch_status))return NextResponse.json({error:"This target has already been handed to a GitHub Actions runner; cancel it in GitHub Actions rather than changing database status."},{status:409});
 const{error:ue}=await db.from("publishing_targets").update({status:"cancelled",updated_at:new Date().toISOString()}).eq("id",id).eq("owner_id",user.id).eq("channel_workspace_id",ws.id);
 if(ue)return NextResponse.json({error:"Could not cancel target.",details:ue.message},{status:500});
 await logWorkflowEvent({ownerId:user.id,ideaId:target.idea_id,workflow:"publishing",eventKey:"platform_schedule_cancelled",stage:"cancelled",status:"skipped",message:"Pending publishing schedule cancelled before runner dispatch.",metadata:{targetId:id}});
 return NextResponse.json({ok:true,cancelled:true});
}