import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/auth/session";
export const runtime="nodejs"; export const dynamic="force-dynamic"; export const maxDuration=60;
function istParts(date:Date){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);const g=(t:string)=>p.find(x=>x.type===t)?.value??"";return{date:g("year")+"-"+g("month")+"-"+g("day"),time:g("hour")+":"+g("minute")};}
function minutes(v:string){const[h,m]=v.split(":").map(Number);return h*60+m;}
export async function GET(request:NextRequest){
 const secret=process.env.CRON_SECRET;if(!secret||request.headers.get("authorization")!==`Bearer ${secret}`)return NextResponse.json({error:"Unauthorized"},{status:401});
 const db=createSupabaseAdminClient();const{data:schedules,error}=await db.from("automation_schedules").select("id,owner_id,schedule_time,enabled").eq("schedule_key","daily_content_research").eq("enabled",true);
 if(error)return NextResponse.json({error:"Could not read schedules. Apply the schedule migration first.",details:error.message},{status:500});
 const now=new Date(),local=istParts(now),minute=minutes(local.time),base=(process.env.NEXT_PUBLIC_APP_URL||request.nextUrl.origin).replace(/\/$/,""),dispatched:string[]=[],failed:Array<{id:string;error:string}>=[];
 for(const s of schedules??[]){
  const{data:controls}=await db.from("operations_controls").select("control_key,enabled").eq("owner_id",s.owner_id).in("control_key",["research_automation","content_generation"]);
  if((controls??[]).some(x=>x.enabled===false))continue;
  const target=minutes(s.schedule_time);if(minute<target||minute>target+5)continue;
  const{data:claimed,error:claimError}=await db.rpc("claim_daily_content_schedule",{p_schedule_id:s.id,p_local_date:local.date});
  if(claimError)return NextResponse.json({error:"Could not claim schedule.",details:claimError.message},{status:500});if(!claimed)continue;
  try{
   const response=await fetch(new URL("/api/internal/daily-research",base),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${secret}`},body:JSON.stringify({event:"daily_content_research",brand:"AIWithBh@i",niche:"Practical AI engineering, AI systems and automation",scheduledAt:now.toISOString(),timezone:"Asia/Kolkata",configuredTime:s.schedule_time,ownerId:s.owner_id,output:{platforms:["youtube_shorts","instagram_reels"],aspectRatio:"9:16",minimumDurationSeconds:30,maximumDurationSeconds:60,durationBands:{simple:[30,40],medium:[40,50],complex:[50,60]},requireManualApprovalBeforeVideoProduction:true,requireManualApprovalBeforePublishing:true}}),signal:AbortSignal.timeout(65000),cache:"no-store"});
   if(!response.ok)throw new Error("Research endpoint returned HTTP "+response.status+": "+(await response.text()).slice(0,400));
   const{error:updateError}=await db.from("automation_schedules").update({last_dispatched_on:local.date,dispatching_on:null,updated_at:new Date().toISOString()}).eq("id",s.id);if(updateError)throw updateError;dispatched.push(s.id);
  }catch(e){await db.from("automation_schedules").update({dispatching_on:null,updated_at:new Date().toISOString()}).eq("id",s.id);failed.push({id:s.id,error:e instanceof Error?e.message:"Research failed"});}
 }
 return NextResponse.json({ok:failed.length===0,timezone:"Asia/Kolkata",localDate:local.date,localTime:local.time,checked:schedules?.length??0,dispatched:dispatched.length,dispatchedScheduleIds:dispatched,failed});
}