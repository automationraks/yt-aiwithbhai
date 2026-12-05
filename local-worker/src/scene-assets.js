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

export async function ensureSceneAssets({db,job,segments}){
 if(segments.length!==10)throw new Error("Exactly 10 uploaded scene images are required.");
 // Claimed render rows expose script_hash; the queued payload carries scriptHash.
 // Do not compare manual uploads against an undefined job.scriptHash property.
 const approvedScriptHash=String(job.script_hash??job.payload?.scriptHash??job.scriptHash??"");
 if(!approvedScriptHash)throw new Error("Could not resolve the approved script hash from the claimed render job.");
 const {data:idea,error:ideaError}=await db.from("content_ideas").select("channel_workspace_id").eq("id",job.idea_id).eq("owner_id",job.owner_id).maybeSingle();
 if(ideaError||!idea?.channel_workspace_id)throw new Error("Could not resolve approved idea workspace.");
 const {data:existing,error:readError}=await db.from("scene_asset_jobs").select("*").eq("owner_id",job.owner_id).eq("idea_id",job.idea_id).order("sequence",{ascending:true});
 if(readError)throw new Error("Could not load scene uploads: "+readError.message);
 const bySequence=new Map((existing??[]).map(row=>[Number(row.sequence),row]));
 const missing=segments.map((segment,index)=>({owner_id:job.owner_id,workspace_id:idea.channel_workspace_id,idea_id:job.idea_id,sequence:index+1,prompt:String(segment.visualPrompt??""),negative_prompt:"",provider:"pending",status:"queued",asset_storage_path:null,asset_url:null,error_message:null,metadata:{narration:String(segment.narration??""),approvedScriptHash}})).filter(row=>!bySequence.has(row.sequence));
 if(missing.length){const {error}=await db.from("scene_asset_jobs").upsert(missing,{onConflict:"owner_id,idea_id,sequence"});if(error)throw new Error("Could not initialize scene upload slots: "+error.message);}
 const {data:all,error}=await db.from("scene_asset_jobs").select("sequence,status,asset_storage_path,metadata").eq("owner_id",job.owner_id).eq("idea_id",job.idea_id).order("sequence",{ascending:true});
 if(error)throw new Error("Could not verify scene uploads: "+error.message);
 const valid=(all??[]).length===10&&(all??[]).every((row,index)=>Number(row.sequence)===index+1&&row.status==="completed"&&!!row.asset_storage_path&&row.metadata?.approvedScriptHash===approvedScriptHash);
 if(!valid){const count=(all??[]).filter(row=>row.status==="completed"&&row.asset_storage_path&&row.metadata?.approvedScriptHash===approvedScriptHash).length;throw new Error("Render blocked: "+count+"/10 approved scene images uploaded. Upload all 10 before rendering.");}
 return all;
}
