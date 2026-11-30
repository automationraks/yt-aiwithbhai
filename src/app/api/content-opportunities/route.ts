import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
import { generateResearchJson } from "@/lib/ai/research";
import { logWorkflowEvent } from "@/lib/workflow-events";
import { getActiveWorkspace } from "@/lib/workspaces/context";
export const runtime="nodejs";export const dynamic="force-dynamic";
type OpportunityVideoRef={videoId:string;title:string;description:string;publishedAt:string|null;views:number|null;url:string;channel:string;channelUrl:string|null;platform:"youtube"};
type OpportunityInstagramRef={mediaId:string;username:string;title:string;caption:string;url:string;publishedAt:string|null;mediaType:string|null;productType:string|null;likes:number|null;comments:number|null;platform:"instagram"};
const system = `You are a senior short-form documentary director, technical storyteller and visual production designer for AIWithBh@i. Audience: software engineers, architects and IT professionals. Focus on practical AI system design, LLM architecture, RAG, agents, model serving, production reliability, security, evaluation and enterprise use cases across retail, healthcare, airlines, banking, finance and logistics. Return JSON only: {ideas:[{title,hook,industry,topic,format,language,audience,problem,architectureAngle,outline:[...],differentiation,whyNow,opportunityScore,sourceVideoIds:[...],sourceInstagramIds:[...],scriptPackage:{complexity,estimatedDurationSeconds,script,voiceover,scenes:[{startSeconds,endSeconds,narration,visualPrompt,cameraMotion,onScreenText,audioDirection,visualType,transition}] ,instagramCaption,hashtags,youtubeTitle,youtubeDescription,videoStyle}}]}. Generate 6-10 original ideas, each citing at least one supplied YouTube video or Instagram post when relevant. Use only supplied IDs and never invent reference links or facts. Do not copy competitor titles. Prefer case-study-first scenario explainers with specific business context, real consequences, trade-offs and a clear payoff. Avoid generic news and shallow listicles.

NARRATION: Produce one natural Indian English voiceover of 30-60 seconds. Start with a compelling 1-2 second hook, explain one clear story, and end with a concise takeaway/CTA. The narration must be coherent when read aloud. Keep technical claims accurate and avoid unsupported statistics.

VISUAL STORYBOARD: The audio is NOT a slideshow narration over one diagram. Build a fast-paced, visually varied mini-documentary in sequential scenes of exactly 3 seconds each, except the final remainder, with continuous time coverage from 0 to estimatedDurationSeconds and no gaps/overlaps. This renderer cuts the video into three-second clips, so do not create shorter or overlapping scenes. Each scene must map to the exact words spoken during its time window. The scene narration must be the verbatim contiguous excerpt from voiceover for that time range; do not paraphrase or invent extra spoken words. Every scene must have a specific visual concept that literally depicts its narration: named objects, people/roles, environments, devices, data, UI states, system behavior or physical actions. Do not use generic labels like "AI technology background", "futuristic network", "flowchart", or "technical visual".

VISUAL VARIETY: Consecutive scenes must use different visual compositions and preferably different visual types. Mix cinematic real-world establishing shots, close-up object/product shots, human/operator moments, realistic software UI or terminal screens, animated data moving through a system, server/GPU/datacenter shots, before-vs-after comparisons, dashboards/charts, and simple explanatory diagrams only when a diagram genuinely clarifies that specific spoken sentence. Do not use a flowchart as the default visual. Do not repeat the same static composition across scenes. Show the actual scenario (e.g. a shopper searching, a product image being embedded, candidate results appearing, a reranker changing the order, a latency chart improving), not the same generic boxes with new labels.

For EVERY scene provide:
- startSeconds and endSeconds: accurate contiguous timeline, total duration equals voiceover duration.
- narration: exact voiceover excerpt spoken during this scene.
- visualPrompt: detailed, standalone image/video direction specifying subject, setting, action, composition, camera angle, lighting, visual style and relevant props/UI. It must be different from adjacent scenes and directly match the narration.
- visualType: choose one of cinematic, closeup, human, product_ui, terminal, datacenter, dashboard, data_animation, comparison, diagram.
- cameraMotion: explicit motion such as dolly-in, tracking shot, rack focus, orbit, pan, parallax, animated reveal or split-screen wipe. Avoid "slow push-in" repeated.
- onScreenText: one short, readable headline or key phrase, not a paragraph. Never rely on text baked into generated imagery.
- audioDirection: sound design cues only; narration is synthesized separately and must remain unchanged.
- transition: specify a purposeful cut, match cut, whip pan, wipe or cross-dissolve.

VISUAL QUALITY: Premium technology documentary, cinematic lighting, strong depth, meaningful foreground/background, crisp detail, clear focal subject, controlled color palette, vertical 9:16 framing. Avoid a full-screen static flowchart, repeated cards, empty abstract gradients, illegible UI, decorative code unrelated to the spoken words, logos, watermarks, copyrighted characters and text-heavy screens. Use diagrams sparingly (maximum one scene per video, unless the story truly requires more). Ensure every visual tells the viewer something new. The complete video should feel like a sequence of connected shots from a professionally edited documentary, not a presentation deck.

Return all required fields. Generate scene descriptions that the renderer can interpret directly; do not assume it will invent additional visual detail.`;

export async function GET(request:Request){
 const s=await createSupabaseServerClient();if(!s)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user},error:a}=await s.auth.getUser();if(a||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 // Historical opportunities must remain visible even when their source channels/posts
 // are later removed from the active shortlist or refreshed out of the current source set.
 const ws=await getActiveWorkspace(s,user.id);if(!ws)return NextResponse.json({ideas:[],activeWorkspace:null});
 if(new URL(request.url).searchParams.get("allApproved")==="true"){
  const approved: Array<{id:string;title:string;status:string;video_production_status:string|null}>=[];
  for(let from=0;from<10000;from+=500){
   const {data,error}=await s.from("content_ideas").select("id,title,status,video_production_status").eq("owner_id",user.id).eq("channel_workspace_id",ws.id).eq("status","approved").is("deleted_at",null).order("created_at",{ascending:true}).range(from,from+499);
   if(error)return NextResponse.json({error:"Could not load all approved ideas.",details:error.message},{status:500});
   approved.push(...(data??[]));if(!data||data.length<500)break;
  }
  return NextResponse.json({ideas:approved,activeWorkspace:ws});
 }
 const {data,error}=await s.from("content_ideas").select("*").eq("owner_id",user.id).eq("channel_workspace_id",ws.id).is("deleted_at",null).order("created_at",{ascending:false}).limit(100);
 if(error)return NextResponse.json({error:"Could not load content opportunities.",details:error.message},{status:500});
 return NextResponse.json({ideas:data??[],activeWorkspace:ws});
}
export async function POST(){
 const s=await createSupabaseServerClient();if(!s)return NextResponse.json({error:"Supabase is not configured."},{status:503});const {data:{user},error:a}=await s.auth.getUser();if(a||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 const ws=await getActiveWorkspace(s,user.id);if(!ws)return NextResponse.json({error:"Create a workspace first."},{status:409});
 const {data:control}=await s.from("operations_controls").select("enabled").eq("owner_id",user.id).eq("control_key","content_generation").maybeSingle();if(control?.enabled===false)return NextResponse.json({error:"Content generation is paused in Automation Control."},{status:423});
 const {data:channels,error:ce}=await s.from("competitors").select("id,channel_title,channel_url").eq("owner_id",user.id).eq("is_active",true).eq("ai_production_status","qualified").limit(100);if(ce)return NextResponse.json({error:"Could not load shortlisted channels.",details:ce.message},{status:500});const ids=(channels??[]).map(x=>x.id);
 const {data:rows,error:ve}=ids.length?await s.from("videos").select("youtube_video_id,title,description,published_at,view_count,video_url,competitor_id").in("competitor_id",ids).eq("is_niche_relevant",true).order("published_at",{ascending:false}).limit(100):{data:[],error:null};if(ve)return NextResponse.json({error:"Could not load reference videos.",details:ve.message},{status:500});
 const cmap=new Map((channels??[]).map(x=>[x.id,x]));const videoMap=new Map<string,OpportunityVideoRef>();for(const v of rows??[])videoMap.set(v.youtube_video_id,{videoId:v.youtube_video_id,title:v.title,description:(v.description??"").slice(0,700),publishedAt:v.published_at,views:v.view_count===null?null:Number(v.view_count),url:v.video_url??("https://www.youtube.com/watch?v="+v.youtube_video_id),channel:cmap.get(v.competitor_id)?.channel_title??"Shortlisted channel",channelUrl:cmap.get(v.competitor_id)?.channel_url??null,platform:"youtube"});
 const {data:shortlists,error:shortlistError}=await s.from("video_shortlists").select("social_video_id,source_feature").eq("owner_id",user.id).order("shortlisted_at",{ascending:false}).limit(500);if(shortlistError)return NextResponse.json({error:"Could not load Video Explorer shortlists.",details:shortlistError.message},{status:500});
 const socialIds=(shortlists??[]).map(x=>x.social_video_id);const {data:socialVideos,error:socialError}=socialIds.length?await s.from("social_videos").select("*").eq("owner_id",user.id).in("id",socialIds):{data:[],error:null};if(socialError)return NextResponse.json({error:"Could not load unified shortlisted videos.",details:socialError.message},{status:500});
 for(const v of socialVideos??[]){if(v.platform==="youtube"&&!videoMap.has(v.external_video_id))videoMap.set(v.external_video_id,{videoId:v.external_video_id,title:v.title,description:(v.description??"").slice(0,700),publishedAt:v.published_at,views:v.view_count===null?null:Number(v.view_count),url:v.permalink,channel:v.source_channel_name??"Shortlisted YouTube channel",channelUrl:v.source_channel_url,platform:"youtube"});}
 const videos=[...videoMap.values()];
 const {data:connection}=await s.from("instagram_connections").select("instagram_username").eq("owner_id",user.id).maybeSingle();
 const {data:trackedInstagram,error:trackedError}=await s.from("manual_tracked_channels").select("url").eq("owner_id",user.id).eq("platform","instagram").eq("is_active",true);
 if(trackedError)return NextResponse.json({error:"Could not load active Instagram shortlist.",details:trackedError.message},{status:500});
 const activeHandles=new Set<string>([
   ...(connection?.instagram_username?[connection.instagram_username.toLowerCase()]:[]),
   ...(trackedInstagram??[]).map(row=>{try{return new URL(row.url).pathname.split("/").filter(Boolean)[0]?.replace(/^@/,"").toLowerCase()??"";}catch{return "";}}),
 ].filter(Boolean));
 const {data:instagramRows,error:instagramError}=activeHandles.size
   ? await s.from("instagram_content_sources").select("instagram_media_id,source_username,source_name,permalink,caption,timestamp,media_type,media_product_type,like_count,comments_count").eq("owner_id",user.id).in("source_username",[...activeHandles]).order("timestamp",{ascending:false}).limit(80)
   : {data:[],error:null};
 if(instagramError)return NextResponse.json({error:"Could not load Instagram research posts.",details:instagramError.message},{status:500});
 const instagramMap=new Map<string,OpportunityInstagramRef>();for(const post of instagramRows??[])instagramMap.set(post.instagram_media_id,{mediaId:post.instagram_media_id,username:post.source_username,title:(post.caption??"").slice(0,180)||("Instagram "+(post.media_product_type??post.media_type??"post")+" by @"+post.source_username),caption:(post.caption??"").slice(0,900),url:post.permalink,publishedAt:post.timestamp,mediaType:post.media_type,productType:post.media_product_type,likes:post.like_count===null?null:Number(post.like_count),comments:post.comments_count===null?null:Number(post.comments_count),platform:"instagram"});
 for(const v of socialVideos??[])if(v.platform==="instagram")instagramMap.set(v.external_video_id,{mediaId:v.external_video_id,username:v.source_channel_name??"creator",title:v.title,caption:(v.description??"").slice(0,900),url:v.permalink,publishedAt:v.published_at,mediaType:"VIDEO",productType:"REELS",likes:v.like_count===null?null:Number(v.like_count),comments:v.comment_count===null?null:Number(v.comment_count),platform:"instagram"});
 const instagramPosts=[...instagramMap.values()];
 const {data:trends}=await s.from("architecture_trends").select("title,industry,pattern,business_problem,architecture_flow,evidence_note").eq("owner_id",user.id).order("updated_at",{ascending:false}).limit(30);const {data:existing}=await s.from("content_ideas").select("title").eq("owner_id",user.id).eq("channel_workspace_id",ws.id).limit(100);
 try{const result=await generateResearchJson(system,JSON.stringify({channel:"AIWithBh@i",targetAudience:"IT professionals and software engineers",architectureTrends:trends??[],shortlistedChannels:channels,shortlistedChannelVideos:videos,instagramShortlistPosts:instagramPosts,avoidRepeating:(existing??[]).map(x=>x.title)}));const raw=result.data as {ideas?:Array<Record<string,unknown>>};const valid=new Set(videos.map(v=>v.videoId));const validInstagram=new Set(instagramPosts.map(post=>post.mediaId));
 const ideas=(Array.isArray(raw.ideas)?raw.ideas:[]).slice(0,10).map(item=>{
   const sourceIds=Array.isArray(item.sourceVideoIds)?[...new Set(item.sourceVideoIds.filter((id):id is string=>typeof id==="string"&&valid.has(id)))]:[];
   const sourceInstagramIds=Array.isArray(item.sourceInstagramIds)?[...new Set(item.sourceInstagramIds.filter((id):id is string=>typeof id==="string"&&validInstagram.has(id)))]:[];
   const references=[
     ...videos.filter(v=>sourceIds.includes(v.videoId)).map(v=>({...v,platform:"youtube"})),
     ...instagramPosts.filter(post=>sourceInstagramIds.includes(post.mediaId)).map(post=>({platform:"instagram",mediaId:post.mediaId,title:post.title,channel:"@"+post.username,username:post.username,url:post.url,publishedAt:post.publishedAt,views:null,caption:post.caption,mediaType:post.mediaType,likes:post.likes,comments:post.comments})),
   ];
   const title=String(item.title??"").trim().slice(0,220);const key=title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,180);
   const pkg=(item.scriptPackage&&typeof item.scriptPackage==="object"?item.scriptPackage:{}) as Record<string,unknown>;
   const complexity=pkg.complexity==="complex"?"complex":pkg.complexity==="medium"?"medium":"simple";
   const fallbackDuration=complexity==="complex"?55:complexity==="medium"?45:35;
   const requestedDuration=Number(pkg.estimatedDurationSeconds);
   const duration=Number.isFinite(requestedDuration)?Math.max(30,Math.min(60,Math.round(requestedDuration))):Math.max(30,Math.min(60,fallbackDuration));
   const voiceover=String(pkg.voiceover??pkg.script??"");const narrationWords=voiceover.split(/\s+/).filter(Boolean);
   const rawScenes=Array.isArray(pkg.scenes)?pkg.scenes:[];const scenes=Array.from({length:Math.ceil(duration/3)},(_,index)=>{const startSeconds=index*3,endSeconds=Math.min(duration,(index+1)*3);const scene=rawScenes.find((item:Record<string,unknown>)=>Number(item.endSeconds)>startSeconds&&Number(item.startSeconds)<endSeconds) as Record<string,unknown>|undefined;const from=Math.floor(index*narrationWords.length/Math.ceil(duration/3)),to=Math.floor((index+1)*narrationWords.length/Math.ceil(duration/3));return {startSeconds,endSeconds,narration:String(scene?.narration??narrationWords.slice(from,to).join(" ")),visualPrompt:String(scene?.visualPrompt??"Realistic, technically accurate visual illustrating this narration frame"),onScreenText:String(scene?.onScreenText??""),cameraMotion:String(scene?.cameraMotion??"Slow push-in with subtle parallax"),audioDirection:String(scene?.audioDirection??"Indian English voiceover, clear pronunciation, subtle sound design")};});const scriptPackage={complexity,estimatedDurationSeconds:duration,script:String(pkg.script??""),voiceover,scenes,instagramCaption:String(pkg.instagramCaption??""),hashtags:Array.isArray(pkg.hashtags)?pkg.hashtags.filter((x):x is string=>typeof x==="string").slice(0,15):[],youtubeTitle:String(pkg.youtubeTitle??title),youtubeDescription:String(pkg.youtubeDescription??""),videoStyle:String(pkg.videoStyle??"Vertical 9:16, clean technical motion graphics, readable subtitles, crisp HD visuals")};
   return {owner_id:user.id,channel_workspace_id:ws.id,title,hook:String(item.hook??"").slice(0,700),outline:Array.isArray(item.outline)?item.outline.slice(0,12):[],format:"short",language:"en-IN",topic:String(item.topic??item.industry??"AI system design").slice(0,180),opportunity_score:Math.max(0,Math.min(100,Number(item.opportunityScore)||0)),source_video_ids:sourceIds,source_references:references,idea_key:key,status:"idea",script_package:scriptPackage,target_duration_seconds:duration,video_production_status:"not_started"};
 }).filter(x=>x.title&&(x.source_video_ids.length>0||x.source_references.some(ref=>ref.platform==="instagram"))&&x.idea_key&&x.script_package.script.trim().length>0&&x.script_package.scenes.length===Math.ceil(x.target_duration_seconds/3));
 if(!videos.length&&!instagramPosts.length)return NextResponse.json({error:"Video Explorer has no shortlisted videos yet. Add YouTube or Instagram videos to its shortlist first."},{status:409});if(!ideas.length)return NextResponse.json({error:"AI did not produce ideas with valid shortlisted-video references. Refresh competitor videos and retry."},{status:502});const {data:saved,error}=await s.from("content_ideas").upsert(ideas,{onConflict:"owner_id,idea_key",ignoreDuplicates:true}).select("*");if(error)return NextResponse.json({error:"Could not save opportunities. Apply the research migration first.",details:error.message},{status:500});const {data:all}=await s.from("content_ideas").select("*").eq("owner_id",user.id).eq("channel_workspace_id",ws.id).order("created_at",{ascending:false}).limit(100);const visibleIdeas=(all??[]).filter(idea=>(Array.isArray(idea.source_video_ids)&&idea.source_video_ids.some((id:string)=>valid.has(id)))||(Array.isArray(idea.source_references)&&idea.source_references.some((ref:{platform?:string;mediaId?:string})=>ref.platform==="instagram"&&typeof ref.mediaId==="string"&&validInstagram.has(ref.mediaId)))).slice(0,60);await s.from("ai_usage_logs").insert({owner_id:user.id,task:"content_opportunities_generation",provider:result.provider,model:result.model,input_tokens:result.usage.inputTokens,output_tokens:result.usage.outputTokens,total_tokens:result.usage.totalTokens,estimated_cost_usd:result.usage.estimatedCostUsd,cost_is_estimate:true,fallback_used:result.fallbackUsed,duration_ms:result.usage.durationMs,metadata:{generated:ideas.length,newlySaved:saved?.length??0}});await logWorkflowEvent({ownerId:user.id,workflow:"idea_generation",eventKey:"generation_completed",stage:"generation_completed",status:"completed",message:"Manual content-opportunity research generated video idea packages.",metadata:{generated:ideas.length,newlySaved:saved?.length??0,provider:result.provider,model:result.model,fallbackUsed:result.fallbackUsed,inputTokens:result.usage.inputTokens,outputTokens:result.usage.outputTokens,totalTokens:result.usage.totalTokens,estimatedCostUsd:result.usage.estimatedCostUsd,costIsEstimate:true,youtubeSources:videos.length,instagramSources:instagramPosts.length}});return NextResponse.json({ideas:visibleIdeas.length?visibleIdeas:saved??[],generated:ideas.length,newlySaved:saved?.length??0,provider:result.provider,fallbackUsed:result.fallbackUsed,referenceVideosUsed:videos.length,instagramPostsUsed:instagramPosts.length});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Opportunity generation failed."},{status:502});}
}
export async function PATCH(request:Request){
 const s=await createSupabaseServerClient();
 if(!s)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user},error:a}=await s.auth.getUser();
 if(a||!user)return NextResponse.json({error:"Unauthorized."},{status:401});
 let body:{id?:unknown;status?:unknown;action?:unknown;comments?:unknown;editedNarration?:unknown};
 try{body=await request.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 const action=String(body.action??"");
 if(typeof body.id!=="string")return NextResponse.json({error:"Provide an idea id."},{status:400});
 if(action==="decline"){const{data:idea,error:readError}=await s.from("content_ideas").select("id,video_production_status").eq("id",body.id).eq("owner_id",user.id).maybeSingle();if(readError||!idea)return NextResponse.json({error:"Idea not found."},{status:404});if(idea.video_production_status==="processing")return NextResponse.json({error:"This video is actively rendering. Wait for the render to finish before declining it."},{status:409});const {error:deleteError}=await s.from("content_ideas").delete().eq("id",body.id).eq("owner_id",user.id);if(deleteError)return NextResponse.json({error:"Could not delete this idea.",details:deleteError.message},{status:500});await logWorkflowEvent({ownerId:user.id,workflow:"idea_generation",eventKey:"idea_deleted",stage:"declined",status:"completed",message:"Owner declined and permanently deleted a content idea.",metadata:{ideaId:body.id}});return NextResponse.json({ok:true,deleted:true});}
 if(action==="regenerate"){
  const {data:idea,error}=await s.from("content_ideas").select("*").eq("id",body.id).eq("owner_id",user.id).is("deleted_at",null).maybeSingle();
  if(error||!idea)return NextResponse.json({error:"Idea not found.",details:error?.message},{status:404});
  if(idea.status==="published")return NextResponse.json({error:"Published content cannot be regenerated."},{status:409});
  if(String(idea.video_production_status)==="processing")return NextResponse.json({error:"A video render is actively processing. Wait for it to finish before regenerating."},{status:409});
  const comments=String(body.comments??"").trim().slice(0,2000);
  if(!comments)return NextResponse.json({error:"Regeneration instructions are required."},{status:400});
  try{
   const system=`You are the senior editorial strategist, technical fact-checker, short-form documentary writer and visual director for AIWithBh@i. Audience: software engineers, architects and IT professionals. Return JSON only with title, hook, outline, topic and scriptPackage. scriptPackage must include complexity, estimatedDurationSeconds, script, voiceover, scenes, instagramCaption, hashtags, youtubeTitle, youtubeDescription, videoStyle.
Create a genuinely new and improved editorial treatment of the same underlying topic, not a paraphrase. Preserve useful source evidence. Do not invent facts, statistics or customer stories. Use natural Indian English, 30-60 seconds, strong hook, concrete scenario, clear technical explanation, one trade-off and memorable takeaway. Script and voiceover must contain exactly the same spoken words.
VISUAL TIMING IS STRICT: Create one scene for every 3-second interval of the narration, with the final scene shortened to the remaining duration. For a 45-second narration, return exactly 15 scenes. For 42 seconds, exactly 14. Every scene has startSeconds, endSeconds, narration, visualPrompt, visualType, cameraMotion, onScreenText, audioDirection and transition. Scenes must cover the full timeline without gaps or overlap. Narration must be the exact consecutive words spoken in that interval, in order. Each scene must show a different shot and a specific action matching those exact spoken words. Do not use the same visual type or camera composition in adjacent scenes. Alternate cinematic real-world shots, close-up objects, human operators, realistic software UI, terminal/code, datacenters, dashboards, animated data, comparison shots and diagrams only when needed. Never use generic AI backgrounds, repeated cards or static slides. Every visualPrompt must independently describe subject, action, setting, framing, lighting and focal point. cameraMotion must be explicit and vary between adjacent scenes. Premium technology documentary, vertical 9:16.`;
   const regenerationInput={brand:"AIWithBh@i",title:idea.title,hook:idea.hook,topic:idea.topic,outline:idea.outline,industry:idea.industry,problem:idea.problem,architectureAngle:idea.architecture_angle,sourceReferences:idea.source_references,existingScriptPackage:idea.script_package,ownerInstructions:comments,optionalOwnerEditedNarration:typeof body.editedNarration==="string"?body.editedNarration.slice(0,5000):""};
   let generated:Awaited<ReturnType<typeof generateResearchJson>>;
   try{generated=await generateResearchJson(system,JSON.stringify(regenerationInput));}
   catch(firstError){
    const compact=`Return valid JSON only. Create a fresh 42-second Indian-English tech documentary short about the supplied topic. JSON keys: title,hook,outline,topic,scriptPackage. scriptPackage keys: complexity,estimatedDurationSeconds (42),script,voiceover,scenes,instagramCaption,hashtags,youtubeTitle,youtubeDescription,videoStyle. Script and voiceover identical. Return exactly 14 scenes, each 3 seconds, with startSeconds,endSeconds,narration,visualPrompt,visualType,cameraMotion,onScreenText,audioDirection,transition. Every scene must depict its own exact voiceover excerpt, with a distinct shot/composition from adjacent scenes. No unsupported facts.`;
    try{generated=await generateResearchJson(compact,JSON.stringify(regenerationInput));}
    catch(retryError){throw new Error("Content generation failed after retry: "+(retryError instanceof Error?retryError.message:"unknown AI error"));}
   }
   const pkg=generated.data as Record<string,unknown>;const rawPkg=(pkg.scriptPackage&&typeof pkg.scriptPackage==="object"?pkg.scriptPackage:{}) as Record<string,unknown>;
   const voiceover=String(rawPkg.voiceover??rawPkg.script??"").trim();
   if(voiceover.length<80)return NextResponse.json({error:"AI returned an incomplete narration. No changes were saved."},{status:502});
   const duration=Math.max(30,Math.min(60,Math.round(Number(rawPkg.estimatedDurationSeconds)||Number(idea.target_duration_seconds)||42)));
   const words=voiceover.split(/\\s+/).filter(Boolean);const count=Math.ceil(duration/3);
   let rawScenes=Array.isArray(rawPkg.scenes)?rawPkg.scenes as Array<Record<string,unknown>>:[];
   const validScenes=rawScenes.length>=count&&rawScenes.slice(0,count).every(scene=>String(scene.visualPrompt??"").trim()&&String(scene.cameraMotion??"").trim());
   if(!validScenes){
    const storyboardPrompt=`Return JSON only with a scenes array containing exactly ${count} objects for a ${duration}-second vertical 9:16 documentary. Each object: startSeconds,endSeconds,narration,visualPrompt,visualType,cameraMotion,onScreenText,audioDirection,transition. Each scene is exactly 3 seconds except the final remainder. The narration must be verbatim consecutive words from the supplied voiceover, in exact order, with no missing or duplicated words. Every visual must be a distinct, concrete shot directly illustrating its narration. Change shot type, subject framing and camera movement every scene. Avoid generic slides and repeated diagrams.`;
    const repaired=await generateResearchJson(storyboardPrompt,JSON.stringify({voiceover,durationSeconds:duration,requiredSceneCount:count,topic:idea.topic}));
    const repairData=repaired.data as Record<string,unknown>;
    rawScenes=Array.isArray(repairData.scenes)?repairData.scenes as Array<Record<string,unknown>>:[];
    if(rawScenes.length<count||rawScenes.slice(0,count).some(scene=>!String(scene.visualPrompt??"").trim()||!String(scene.cameraMotion??"").trim()))return NextResponse.json({error:"AI could not create "+count+" complete three-second visual scenes after retry. No changes were saved."},{status:502});
    generated={...generated,provider:repaired.provider,model:repaired.model,fallbackUsed:generated.fallbackUsed||repaired.fallbackUsed,usage:{inputTokens:generated.usage.inputTokens+repaired.usage.inputTokens,outputTokens:generated.usage.outputTokens+repaired.usage.outputTokens,totalTokens:generated.usage.totalTokens+repaired.usage.totalTokens,estimatedCostUsd:generated.usage.estimatedCostUsd+repaired.usage.estimatedCostUsd,costIsEstimate:true,durationMs:generated.usage.durationMs+repaired.usage.durationMs}};
   }
   const scenes=Array.from({length:count},(_,i)=>{
    const startSeconds=i*3,endSeconds=Math.min(duration,(i+1)*3),src=rawScenes[i]??{};
    const from=Math.floor(i*words.length/count),to=Math.floor((i+1)*words.length/count);
    return {startSeconds,endSeconds,narration:words.slice(from,to).join(" "),visualPrompt:String(src.visualPrompt??""),visualType:String(src.visualType??"cinematic"),cameraMotion:String(src.cameraMotion??""),onScreenText:String(src.onScreenText??""),audioDirection:String(src.audioDirection??""),transition:String(src.transition??"cut")};
   });
   if(scenes.some(scene=>!scene.visualPrompt.trim()||!scene.cameraMotion.trim()))return NextResponse.json({error:"AI returned incomplete three-second scene directions. No changes were saved."},{status:502});
   const script_package={complexity:String(rawPkg.complexity??"medium"),estimatedDurationSeconds:duration,script:String(rawPkg.script??voiceover),voiceover,scenes,_revisionMetadata:{title:String(pkg.title??idea.title).slice(0,220),hook:String(pkg.hook??idea.hook).slice(0,700),outline:Array.isArray(pkg.outline)?pkg.outline.slice(0,12):idea.outline,topic:String(pkg.topic??idea.topic).slice(0,180)},instagramCaption:String(rawPkg.instagramCaption??""),hashtags:Array.isArray(rawPkg.hashtags)?rawPkg.hashtags.filter((x):x is string=>typeof x==="string").slice(0,15):[],youtubeTitle:String(rawPkg.youtubeTitle??pkg.title??idea.title),youtubeDescription:String(rawPkg.youtubeDescription??""),videoStyle:String(rawPkg.videoStyle??"Premium technology documentary, vertical 9:16")};
   // Preserve the previous finished MP4 before the revision clears the active preview pointer.
   let archivedVideoPath:string|null=null;
   const oldVideoPath=typeof idea.video_storage_path==="string"&&idea.video_storage_path?idea.video_storage_path:(["ready","review_required"].includes(String(idea.video_production_status))?user.id+"/"+idea.id+"/final.mp4":null);
   if(oldVideoPath){
    const candidate=user.id+"/"+idea.id+"/revisions/archive-"+Date.now()+"-"+crypto.randomUUID()+".mp4";
    // Storage copy is an administrative preservation operation. The request-scoped
    // Supabase client is subject to user Storage RLS and may not be allowed to create
    // objects under the revisions/ prefix, even when the user owns the source video.
    const storageAdmin=createSupabaseAdminClient();
    const sourceFolder=oldVideoPath.split("/").slice(0,-1).join("/");
    const sourceFilename=oldVideoPath.split("/").pop()??"";
    const {data:sourceObjects,error:sourceCheckError}=await storageAdmin.storage.from("generated-videos").list(sourceFolder,{search:sourceFilename,limit:10});
    if(sourceCheckError){
      return NextResponse.json({error:"Could not verify whether the existing video is available; regeneration was not applied.",details:sourceCheckError.message,sourcePath:oldVideoPath,bucket:"generated-videos"},{status:500});
    }
    const sourceExists=!!sourceObjects?.some(object=>object.name===sourceFilename);
    // A missing MP4 is not an archival failure. There is nothing to preserve,
    // so continue with the content revision and leave archivedVideoPath null.
    if(sourceExists){
      const {error:copyError}=await storageAdmin.storage.from("generated-videos").copy(oldVideoPath,candidate);
      if(!copyError)archivedVideoPath=candidate;
      else return NextResponse.json({error:"The existing video is present but could not be archived; regeneration was not applied.",details:copyError.message,sourceObjectExists:true,sourcePath:oldVideoPath,bucket:"generated-videos"},{status:500});
    }
   }
   const {data:revision,error:revisionError}=await s.rpc("save_content_idea_script_revision",{p_idea_id:idea.id,p_script_package:script_package,p_target_duration_seconds:duration});
   if(revisionError)return NextResponse.json({error:revisionError.message},{status:409});
   if(archivedVideoPath&&Number(revision?.version)>0){
    await s.from("content_idea_script_revisions").update({archived_video_storage_path:archivedVideoPath}).eq("owner_id",user.id).eq("idea_id",idea.id).eq("version",Number(revision.version));
   }
   const {data:updated,error:updateError}=await s.from("content_ideas").select("*").eq("id",idea.id).eq("owner_id",user.id).single();
   if(updateError)return NextResponse.json({error:updateError.message},{status:500});
   await s.from("ai_usage_logs").insert({owner_id:user.id,idea_id:idea.id,task:"content_idea_regeneration",provider:generated.provider,model:generated.model,input_tokens:generated.usage.inputTokens,output_tokens:generated.usage.outputTokens,total_tokens:generated.usage.totalTokens,estimated_cost_usd:generated.usage.estimatedCostUsd,cost_is_estimate:true,fallback_used:generated.fallbackUsed,duration_ms:generated.usage.durationMs,metadata:{comments,revision:Number(revision?.version)||null,archivedVideo:!!archivedVideoPath}});
   await logWorkflowEvent({ownerId:user.id,ideaId:idea.id,workflow:"idea_generation",eventKey:"idea_regenerated",stage:"regenerated",status:"completed",message:"Content regenerated using the latest editorial and visual-storytelling instructions; approval is required again.",metadata:{provider:generated.provider,model:generated.model,revision:Number(revision?.version)||null,archivedVideo:!!archivedVideoPath}});
   return NextResponse.json({idea:updated,provider:generated.provider,model:generated.model,revision:Number(revision?.version)||null});
  }catch(e){return NextResponse.json({error:e instanceof Error?e.message:"Regeneration failed."},{status:502});}
 }
 const allowed=["idea","planned","approved","producing","published","rejected"];
 if(typeof body.status!=="string"||!allowed.includes(body.status))return NextResponse.json({error:"Provide a valid status or action."},{status:400});
 const {data:existing,error:readError}=await s.from("content_ideas").select("*").eq("id",body.id).eq("owner_id",user.id).maybeSingle();
 if(readError)return NextResponse.json({error:"Could not load idea.",details:readError.message},{status:500});
 if(!existing)return NextResponse.json({error:"Idea not found."},{status:404});
 if(body.status==="approved"){
   if(["queued","processing","ready"].includes(String(existing.video_production_status)))
     return NextResponse.json({error:"This idea has already been approved or queued."},{status:409});
   const appUrl=process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
   if(!appUrl)return NextResponse.json({error:"NEXT_PUBLIC_APP_URL is required for the production callback. Configure it in Vercel and redeploy."},{status:503});
   let parsedAppUrl:URL;
   try{
     parsedAppUrl=new URL(appUrl);
   }catch{
     return NextResponse.json({error:"NEXT_PUBLIC_APP_URL must be a valid absolute URL."},{status:503});
   }
   if(!["https:","http:"].includes(parsedAppUrl.protocol))
     return NextResponse.json({error:"NEXT_PUBLIC_APP_URL must use HTTP or HTTPS."},{status:503});
   if(process.env.VERCEL_ENV==="production"&&(parsedAppUrl.protocol!=="https:"||["localhost","127.0.0.1","::1"].includes(parsedAppUrl.hostname)))
     return NextResponse.json({error:"Production callback URL must be a public HTTPS URL, not localhost."},{status:503});
   const queueSecret=process.env.RENDER_WORKER_SECRET||process.env.N8N_WEBHOOK_SECRET;
   const approvedScript=String(existing.script_package?.voiceover||existing.script_package?.script||"").trim();
   if(!approvedScript)return NextResponse.json({error:"This idea has no approved narration. Regenerate its script package before approval."},{status:422});
   if(!queueSecret)return NextResponse.json({error:"Video queue authentication is not configured. Add RENDER_WORKER_SECRET in Vercel (N8N_WEBHOOK_SECRET remains supported for backward compatibility)."},{status:503});
   const {createHash}=await import("node:crypto");
   const scriptHash=createHash("sha256").update(approvedScript,"utf8").digest("hex");
   const duration=Math.max(30,Math.min(60,Number(existing.target_duration_seconds)||45));
   const words=approvedScript.split(/\s+/).filter(Boolean);
   const segmentCount=Math.ceil(duration/3);
   const scenes=Array.isArray(existing.script_package?.scenes)?existing.script_package.scenes:[];
   const segments=Array.from({length:segmentCount},(_,index)=>{
     const startSeconds=index*3;
     const endSeconds=Math.min(duration,(index+1)*3);
     const from=Math.floor(index*words.length/segmentCount);
     const to=Math.floor((index+1)*words.length/segmentCount);
     const scene=scenes.find((item:{startSeconds?:number;endSeconds?:number})=>Number(item.endSeconds)>startSeconds&&Number(item.startSeconds)<endSeconds);
     return {
       sequence:index+1,
       startSeconds,
       endSeconds,
       durationSeconds:endSeconds-startSeconds,
       narration:words.slice(from,to).join(" "),
       visualPrompt:scene?.visualPrompt??"",
       cameraMotion:scene?.cameraMotion??"Slow push-in with subtle parallax",
       onScreenText:scene?.onScreenText??"",
       outputStoragePath:user.id+"/"+existing.id+"/segments/segment-"+String(index+1).padStart(2,"0")+".mp4"
     };
   });
   const callbackUrl=appUrl+"/api/video-production/complete";
   if(!appUrl)return NextResponse.json({error:"NEXT_PUBLIC_APP_URL is required for the production callback."},{status:503});
   const snapshot={
     status:"approved",
     approved_at:new Date().toISOString(),
     approved_script_snapshot:approvedScript,
     approved_script_hash:scriptHash,
     video_segments:segments,
     video_production_status:"queued",
     video_verification:{stage:"awaiting_render",scriptHash,segmentCount}
   };
   const {data:locked,error:lockError}=await s.from("content_ideas").update(snapshot).eq("id",existing.id).eq("owner_id",user.id).select("*").maybeSingle();
   if(lockError||!locked)return NextResponse.json({error:"Could not freeze the approved script before production.",details:lockError?.message},{status:500});
   try{
     const response=await fetch(appUrl+"/api/internal/video-production/queue",{
       method:"POST",
       headers:{"Content-Type":"application/json","Authorization":"Bearer "+queueSecret},
       body:JSON.stringify({
         event:"content_approved",
         ownerId:user.id,
         callback:{url:callbackUrl,method:"POST",secretHeader:"x-production-callback-secret",secretEnvironmentVariable:process.env.RENDER_WORKER_SECRET?"RENDER_WORKER_SECRET":"N8N_WEBHOOK_SECRET"},
         storage:{provider:"supabase",bucket:"generated-videos",private:true,finalPath:user.id+"/"+existing.id+"/final.mp4",segmentFolder:user.id+"/"+existing.id+"/segments"},
         idea:{
           id:existing.id,
           title:existing.title,
           approvedScript,
           approvedScriptHash:scriptHash,
           targetDurationSeconds:duration,
           aspectRatio:"9:16",
           resolution:"1080x1920",
           platforms:["youtube_shorts","instagram_reels"],
           segments,
           assembly:{
             order:"sequence_ascending",
             concatenateAllSegments:true,
             preserveTimeline:true,
             addNarrationFromApprovedSegmentText:true,
             captionsFromApprovedScriptOnly:true,
             transitions:"short_consistent_crossfade",
             normalizeAudio:true,
             finalDurationSeconds:duration
           },
           validation:{
             transcribeFinalRenderedAudio:true,
             compareTranscriptAgainstApprovedScript:true,
             comparison:"case_and_punctuation_insensitive_exact_word_sequence",
             requireAllSegmentsInOrder:true,
             failClosed:true,
             doNotMarkReadyOnMismatch:true
           }
         }
       }),
       signal:AbortSignal.timeout(20000)
     });
     if(!response.ok){
       const detail=(await response.text()).slice(0,500);
       await logWorkflowEvent({ownerId:user.id,ideaId:existing.id,workflow:"video_production",eventKey:"dispatch_failed",stage:"render_queue",status:"failed",message:"The render queue rejected the approved video.",metadata:{detail}});
       await s.from("content_ideas").update({video_production_status:"failed",video_verification:{stage:"dispatch_failed",detail}}).eq("id",existing.id).eq("owner_id",user.id);
       await s.from("app_notifications").insert({owner_id:user.id,notification_type:"video_production_failed",title:"Video production could not start",message:"The approved video could not be added to the render queue. Check the queue configuration and worker.",resource_type:"content_idea",resource_id:existing.id,metadata:{stage:"dispatch_failed"}});
       return NextResponse.json({error:"The render queue rejected the approved video.",details:detail},{status:502});
     }
     const queueResult=await response.json();
     await logWorkflowEvent({ownerId:user.id,ideaId:existing.id,workflow:"video_production",eventKey:"approval_queued",stage:"approved_and_queued",status:"queued",message:"Owner approved the frozen script; a durable render job was added to the Supabase queue.",metadata:{segments:segments.length,scriptHash,jobId:queueResult.jobId??null}});
     return NextResponse.json({idea:locked,productionDispatch:"queued",segments:segments.length,jobId:queueResult.jobId??null});
   }catch(error){
     const detail=error instanceof Error?error.message:"Production dispatch failed.";
     await logWorkflowEvent({ownerId:user.id,ideaId:existing.id,workflow:"video_production",eventKey:"dispatch_failed",stage:"render_queue",status:"failed",message:"Could not add video to the render queue.",metadata:{detail}});
     await s.from("content_ideas").update({video_production_status:"failed",video_verification:{stage:"dispatch_failed",detail}}).eq("id",existing.id).eq("owner_id",user.id);
     await s.from("app_notifications").insert({owner_id:user.id,notification_type:"video_production_failed",title:"Video production could not start",message:"The approved video could not be queued. Check the cloud render queue and GitHub Actions runner configuration.",resource_type:"content_idea",resource_id:existing.id,metadata:{stage:"dispatch_failed"}});
     return NextResponse.json({error:"Could not add video to the render queue.",details:detail},{status:502});
   }
 }
 const {data,error}=await s.from("content_ideas").update({status:body.status}).eq("id",body.id).eq("owner_id",user.id).select("*").maybeSingle();
 if(error)return NextResponse.json({error:"Could not update status.",details:error.message},{status:500});
 if(!data)return NextResponse.json({error:"Idea not found."},{status:404});
 await logWorkflowEvent({ownerId:user.id,ideaId:data.id,workflow:"video_production",eventKey:"approval_status_changed",stage:body.status==="rejected"?"rejected":"approval_status_updated",status:"completed",message:"Owner changed the content approval status to "+body.status+".",metadata:{approvalStatus:body.status}});
 return NextResponse.json({idea:data,productionDispatch:"not_requested"});
}
