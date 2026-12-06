import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/auth/session";
export const runtime="nodejs";export const dynamic="force-dynamic";
function eq(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export async function POST(req:Request){
 const secret=process.env.N8N_RUNNER_SECRET;if(!secret||!eq(secret,req.headers.get("x-ephemeral-runner-secret")??""))return NextResponse.json({error:"Unauthorized runner."},{status:401});
 let body:{targetId?:unknown;runId?:unknown;success?:unknown;error?:unknown};try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 if(typeof body.targetId!=="string"||typeof body.runId!=="string"||typeof body.success!=="boolean")return NextResponse.json({error:"targetId, runId and success are required."},{status:400});
 const db=createSupabaseAdminClient();const{data:target,error}=await db.from("publishing_targets").select("id,status,dispatch_status,runner_run_id,dispatch_attempts").eq("id",body.targetId).maybeSingle();
 if(error||!target)return NextResponse.json({error:"Publishing target not found."},{status:404});
 if(target.runner_run_id!==body.runId)return NextResponse.json({error:"Runner ID mismatch."},{status:409});
 if(target.dispatch_status==="completed")return NextResponse.json({ok:true,alreadyCompleted:true});
 if(target.dispatch_status!=="running")return NextResponse.json({error:"Runner is not marked as running."},{status:409});
 const terminal=target.status==="published"||target.status==="failed",ok=body.success===true&&terminal;
 const message=ok?null:String(body.error??(body.success?"n8n finished without a terminal publishing callback.":"Temporary n8n runner failed.")).slice(0,1000);
 const{error:ue}=await db.from("publishing_targets").update({dispatch_status:ok?"completed":"failed",status:ok?target.status:(Number(target.dispatch_attempts??0)>=100?"failed":"scheduled"),error_message:message,dispatch_lock_expires_at:null,updated_at:new Date().toISOString()}).eq("id",body.targetId).eq("runner_run_id",body.runId).eq("dispatch_status","running");
 if(ue)return NextResponse.json({error:ue.message},{status:500});return NextResponse.json({ok:true,status:ok?"completed":"failed"});
}