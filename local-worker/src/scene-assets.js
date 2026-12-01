import sharp from "sharp";

const IMAGE_MODEL="@cf/black-forest-labs/flux-1-schnell";
const VISION_MODEL="@cf/meta/llama-4-scout-17b-16e-instruct";

function config(){
 const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
 if(!account||!token)throw new Error("Free scene image generation is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to GitHub Actions secrets.");
 return {account,token};
}
async function runModel(model,input){
 const {account,token}=config();
 const response=await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,{
  method:"POST",headers:{"authorization":`Bearer ${token}`,"content-type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(180000)
 });
 const payload=await response.json().catch(()=>null);
 if(!response.ok||payload?.success===false){
  const message=`Cloudflare ${model} failed (${response.status}): ${JSON.stringify(payload?.errors??payload).slice(0,900)}`;
  const failure=new Error(message);
  if(response.status===429&&JSON.stringify(payload?.errors??payload).includes("3036"))failure.retryAfterMs=Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+1)-Date.now();
  else if(response.status===429)failure.retryAfterMs=10*60*1000;
  throw failure;
 }
 return payload?.result??payload;
}
function decodeImage(result){
 const raw=result?.image??result?.data?.image??result?.images?.[0];
 if(typeof raw!=="string"||!raw.length)throw new Error("Cloudflare image model returned no base64 image.");
 return Buffer.from(raw.replace(/^data:image[^,]*,/,""),"base64");
}
function responseText(result){
 // Cloudflare Workers AI chat models return an OpenAI-compatible envelope:
 // { choices: [{ message: { content: "{...json...}" } }] }.
 // Extract the assistant content before parsing the vision verdict.
 if(typeof result==="string")return result;
 if(typeof result?.response==="string")return result.response;
 if(typeof result?.result?.response==="string")return result.result.response;
 const content=result?.choices?.[0]?.message?.content;
 if(typeof content==="string")return content;
 if(Array.isArray(content))return content.map(part=>typeof part==="string"?part:part?.text??"").join("\\n");
 const nested=result?.result?.choices?.[0]?.message?.content;
 if(typeof nested==="string")return nested;
 return JSON.stringify(result);
}
async function validateImage({image,narration,prompt,sequence}){
 const base64=image.toString("base64");
 const result=await runModel(VISION_MODEL,{messages:[
  {role:"system",content:"You are a strict visual quality inspector for documentary video scenes. Inspect the image itself and compare it with the exact narration and intended visual. Return one JSON object only with all required keys: {\"relevant\":boolean,\"score\":integer 0-100,\"reason\":string}. Never omit score. Reject generic technology backgrounds, unrelated subjects, unreadable UI, and images that merely share a broad topic."},
  {role:"user",content:[
   {type:"text",text:"Scene "+sequence+". Exact spoken narration: \""+narration+"\". Required visual direction: \""+prompt+"\". Judge only visible evidence. Does the image show the concrete subject or action described, not just the same broad topic? Passing requires relevant=true and score>=72. Return numeric score and concise reason."},
   {type:"image_url",image_url:{url:"data:image/jpeg;base64,"+base64}}
  ]}
 ],guided_json:{type:"object",properties:{relevant:{type:"boolean"},score:{type:"integer",minimum:0,maximum:100},reason:{type:"string"}},required:["relevant","score","reason"],additionalProperties:false},max_tokens:220,temperature:0});
 const output=responseText(result);
 let verdict;
 try{verdict=JSON.parse(output.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));}
 catch{
  const match=output.match(/\{[\s\S]*\}/);
  if(!match)throw new Error("Scene visual validator returned unreadable assistant content: "+output.slice(0,500));
  try{verdict=JSON.parse(match[0]);}catch{throw new Error("Scene visual validator returned invalid assistant JSON: "+output.slice(0,500));}
 }
 const score=Number(verdict.score);
 if(typeof verdict.relevant!=="boolean"||!Number.isFinite(score)||score<0||score>100||typeof verdict.reason!=="string")throw new Error("Scene visual validator returned an invalid structured response. Raw model output: "+output.slice(0,700));
 if(verdict.relevant!==true||score<72)throw new Error("Scene "+sequence+" failed visual relevance validation (score "+score+"/100): "+verdict.reason.slice(0,300));
 return {score,reason:verdict.reason};
}
async function generateValidatedScene({prompt,negativePrompt,narration,sequence}){
 let lastError;
 for(let attempt=1;attempt<=3;attempt++){
  try{
   const correction=lastError?" Previous candidate was rejected by visual QA: "+lastError.message+". Correct this exact mismatch; make the narrated subject or action unmistakable.":"";
   const generationPrompt="Create one literal documentary photograph illustrating this exact spoken narration: \""+String(narration).slice(0,900)+"\". Required scene direction: \""+String(prompt).slice(0,1100)+"\". The narration is the source of truth; do not replace its subject or action with a generic image. Depict the key concrete subject/action prominently in a realistic setting. Do not create abstract technology backgrounds, unrelated people, decorative imagery or generic flowcharts."+correction+" Vertical 9:16, photorealistic, cinematic natural lighting, clear focal subject, detailed real-world environment. Keep essential subjects in the central crop-safe area. No text, logos or watermark. Exclude: "+(negativePrompt||"generic abstract technology, random flowchart, unrelated people, text, logo, watermark")+".";
   const result=await runModel(IMAGE_MODEL,{prompt:generationPrompt.slice(0,3000),steps:4});
   const rawImage=decodeImage(result);
   const image=await sharp(rawImage).resize(1024,1792,{fit:"cover",position:"attention"}).jpeg({quality:90,mozjpeg:true}).toBuffer();
   const validation=await validateImage({image,narration,prompt,sequence});
   return {image,validation,attempt};
  }catch(error){lastError=error;if(Number(error?.retryAfterMs)>0)break;}
 }
 throw lastError instanceof Error?lastError:new Error("Scene image generation failed.");
}

export async function ensureSceneAssets({db,job,segments,workerId,logEvent}){
 const {data:idea,error:ideaError}=await db.from("content_ideas").select("channel_workspace_id").eq("id",job.idea_id).eq("owner_id",job.owner_id).maybeSingle();
 if(ideaError||!idea?.channel_workspace_id)throw new Error("Could not resolve the approved idea workspace for scene image generation.");
 const {data:existing,error:readError}=await db.from("scene_asset_jobs").select("*").eq("owner_id",job.owner_id).eq("idea_id",job.idea_id).order("sequence",{ascending:true});
 if(readError)throw new Error("Could not load scene asset jobs: "+readError.message);
 const bySequence=new Map((existing??[]).map(row=>[Number(row.sequence),row]));
 const rows=segments.map((segment,index)=>({
  owner_id:job.owner_id,workspace_id:idea.channel_workspace_id,idea_id:job.idea_id,sequence:index+1,
  prompt:String(segment.visualPrompt??"").trim(),negative_prompt:"generic abstract technology, unrelated objects, random flowchart, text, logos, watermark",
  provider:"cloudflare-workers-ai",status:"queued",attempts:0,max_attempts:3,asset_storage_path:null,asset_url:null,error_message:null,claimed_by:null,lease_expires_at:null,
  metadata:{narration:String(segment.narration??""),cameraMotion:segment.cameraMotion??null,overlayText:segment.onScreenText??null,approvedScriptHash:job.scriptHash,source:"approved_storyboard"}
 }));
 if(rows.some(row=>!row.prompt||!row.metadata.narration))throw new Error("Every approved scene must have both a specific visual prompt and exact narration before image generation.");
 const staleOrMissing=rows.filter(row=>{
  const previous=bySequence.get(row.sequence);
  return !previous||previous.metadata?.approvedScriptHash!==job.scriptHash||previous.metadata?.narration!==row.metadata.narration||previous.prompt!==row.prompt;
 });
 if(staleOrMissing.length){
  const {error}=await db.from("scene_asset_jobs").upsert(staleOrMissing,{onConflict:"owner_id,idea_id,sequence"});
  if(error)throw new Error("Could not create or refresh scene image jobs: "+error.message);
 }
 const {data:all,error:allError}=await db.from("scene_asset_jobs").select("*").eq("owner_id",job.owner_id).eq("idea_id",job.idea_id).order("sequence",{ascending:true});
 if(allError)throw new Error("Could not reload scene image jobs: "+allError.message);
 if((all??[]).length!==segments.length)throw new Error("Scene image job count does not match the approved storyboard.");
 for(const row of all??[]){
  if(row.status==="completed"&&row.asset_storage_path)continue;
  // A previous attempt may already have selected the deterministic fallback.
  // Keep that decision stable for this approved script instead of retrying it.
  if(row.status==="skipped"&&row.metadata?.visualMode==="narration_motion_graphics")continue;
  const segment=segments[Number(row.sequence)-1];
  if(!segment)throw new Error("Unexpected scene image sequence "+row.sequence);
  // New default: do not call diffusion/vision models. The renderer builds
  // deterministic animated motion graphics from the approved narration.
  // Photorealistic image generation is an explicit opt-in experiment only.
  if(process.env.ENABLE_SCENE_IMAGE_GENERATION!=="true"){
   const reason="Optional photorealistic image generation is disabled; using narration-driven motion graphics.";
   const {error:skipError}=await db.from("scene_asset_jobs").update({
    status:"skipped",asset_storage_path:null,asset_url:null,claimed_by:null,lease_expires_at:null,
    error_message:reason,
    metadata:{...(row.metadata??{}),visualMode:"narration_motion_graphics",imageGenerationDisabled:true,skippedAt:new Date().toISOString()},
    updated_at:new Date().toISOString()
   }).eq("id",row.id).neq("status","completed");
   if(skipError)throw new Error("Could not select motion graphics for scene "+row.sequence+": "+skipError.message);
   continue;
  }
  if(row.status==="failed"&&Number(row.attempts??0)>=Number(row.max_attempts??3)){
   const reason=String(row.error_message||"Image generation retry limit exhausted");
   const {error:skipError}=await db.from("scene_asset_jobs").update({
    status:"skipped",asset_storage_path:null,asset_url:null,claimed_by:null,lease_expires_at:null,
    metadata:{...(row.metadata??{}),visualMode:"narration_motion_graphics",imageRejected:true,imageRejectionReason:reason.slice(0,500),skippedAt:new Date().toISOString()},
    updated_at:new Date().toISOString()
   }).eq("id",row.id).eq("status","failed");
   if(skipError)throw new Error("Could not switch exhausted scene "+row.sequence+" to motion graphics: "+skipError.message);
   await logEvent(job,"scene_image_generation_skipped","scene_image_generation","skipped","Scene image retry budget was exhausted; using narration-driven motion graphics.",{sequence:row.sequence,visualMode:"narration_motion_graphics",imageError:reason.slice(0,500)});
   continue;
  }
  if(row.status==="processing"&&row.lease_expires_at&&new Date(row.lease_expires_at).getTime()>Date.now())throw new Error("Scene "+row.sequence+" is currently leased by another worker.");
  let claimQuery=db.from("scene_asset_jobs").update({status:"processing",provider:"cloudflare-workers-ai",claimed_by:workerId,lease_expires_at:new Date(Date.now()+20*60*1000).toISOString(),attempts:Number(row.attempts??0)+1,updated_at:new Date().toISOString(),error_message:null}).eq("id",row.id).eq("status",row.status);
  if(row.status==="processing")claimQuery=claimQuery.lt("lease_expires_at",new Date().toISOString());
  const {data:claimed,error:claimError}=await claimQuery.select("id").maybeSingle();
  if(claimError)throw new Error("Could not claim scene "+row.sequence+": "+claimError.message);
  if(!claimed)throw new Error("Scene "+row.sequence+" is already being generated by another worker.");
  await logEvent(job,"scene_image_generation_started","scene_image_generation","processing","Generating a scene-specific image from the approved narration.",{sequence:row.sequence,provider:"cloudflare-workers-ai",model:IMAGE_MODEL});
  try{
   const prompt=String(row.prompt||segment.visualPrompt),narration=String(row.metadata?.narration||segment.narration);
   const generated=await generateValidatedScene({prompt,negativePrompt:row.negative_prompt,narration,sequence:row.sequence});
   const {error:uploadError}=await db.storage.from("generated-videos").upload(row.asset_storage_path||`${job.owner_id}/${job.idea_id}/scenes/scene-${String(row.sequence).padStart(2,"0")}.jpg`,generated.image,{contentType:"image/jpeg",upsert:true,cacheControl:"3600"});
   if(uploadError)throw new Error("Could not upload generated scene image: "+uploadError.message);
   const storagePath=row.asset_storage_path||`${job.owner_id}/${job.idea_id}/scenes/scene-${String(row.sequence).padStart(2,"0")}.jpg`;
   const {error:updateError}=await db.from("scene_asset_jobs").update({status:"completed",provider:"cloudflare-workers-ai",asset_storage_path:storagePath,claimed_by:null,lease_expires_at:null,error_message:null,metadata:{...(row.metadata??{}),visualValidation:generated.validation,validationAttempts:generated.attempt,model:IMAGE_MODEL,generatedAt:new Date().toISOString()},updated_at:new Date().toISOString()}).eq("id",row.id).eq("claimed_by",workerId);
   if(updateError)throw new Error("Could not save scene image status: "+updateError.message);
   await logEvent(job,"scene_image_generation_completed","scene_image_generation","completed","Scene image generated and passed image-to-narration relevance validation.",{sequence:row.sequence,validationScore:generated.validation.score,model:IMAGE_MODEL});
  }catch(error){
   const message=error instanceof Error?error.message:"Unknown scene image generation error";
   // Diffusion images are optional. A failed or irrelevant image switches to
   // narration-driven animated motion graphics instead of aborting the video.
   const {error:skipError}=await db.from("scene_asset_jobs").update({
    status:"skipped",asset_storage_path:null,asset_url:null,claimed_by:null,lease_expires_at:null,
    error_message:message.slice(0,1000),
    metadata:{...(row.metadata??{}),visualMode:"narration_motion_graphics",imageRejected:true,imageRejectionReason:message.slice(0,500),imageModel:IMAGE_MODEL,skippedAt:new Date().toISOString()},
    updated_at:new Date().toISOString()
   }).eq("id",row.id).eq("claimed_by",workerId);
   if(skipError)throw new Error("Could not switch scene "+row.sequence+" to narration-driven motion graphics: "+skipError.message);
   await logEvent(job,"scene_image_generation_skipped","scene_image_generation","skipped","Photorealistic image was unavailable or failed relevance QA; rendering this scene with narration-driven animated motion graphics instead.",{sequence:row.sequence,visualMode:"narration_motion_graphics",imageError:message.slice(0,700)});
  }
 }
 const {data:verified,error:verifyError}=await db.from("scene_asset_jobs").select("sequence,status,asset_storage_path,metadata").eq("owner_id",job.owner_id).eq("idea_id",job.idea_id).in("status",["completed","skipped"]).order("sequence",{ascending:true});
 if(verifyError||!verified||verified.length!==segments.length||verified.some((row,index)=>Number(row.sequence)!==index+1||(row.status==="completed"&&!row.asset_storage_path)||(row.status==="skipped"&&row.metadata?.visualMode!=="narration_motion_graphics")))throw new Error("Scene visual preparation incomplete: every scene must have either a validated image or a narration-driven motion-graphics plan.");
 return verified;
}
