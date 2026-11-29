import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/auth/session";
export const runtime="nodejs";export const dynamic="force-dynamic";
function equal(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export async function POST(req:Request){
 const secret=process.env.N8N_RUNNER_SECRET;if(!secret||!equal(secret,req.headers.get("x-ephemeral-runner-secret")??""))return NextResponse.json({error:"Unauthorized runner."},{status:401});
 let body:{ownerId?:unknown;ideaId?:unknown;videoStoragePath?:unknown};try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON."},{status:400});}
 if(typeof body.ownerId!=="string"||typeof body.ideaId!=="string"||typeof body.videoStoragePath!=="string")return NextResponse.json({error:"ownerId, ideaId and videoStoragePath are required."},{status:400});
 const expected=body.ownerId+"/"+body.ideaId+"/final.mp4";if(body.videoStoragePath!==expected)return NextResponse.json({error:"Video path is not valid for this owner and idea."},{status:400});
 const db=createSupabaseAdminClient();const{data:idea,error}=await db.from("content_ideas").select("id,status,video_production_status,video_storage_path,video_verification").eq("id",body.ideaId).eq("owner_id",body.ownerId).maybeSingle();
 if(error||!idea)return NextResponse.json({error:"Video record not found.",details:error?.message},{status:404});
 if(idea.status!=="approved"||idea.video_production_status!=="ready"||idea.video_storage_path!==expected||idea.video_verification?.transcriptMatchesApprovedScript!==true)return NextResponse.json({error:"Only the approved, verified video can be signed."},{status:409});
 const{data,error:signError}=await db.storage.from("generated-videos").createSignedUrl(expected,3600);
 if(signError||!data?.signedUrl)return NextResponse.json({error:"Could not sign private video URL.",details:signError?.message},{status:500});
 return NextResponse.json({signedURL:data.signedUrl,expiresInSeconds:3600});
}