import {NextRequest,NextResponse} from "next/server";
import {createSupabaseAdminClient} from "@/lib/auth/session";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
export async function GET(request:NextRequest){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get("authorization")!=="Bearer "+secret)return NextResponse.json({error:"Unauthorized"},{status:401});
 const db=createSupabaseAdminClient();
 const {data:workspaces,error}=await db.from("channel_workspaces").select("id,owner_id").eq("is_active",true).order("last_analytics_attempt_at",{ascending:true,nullsFirst:true}).order("created_at",{ascending:true}).limit(3);
 if(error)return NextResponse.json({error:error.message},{status:500});
 const base=process.env.NEXT_PUBLIC_APP_URL||request.nextUrl.origin;
 const results=[];
 for(const workspace of workspaces??[]){
  const attemptedAt=new Date().toISOString();
  const {error:attemptError}=await db.from("channel_workspaces").update({last_analytics_attempt_at:attemptedAt}).eq("id",workspace.id).eq("owner_id",workspace.owner_id);
  if(attemptError){results.push({workspaceId:workspace.id,status:0,error:"Could not record sync attempt: "+attemptError.message});continue;}
  try{
   const response=await fetch(new URL("/api/performance-intelligence/sync",base),{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+secret},body:JSON.stringify({ownerId:workspace.owner_id,workspaceId:workspace.id}),cache:"no-store",signal:AbortSignal.timeout(45000)});
   const data=await response.json().catch(()=>({}));
   results.push({workspaceId:workspace.id,status:response.status,result:data});
   if(response.ok&&data?.ok!==false){
    const {error:successError}=await db.from("channel_workspaces").update({last_analytics_sync_at:new Date().toISOString()}).eq("id",workspace.id).eq("owner_id",workspace.owner_id);
    if(successError)results[results.length-1]={workspaceId:workspace.id,status:500,error:"Sync ran but success timestamp failed: "+successError.message};
   }
  }catch(e){results.push({workspaceId:workspace.id,status:0,error:e instanceof Error?e.message:"Sync request failed."});}
 }
 const ok=results.every(x=>x.status===200);
 return NextResponse.json({ok,workspaces:results.length,results,generatedAt:new Date().toISOString()},{status:ok?200:207});
}
