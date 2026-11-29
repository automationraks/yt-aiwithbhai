import {NextResponse} from "next/server";
import {createSupabaseServerClient} from "@/lib/supabase/server";
import {createSupabaseAdminClient} from "@/lib/auth/session";
import {getActiveWorkspace} from "@/lib/workspaces/context";
import {decryptPlatformToken,encryptPlatformToken} from "@/lib/platform-token-crypto";
import {decryptToken} from "@/lib/instagram/crypto";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
const day=(d:Date)=>d.toISOString().slice(0,10);
const num=(v:unknown)=>{const n=Number(v??0);return Number.isFinite(n)?n:0;};
type MetricRow={day:string;views?:number;reach?:number;total_interactions?:number;[key:string]:string|number|undefined};
type SyncResult={platform:string;rows:number;error?:string;skipped?:boolean};
async function youtubeRows(token:string,start:string,end:string):Promise<MetricRow[]>{
 const url=new URL("https://youtubeanalytics.googleapis.com/v2/reports");
 url.search=new URLSearchParams({ids:"channel==MINE",startDate:start,endDate:end,metrics:"views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,estimatedRevenue",dimensions:"day",sort:"day"}).toString();
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.timeout(25000)});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error?.message||"YouTube Analytics API failed. Confirm yt-analytics.readonly scope and API access.");
 const headers=(data.columnHeaders??[]).map((h:{name:string})=>h.name);
 return (data.rows??[]).map((values:(string|number)[])=>Object.fromEntries(headers.map((h:string,i:number)=>[h,values[i]])) as MetricRow);
}
async function refreshYouTube(db:ReturnType<typeof createSupabaseAdminClient>,row:Record<string,unknown>){
 if(!row.encrypted_refresh_token)throw new Error("YouTube refresh token is missing. Reconnect the channel and grant offline access.");
 const clientId=process.env.YOUTUBE_OAUTH_CLIENT_ID,clientSecret=process.env.YOUTUBE_OAUTH_CLIENT_SECRET;
 if(!clientId||!clientSecret)throw new Error("YouTube OAuth client credentials are missing.");
 const refresh=decryptPlatformToken(String(row.encrypted_refresh_token));
 const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,refresh_token:refresh,grant_type:"refresh_token"}),cache:"no-store",signal:AbortSignal.timeout(15000)});
 const data=await response.json();
 if(!response.ok||!data.access_token)throw new Error(data.error_description||"YouTube token refresh failed.");
 const {error:updateError}=await db.from("youtube_connections").update({encrypted_access_token:encryptPlatformToken(data.access_token),token_expires_at:data.expires_in?new Date(Date.now()+num(data.expires_in)*1000).toISOString():null,connection_status:"connected"}).eq("id",row.id);\n if(updateError)throw new Error("Token refreshed but could not persist it: "+updateError.message);
 return String(data.access_token);
}
async function instagramRows(token:string,id:string,start:string,end:string):Promise<MetricRow[]>{
 const version=process.env.META_GRAPH_VERSION||"v25.0";
 const url=new URL("https://graph.facebook.com/"+version+"/"+id+"/insights");
 url.search=new URLSearchParams({metric:"views,reach,total_interactions",period:"day",since:start,until:end,access_token:token}).toString();
 const response=await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(25000)});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error?.message||"Instagram Insights API failed. Confirm instagram_manage_insights and supported account permissions.");
 const rows=new Map<string,Record<string,number>>();
 for(const metric of data.data??[]){
  const name=String(metric.name??"");
  for(const item of metric.values??[]){
   const date=String(item.end_time??"").slice(0,10);
   if(!date)continue;
   const row=rows.get(date)??{};
   const value=typeof item.value==="number"?item.value:0;
   if(name==="views")row.views=value;
   if(name==="reach")row.reach=value;
   if(name==="total_interactions")row.total_interactions=value;
   rows.set(date,row);
  }
 }
 return [...rows.entries()].map(([date,values])=>({day:date,...values}) as MetricRow);
}
export async function POST(req:Request){
 const db=createSupabaseAdminClient();
 let ownerId:string,workspaceId:string;
 const secret=process.env.CRON_SECRET;
 if(secret&&req.headers.get("authorization")==="Bearer "+secret){
  const body=await req.json().catch(()=>null);
  if(!body||typeof body.ownerId!=="string"||typeof body.workspaceId!=="string")return NextResponse.json({error:"Cron ownerId and workspaceId are required."},{status:400});
  ownerId=body.ownerId;workspaceId=body.workspaceId;
 }else{
  const session=await createSupabaseServerClient();
  if(!session)return NextResponse.json({error:"Database unavailable."},{status:503});
  const {data:{user}}=await session.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized."},{status:401});
  const active=await getActiveWorkspace(session,user.id);
  if(!active)return NextResponse.json({error:"Create a workspace first."},{status:409});
  ownerId=user.id;workspaceId=active.id;
 }
 const {data:workspace}=await db.from("channel_workspaces").select("id").eq("id",workspaceId).eq("owner_id",ownerId).eq("is_active",true).maybeSingle();
 if(!workspace)return NextResponse.json({error:"Workspace not found."},{status:404});
 const end=new Date(Date.now()-86400000),start=new Date(end.getTime()-27*86400000);
 const startDate=day(start),endDate=day(end);
 const results:SyncResult[]=[];
 const {data:yt}=await db.from("youtube_connections").select("*").eq("owner_id",ownerId).eq("workspace_id",workspaceId).maybeSingle();
 if(yt){
  try{
   let token=decryptPlatformToken(yt.encrypted_access_token);
   if(!yt.token_expires_at||Date.parse(yt.token_expires_at)<Date.now()+60000)token=await refreshYouTube(db,yt);
   const rows=await youtubeRows(token,startDate,endDate);
   const payload=rows.map(r=>({owner_id:ownerId,workspace_id:workspaceId,platform:"youtube",metric_date:r.day,views:num(r.views),watch_time_minutes:num(r.estimatedMinutesWatched),average_view_duration_seconds:num(r.averageViewDuration),average_percentage_viewed:num(r.averageViewPercentage),likes:num(r.likes),comments:num(r.comments),shares:num(r.shares),subscribers_gained:num(r.subscribersGained),revenue:num(r.estimatedRevenue),currency:"USD",source:"youtube_analytics_api",raw_metrics:r,synced_at:new Date().toISOString()}));
   if(payload.length){const {error}=await db.from("platform_analytics_daily").upsert(payload,{onConflict:"owner_id,workspace_id,platform,metric_date"});if(error)throw new Error(error.message);}
   results.push({platform:"youtube",rows:payload.length});
  }catch(e){results.push({platform:"youtube",rows:0,error:e instanceof Error?e.message:"Sync failed."});}
 }else results.push({platform:"youtube",rows:0,skipped:true});
 const {data:ig}=await db.from("instagram_connections").select("*").eq("owner_id",ownerId).eq("workspace_id",workspaceId).maybeSingle();
 if(ig){
  try{
   const token=decryptToken(ig.encrypted_page_access_token);
   const rows=await instagramRows(token,ig.instagram_user_id,startDate,endDate);
   const payload=rows.map(r=>({owner_id:ownerId,workspace_id:workspaceId,platform:"instagram",metric_date:r.day,views:num(r.views),reach:num(r.reach),total_interactions:num(r.total_interactions),source:"instagram_graph_insights",raw_metrics:r,synced_at:new Date().toISOString()}));
   if(payload.length){const {error}=await db.from("platform_analytics_daily").upsert(payload,{onConflict:"owner_id,workspace_id,platform,metric_date"});if(error)throw new Error(error.message);}
   results.push({platform:"instagram",rows:payload.length});
  }catch(e){results.push({platform:"instagram",rows:0,error:e instanceof Error?e.message:"Sync failed."});}
 }else results.push({platform:"instagram",rows:0,skipped:true});
 const connectedResults=results.filter(x=>!x.skipped);
 const ok=connectedResults.length>0&&connectedResults.every(x=>!x.error);
 return NextResponse.json({ok,workspaceId,period:{start:startDate,end:endDate},results,limitations:["YouTube retention and watch-time metrics depend on Analytics API scope and channel eligibility.","Instagram returns only metrics supported for the connected professional account and granted permissions.","YouTube estimatedRevenue is reported only when the connected channel and OAuth scopes are eligible; it is a channel-level estimate in USD, not a guaranteed payout or video-level attribution. Instagram revenue is not imported by this sync."]},{status:ok?200:502});
}
