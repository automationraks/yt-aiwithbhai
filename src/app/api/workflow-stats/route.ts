import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic="force-dynamic";

export async function GET(){
 const db=await createSupabaseServerClient();
 if(!db)return NextResponse.json({error:"Supabase is not configured."},{status:503});
 const {data:{user},error:authError}=await db.auth.getUser();
 if(authError||!user)return NextResponse.json({error:"Unauthorized."},{status:401});

 // Use exact database counts, not a limited page of historical ideas.
 // Exclude soft-deleted records so deleted content cannot inflate live status.
 const base=()=>db.from("content_ideas").select("id",{count:"exact",head:true}).eq("owner_id",user.id).is("deleted_at",null);
 const dateParts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const part=(type:string)=>dateParts.find(p=>p.type===type)?.value??"";
 const localDate=`${part("year")}-${part("month")}-${part("day")}`;
 const dayStart=new Date(`${localDate}T00:00:00+05:30`).toISOString();
 const nextDay=new Date(new Date(dayStart).getTime()+86400000).toISOString();

 const [queued,processing,ready,review,failed,eventsResult]=await Promise.all([
  base().eq("video_production_status","queued"),
  base().eq("video_production_status","processing"),
  base().eq("video_production_status","ready"),
  base().eq("video_production_status","review_required"),
  base().eq("video_production_status","failed"),
  db.from("workflow_event_logs").select("id,workflow,stage,status,message,created_at").eq("owner_id",user.id).gte("created_at",dayStart).lt("created_at",nextDay).order("created_at",{ascending:false}).limit(100)
 ]);
 const countErrors=[queued,processing,ready,review,failed].filter(result=>result.error);
 if(countErrors.length)return NextResponse.json({error:"Could not calculate current production status.",details:countErrors[0].error?.message},{status:500});
 if(eventsResult.error)return NextResponse.json({error:"Could not load today's production activity.",details:eventsResult.error.message},{status:500});

 return NextResponse.json({
  stats:{
   queued:queued.count??0,
   processing:processing.count??0,
   completed:(ready.count??0)+(review.count??0),
   failed:failed.count??0
  },
  events:eventsResult.data??[]
 });
}
