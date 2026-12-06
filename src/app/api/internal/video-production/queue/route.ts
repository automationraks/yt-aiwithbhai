import { createHash,timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";
export const runtime="nodejs";export const dynamic="force-dynamic";
type SegmentPlan = { sequence: number; outputStoragePath: string; durationSeconds: number };
type SceneAsset = { sequence:number; storagePath:string; mimeType:string };
type QueueRequest = { event?: string; ownerId?: string; idea?: { id?: string; approvedScript?: string; approvedScriptHash?: string; segments?: SegmentPlan[]; sceneAssets?: SceneAsset[]; targetDurationSeconds?: number; title?: string }; callback?: { url?: string }; storage?: { bucket?: string; private?: boolean; finalPath?: string } };
type ValidQueueRequest = {
 event:"content_approved";
 ownerId:string;
 idea:{id:string;approvedScript:string;approvedScriptHash:string;segments:SegmentPlan[];sceneAssets:SceneAsset[];targetDurationSeconds?:number;title?:string};
 callback:{url:string};
 storage:{bucket:string;private:boolean;finalPath:string};
};
const eq=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const isValidQueueRequest=(value:QueueRequest):value is ValidQueueRequest =>
 value.event==="content_approved" &&
 typeof value.ownerId==="string" &&
 typeof value.idea?.id==="string" &&
 typeof value.idea.approvedScript==="string" &&
 typeof value.idea.approvedScriptHash==="string" &&
 Array.isArray(value.idea.segments) &&
 Array.isArray(value.idea.sceneAssets) &&
 typeof value.callback?.url==="string" &&
 typeof value.storage?.bucket==="string" &&
 typeof value.storage.private==="boolean" &&
 typeof value.storage.finalPath==="string";
export async function POST(request:Request){
 const secret=process.env.RENDER_WORKER_SECRET||process.env.N8N_WEBHOOK_SECRET;if(!secret||!eq(request.headers.get("authorization")??"","Bearer "+secret))return NextResponse.json({error:"Unauthorized"},{status:401});
 let b:QueueRequest;try{b=await request.json() as QueueRequest;}catch{return NextResponse.json({error:"Invalid JSON"},{status:400});}
 if(!isValidQueueRequest(b))return NextResponse.json({error:"Invalid approved-video event"},{status:400});
 const requestIdea=b.idea;
 const callbackUrl=b.callback.url;
 const storage=b.storage;
 const app=new URL(request.url).origin;if(callbackUrl!==app+"/api/video-production/complete")return NextResponse.json({error:"Invalid callback URL"},{status:400});
 const finalPath=b.ownerId+"/"+requestIdea.id+"/final.mp4";if(storage.bucket!=="generated-videos"||storage.private!==true||storage.finalPath!==finalPath)return NextResponse.json({error:"Invalid private storage destination"},{status:400});
 const hash=createHash("sha256").update(requestIdea.approvedScript,"utf8").digest("hex");if(!eq(hash,requestIdea.approvedScriptHash))return NextResponse.json({error:"Approved script hash mismatch"},{status:409});
 const db=createSupabaseAdminClient();const {data:idea,error}=await db.from("content_ideas").select("id,owner_id,status,approved_script_snapshot,approved_script_hash,video_segments").eq("id",requestIdea.id).eq("owner_id",b.ownerId).maybeSingle();
 if(error||!idea)return NextResponse.json({error:"Approved content record not found"},{status:404});
 if(idea.status!=="approved"||idea.approved_script_snapshot!==requestIdea.approvedScript||idea.approved_script_hash!==hash)return NextResponse.json({error:"Database approved-script snapshot mismatch"},{status:409});
 const expected:SegmentPlan[]=Array.isArray(idea.video_segments)?idea.video_segments as SegmentPlan[]:[],received=requestIdea.segments as SegmentPlan[];
 if(expected.length!==15||received.length!==15||expected.length!==received.length||expected.some((s,i)=>s.sequence!==received[i]?.sequence||s.outputStoragePath!==received[i]?.outputStoragePath||!Number.isFinite(Number(received[i]?.durationSeconds))))return NextResponse.json({error:"Segment plan does not match approved record"},{status:409});
 const {data:storedAssets,error:assetReadError}=await db.from("scene_asset_jobs").select("sequence,status,asset_storage_path,metadata").eq("owner_id",b.ownerId).eq("idea_id",idea.id).order("sequence",{ascending:true});
 if(assetReadError)return NextResponse.json({error:"Could not verify uploaded source images.",details:assetReadError.message},{status:500});
 const expectedAssets=(storedAssets??[]).filter(row=>row.status==="completed"&&row.asset_storage_path&&row.metadata?.approvedScriptHash===hash).map(row=>({sequence:Number(row.sequence),storagePath:String(row.asset_storage_path),mimeType:String(row.metadata?.mimeType??"image/jpeg")}));
 const receivedAssets=requestIdea.sceneAssets;
 if(receivedAssets.some((asset,index)=>Number(asset.sequence)!==index+1)||receivedAssets.some(asset=>!asset.storagePath||!asset.mimeType))return NextResponse.json({error:"The 15 uploaded images must be complete and ordered from scene 1 to 15."},{status:409});
 const targetDuration=Number(requestIdea.targetDurationSeconds);if(!Number.isFinite(targetDuration)||targetDuration<60||targetDuration>90)return NextResponse.json({error:"Approved video duration must be between 60 and 90 seconds."},{status:409});
 if(Math.abs(received.reduce((total,segment)=>total+Number(segment.durationSeconds),0)-targetDuration)>1.5)return NextResponse.json({error:"The 15-scene timeline must add up to the approved 60–90 second duration."},{status:409});
 if(expectedAssets.length!==15||receivedAssets.length!==15||expectedAssets.some((asset,index)=>asset.sequence!==receivedAssets[index]?.sequence||asset.storagePath!==receivedAssets[index]?.storagePath||asset.mimeType!==receivedAssets[index]?.mimeType))return NextResponse.json({error:"Uploaded image manifest does not match the approved scene uploads."},{status:409});
 const payload={ownerId:b.ownerId,ideaId:idea.id,approvedScript:requestIdea.approvedScript,scriptHash:hash,targetDurationSeconds:targetDuration,callbackUrl:callbackUrl,storage,segments:received,sceneAssets:receivedAssets,title:String(requestIdea.title??"AIWithBh@i technical short").slice(0,180),language:"en"};
 const {data:old,error:oldReadError}=await db.from("video_render_jobs").select("id,status,payload").eq("idea_id",idea.id).eq("script_hash",hash).maybeSingle();
 if(oldReadError)return NextResponse.json({error:"Could not inspect the existing render job.",details:oldReadError.message},{status:500});
 if(old){
  if(old.status==="processing")return NextResponse.json({error:"A render for this approved script is already processing. Wait for it to finish."},{status:409});
  const prior=old.payload as {sceneAssets?:SceneAsset[];segments?:SegmentPlan[];targetDurationSeconds?:number}|null;
  const priorAssets=Array.isArray(prior?.sceneAssets)?prior.sceneAssets:[];
  const priorSegments=Array.isArray(prior?.segments)?prior.segments:[];
  const alreadyCurrent=priorAssets.length===15&&priorSegments.length===15&&Number(prior?.targetDurationSeconds)>=60&&Number(prior?.targetDurationSeconds)<=90
   &&priorAssets.every((asset,index)=>asset.sequence===receivedAssets[index]?.sequence&&asset.storagePath===receivedAssets[index]?.storagePath&&asset.mimeType===receivedAssets[index]?.mimeType)
   &&priorSegments.every((segment,index)=>segment.sequence===received[index]?.sequence&&segment.outputStoragePath===received[index]?.outputStoragePath&&Math.abs(Number(segment.durationSeconds)-Number(received[index]?.durationSeconds))<0.01);
  if(alreadyCurrent&&["queued","completed"].includes(String(old.status))){
   await logWorkflowEvent({ownerId:b.ownerId,ideaId:idea.id,workflow:"video_production",eventKey:"queue_duplicate",stage:"queue_check",status:"skipped",message:"A matching 15-image, 60-second-or-longer render job already exists.",metadata:{jobId:old.id}});
   return NextResponse.json({ok:true,duplicate:true,jobId:old.id,status:old.status});
  }
  const {data:repaired,error:repairError}=await db.from("video_render_jobs").update({
   status:"queued",payload,dispatch_status:"pending",dispatch_attempts:0,dispatch_lock_expires_at:null,runner_run_id:null,
   next_attempt_at:null,attempts:0,claimed_by:null,lease_expires_at:null,last_heartbeat_at:null,error:null,completed_at:null,updated_at:new Date().toISOString()
  }).eq("id",old.id).neq("status","processing").select("id,status").maybeSingle();
  if(repairError||!repaired)return NextResponse.json({error:"Could not repair the outdated render job.",details:repairError?.message??"The job changed state."},{status:500});
  await logWorkflowEvent({ownerId:b.ownerId,ideaId:idea.id,workflow:"video_production",eventKey:"legacy_render_job_repaired",stage:"render_job_repaired",status:"queued",message:"Replaced an outdated render payload with the validated 15-image manifest and 60-second-or-longer timeline.",metadata:{jobId:old.id,sceneCount:15,targetDurationSeconds:targetDuration}});
  await db.from("content_ideas").update({video_production_status:"queued",video_verification:{stage:"waiting_for_cloud_runner",jobId:old.id,sceneCount:15,sourceImageCount:15}}).eq("id",idea.id).eq("owner_id",b.ownerId);
  return NextResponse.json({ok:true,queued:true,repaired:true,jobId:old.id,status:"queued"},{status:202});
 }
 const {data:job,error:insertError}=await db.from("video_render_jobs").insert({owner_id:b.ownerId,idea_id:idea.id,script_hash:hash,status:"queued",payload}).select("id,status").single();
 if(insertError){await logWorkflowEvent({ownerId:b.ownerId,ideaId:idea.id,workflow:"video_production",eventKey:"queue_failed",stage:"queue_job",status:"failed",message:"Could not create the render queue job.",metadata:{error:insertError.message}});return NextResponse.json({error:"Could not queue job: "+insertError.message},{status:500});}
 await db.from("content_ideas").update({video_production_status:"queued",video_verification:{stage:"waiting_for_cloud_runner",jobId:job.id}}).eq("id",idea.id).eq("owner_id",b.ownerId);
 await logWorkflowEvent({ownerId:b.ownerId,ideaId:idea.id,workflow:"video_production",eventKey:"render_job_queued",stage:"render_job_queued",status:"queued",message:"Render job saved to the cloud-render queue and awaiting temporary GitHub Actions dispatch.",metadata:{jobId:job.id,segmentCount:received.length}});
 return NextResponse.json({ok:true,queued:true,jobId:job.id,status:job.status},{status:202});
}
