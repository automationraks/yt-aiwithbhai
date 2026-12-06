import { NextResponse } from "next/server";
import { createHash,timingSafeEqual } from "node:crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { logWorkflowEvent } from "@/lib/workflow-events";
export const runtime="nodejs";export const dynamic="force-dynamic";
const same=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
export async function POST(request:Request){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user},error:authError}=await db.auth.getUser();if(authError||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 let body:{ideaId?:string};try{body=await request.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 if(typeof body.ideaId!=="string")return NextResponse.json({error:"ideaId is required."},{status:400});
 const admin=createSupabaseAdminClient();const {data:idea,error}=await admin.from("content_ideas").select("*").eq("id",body.ideaId).eq("owner_id",user.id).maybeSingle();
 if(error||!idea)return NextResponse.json({error:"Content idea not found."},{status:404});
 if(idea.status!=="approved"||!idea.approved_script_snapshot||!idea.approved_script_hash)return NextResponse.json({error:"Approve the script before production."},{status:409});
 const segments=Array.isArray(idea.video_segments)?idea.video_segments:[];if(segments.length!==10)return NextResponse.json({error:"Approved storyboard must contain exactly 10 scenes."},{status:409});
 const appUrl=process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/,""),secret=process.env.RENDER_WORKER_SECRET||process.env.N8N_WEBHOOK_SECRET;
 if(!appUrl||!secret)return NextResponse.json({error:"Production callback or queue authentication is not configured."},{status:503});
 const hash=createHash("sha256").update(idea.approved_script_snapshot,"utf8").digest("hex");if(!same(hash,idea.approved_script_hash))return NextResponse.json({error:"Approved narration hash mismatch."},{status:409});
 const {data:uploadedImages,error:imageError}=await admin.from("scene_asset_jobs").select("sequence,status,asset_storage_path,metadata").eq("owner_id",user.id).eq("idea_id",idea.id).order("sequence",{ascending:true});
 if(imageError)return NextResponse.json({error:"Could not verify uploaded source images.",details:imageError.message},{status:500});
 const sceneAssets=(uploadedImages??[]).filter(row=>row.status==="completed"&&row.asset_storage_path&&row.metadata?.approvedScriptHash===hash).map(row=>({sequence:Number(row.sequence),storagePath:String(row.asset_storage_path),mimeType:String(row.metadata?.mimeType??"image/jpeg")}));
 if(sceneAssets.length!==10||sceneAssets.some((asset,index)=>asset.sequence!==index+1))return NextResponse.json({error:"Upload all 10 source images before starting production.",details:"Found "+sceneAssets.length+"/10 valid images for this approved script. Each image is matched to one narration scene."},{status:409});
 const duration=Math.max(30,Math.min(60,Number(idea.target_duration_seconds)||45)),callbackUrl=appUrl+"/api/video-production/complete";
 const payload={event:"content_approved",ownerId:user.id,callback:{url:callbackUrl,method:"POST",secretHeader:"x-production-callback-secret",secretEnvironmentVariable:process.env.RENDER_WORKER_SECRET?"RENDER_WORKER_SECRET":"N8N_WEBHOOK_SECRET"},storage:{provider:"supabase",bucket:"generated-videos",private:true,finalPath:user.id+"/"+idea.id+"/final.mp4",segmentFolder:user.id+"/"+idea.id+"/segments"},idea:{id:idea.id,title:idea.title,approvedScript:idea.approved_script_snapshot,approvedScriptHash:hash,targetDurationSeconds:duration,aspectRatio:"9:16",resolution:"1080x1920",platforms:["youtube_shorts","instagram_reels"],segments,sceneAssets,assembly:{order:"sequence_ascending",concatenateAllSegments:true,preserveTimeline:true,addNarrationFromApprovedSegmentText:true,captionsFromApprovedScriptOnly:true,transitions:"short_consistent_crossfade",normalizeAudio:true,finalDurationSeconds:duration},validation:{transcribeFinalRenderedAudio:true,compareTranscriptAgainstApprovedScript:true,comparison:"case_and_punctuation_insensitive_exact_word_sequence",requireAllSegmentsInOrder:true,failClosed:true,doNotMarkReadyOnMismatch:true}}};
 const response=await fetch(appUrl+"/api/internal/video-production/queue",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+secret},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 if(!response.ok)return NextResponse.json({error:"Render queue rejected the job.",details:(await response.text()).slice(0,500)},{status:502});
 const result=await response.json();await admin.from("content_ideas").update({video_production_status:"queued",video_verification:{stage:"waiting_for_cloud_runner",jobId:result.jobId,scriptHash:hash,sceneCount:10,visualMode:"uploaded_image_animation",sourceImageCount:sceneAssets.length}}).eq("id",idea.id).eq("owner_id",user.id);
 await logWorkflowEvent({ownerId:user.id,ideaId:idea.id,workflow:"video_production",eventKey:"uploaded_image_animation_queued",stage:"render_queued",status:"queued",message:"Approved narration and the owner-uploaded source images were queued for narration-synchronized image animation.",metadata:{jobId:result.jobId,sceneCount:10,sourceImageCount:sceneAssets.length,visualMode:"uploaded_image_animation"}});
 return NextResponse.json({ok:true,jobId:result.jobId,status:"queued"},{status:202});
}
