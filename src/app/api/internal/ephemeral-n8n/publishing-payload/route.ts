import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/auth/session";
export const runtime="nodejs";export const dynamic="force-dynamic";
function eq(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export async function POST(req:Request){
 const secret=process.env.N8N_RUNNER_SECRET;if(!secret||!eq(secret,req.headers.get("x-ephemeral-runner-secret")??""))return NextResponse.json({error:"Unauthorized runner."},{status:401});
 let body:{targetId?:unknown;runId?:unknown};try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 if(typeof body.targetId!=="string"||typeof body.runId!=="string"||!body.runId)return NextResponse.json({error:"targetId and runId are required."},{status:400});
 const db=createSupabaseAdminClient();const{data:claimed,error}=await db.rpc("claim_ephemeral_publishing_target",{p_target_id:body.targetId,p_runner_run_id:body.runId});
 if(error)return NextResponse.json({error:error.message},{status:500});const target=Array.isArray(claimed)?claimed[0]:claimed;
 if(!target)return NextResponse.json({error:"Target is not awaiting this runner or has already been claimed."},{status:409});
 const{data:idea,error:ie}=await db.from("content_ideas").select("id,title,status,video_production_status,video_storage_path,video_verification,script_package,target_duration_seconds,channel_workspace_id").eq("id",target.idea_id).eq("owner_id",target.owner_id).eq("channel_workspace_id",target.channel_workspace_id).maybeSingle();
 if(ie||!idea)return NextResponse.json({error:"Scheduled video record not found.",details:ie?.message},{status:404});
 if(idea.status!=="approved"||idea.video_production_status!=="ready"||!idea.video_storage_path||idea.video_verification?.transcriptMatchesApprovedScript!==true)return NextResponse.json({error:"Video is no longer approved, ready and transcript-verified."},{status:409});
 const app=process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/,"");if(!app)return NextResponse.json({error:"NEXT_PUBLIC_APP_URL is not configured."},{status:503});
 const script=(idea.script_package??{}) as Record<string,unknown>;
 return NextResponse.json({event:"video_scheduled",ownerId:target.owner_id,workspaceId:target.channel_workspace_id,idea:{id:idea.id,title:String(script.youtubeTitle??idea.title),caption:String(script.instagramCaption??script.youtubeDescription??idea.title),videoStoragePath:idea.video_storage_path,durationSeconds:idea.target_duration_seconds},targets:[{id:target.id,platform:target.platform,scheduledAt:target.scheduled_at,status:target.status}],callback:{url:app+"/api/publishing-schedule/callback",secretHeader:"x-publishing-callback-secret"}});
}