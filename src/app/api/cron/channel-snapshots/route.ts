import {NextRequest,NextResponse} from "next/server";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
// Compatibility endpoint retained for the existing Vercel cron entry.
// Workspace-scoped OAuth credentials are now synchronized by the platform
// analytics worker; the legacy global-channel snapshot code is intentionally
// not used because it could attribute one public channel to every workspace.
export async function GET(request:NextRequest){
 const secret=process.env.CRON_SECRET;
 if(!secret||request.headers.get("authorization")!=="Bearer "+secret)return NextResponse.json({error:"Unauthorized"},{status:401});
 const response=await fetch(new URL("/api/cron/platform-analytics-sync",request.nextUrl.origin),{headers:{authorization:"Bearer "+secret},cache:"no-store",signal:AbortSignal.timeout(55000)});
 const data=await response.json().catch(()=>({error:"Analytics sync returned invalid JSON."}));
 return NextResponse.json({legacyRoute:true,delegatedTo:"/api/cron/platform-analytics-sync",result:data},{status:response.status});
}
