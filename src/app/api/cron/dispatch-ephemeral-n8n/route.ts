import { NextRequest,NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
export const runtime="nodejs";export const dynamic="force-dynamic";export const maxDuration=60;
type Target={id:string;dispatch_attempts:number};
export async function POST(req:NextRequest){
 const secret=process.env.CRON_SECRET;if(!secret||req.headers.get("authorization")!==`Bearer ${secret}`)return NextResponse.json({error:"Unauthorized."},{status:401});
 const token=process.env.GITHUB_ACTIONS_DISPATCH_TOKEN,repository=process.env.GITHUB_ACTIONS_REPOSITORY||"automationraks/yt-aiwithbhai";
 if(!token)return NextResponse.json({error:"GITHUB_ACTIONS_DISPATCH_TOKEN is not configured."},{status:503});
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))return NextResponse.json({error:"GITHUB_ACTIONS_REPOSITORY must be owner/repository."},{status:500});
 const db=createSupabaseAdminClient();const{error:re}=await db.rpc("recover_stale_ephemeral_publishing_targets");if(re)return NextResponse.json({error:re.message},{status:500});
 const{data,error}=await db.rpc("claim_due_ephemeral_publishing_targets",{p_limit:10});if(error)return NextResponse.json({error:error.message},{status:500});
 const sent:string[]=[],failed:Array<{targetId:string;error:string}>=[];
 for(const target of(data??[]) as Target[]){try{
  const response=await fetch(`https://api.github.com/repos/${repository}/actions/workflows/ephemeral-n8n-publishing.yml/dispatches`,{method:"POST",headers:{Authorization:`Bearer ${token}`,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},body:JSON.stringify({ref:"main",inputs:{target_id:target.id}}),cache:"no-store",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error("GitHub dispatch HTTP "+response.status+": "+(await response.text()).slice(0,400));
  const{error:ue}=await db.from("publishing_targets").update({dispatch_status:"sent",dispatch_lock_expires_at:new Date(Date.now()+15*60000).toISOString(),dispatch_attempted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",target.id).eq("dispatch_status","dispatching");
  if(ue)throw ue;sent.push(target.id);
 }catch(e){const message=e instanceof Error?e.message:"Dispatch failed";await db.from("publishing_targets").update({dispatch_status:"failed",status:target.dispatch_attempts>=100?"failed":"scheduled",dispatch_lock_expires_at:null,error_message:message.slice(0,1000),updated_at:new Date().toISOString()}).eq("id",target.id).eq("dispatch_status","dispatching");failed.push({targetId:target.id,error:message});}}
 return NextResponse.json({ok:failed.length===0,checked:(data??[]).length,dispatched:sent.length,dispatchedTargetIds:sent,failed,runner:"github-actions-ephemeral-n8n",leadTimeMinutes:2},{status:failed.length?207:200});
}