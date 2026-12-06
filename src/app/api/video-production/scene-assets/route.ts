import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { getActiveWorkspace } from "@/lib/workspaces/context";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function GET(){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(db,user.id);if(!ws)return NextResponse.json({jobs:[]});
 const {data,error}=await db.from("scene_asset_jobs").select("*").eq("owner_id",user.id).eq("workspace_id",ws.id).order("created_at",{ascending:false}).limit(200);
 if(error)return NextResponse.json({error:"Could not load scene uploads.",details:error.message},{status:503});return NextResponse.json({jobs:data??[]});
}
export async function POST(request:Request){
 const db=await createSupabaseServerClient();if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 let form:FormData;try{form=await request.formData();}catch{return NextResponse.json({error:"Expected multipart form data."},{status:400});}
 const ideaId=String(form.get("ideaId")??""),sequence=Number(form.get("sequence")),image=form.get("image");
 if(!/^[0-9a-f-]{36}$/i.test(ideaId)||!Number.isInteger(sequence)||sequence<1||sequence>10||!(image instanceof File))return NextResponse.json({error:"Provide ideaId, scene number 1–10 and image."},{status:400});
 if(!["image/jpeg","image/png","image/webp"].includes(image.type))return NextResponse.json({error:"Only JPG, PNG or WebP images are supported."},{status:415});
 if(image.size<1024||image.size>12*1024*1024)return NextResponse.json({error:"Image must be between 1 KB and 12 MB."},{status:413});
 const {data:idea}=await db.from("content_ideas").select("id,status,approved_script_hash,approved_script_snapshot,script_package,channel_workspace_id").eq("id",ideaId).eq("owner_id",user.id).maybeSingle();
 if(!idea)return NextResponse.json({error:"Content idea not found."},{status:404});
 if(idea.status!=="approved"||!idea.approved_script_hash||!idea.approved_script_snapshot)return NextResponse.json({error:"Approve the script before uploading images."},{status:409});
 const scenes=Array.isArray(idea.script_package?.scenes)?idea.script_package.scenes:[];if(scenes.length!==10||Number(scenes[sequence-1]?.sequence)!==sequence)return NextResponse.json({error:"Approved storyboard must contain exactly 10 ordered scenes."},{status:409});
 const ws=await getActiveWorkspace(db,user.id);if(!ws||idea.channel_workspace_id&&idea.channel_workspace_id!==ws.id)return NextResponse.json({error:"Switch to the workspace that owns this idea."},{status:409});
 const ext=image.type==="image/png"?"png":image.type==="image/webp"?"webp":"jpg",storagePath=user.id+"/"+ideaId+"/scenes/scene-"+String(sequence).padStart(2,"0")+"."+ext,bytes=Buffer.from(await image.arrayBuffer());
 const valid=ext==="jpg"?bytes.subarray(0,3).equals(Buffer.from([255,216,255])):ext==="png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.subarray(0,4).toString("ascii")==="RIFF"&&bytes.subarray(8,12).toString("ascii")==="WEBP";
 if(!valid)return NextResponse.json({error:"Image bytes do not match the declared file type."},{status:415});
 const admin=createSupabaseAdminClient();const {error:uploadError}=await admin.storage.from("generated-videos").upload(storagePath,bytes,{contentType:image.type,upsert:true,cacheControl:"3600"});
 if(uploadError)return NextResponse.json({error:"Could not store scene image.",details:uploadError.message},{status:500});
 const scene=scenes[sequence-1];
 const {data:saved,error:saveError}=await admin.from("scene_asset_jobs").upsert({owner_id:user.id,workspace_id:ws.id,idea_id:ideaId,sequence,prompt:String(scene.visualPrompt??"").slice(0,4000),negative_prompt:"",provider:"external_worker",status:"completed",asset_storage_path:storagePath,asset_url:null,error_message:null,metadata:{narration:String(scene.narration??""),cameraMotion:scene.cameraMotion??null,overlayText:scene.onScreenText??null,approvedScriptHash:idea.approved_script_hash,source:"owner_upload",mimeType:image.type,uploadedAt:new Date().toISOString()}},{onConflict:"owner_id,idea_id,sequence"}).select("id,idea_id,sequence,status,asset_storage_path").single();
 if(saveError)return NextResponse.json({error:"Image stored but scene record update failed.",details:saveError.message},{status:500});
 const {count}=await admin.from("scene_asset_jobs").select("id",{count:"exact",head:true}).eq("owner_id",user.id).eq("idea_id",ideaId).eq("status","completed").not("asset_storage_path","is",null);
 await admin.from("content_ideas").update({video_verification:{stage:(count??0)>=10?"uploaded_images_ready":"awaiting_source_image_upload",scriptHash:idea.approved_script_hash,sceneCount:10,uploadedSceneCount:Math.min(10,count??0),visualMode:"uploaded_image_animation"}}).eq("id",ideaId).eq("owner_id",user.id);
 return NextResponse.json({scene:saved,uploadedSceneCount:Math.min(10,count??0),requiredSceneCount:10});
}
