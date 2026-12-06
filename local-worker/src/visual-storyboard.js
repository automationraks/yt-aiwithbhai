import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const esc = value => String(value ?? "").replace(/[&<>"]/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
const clean = value => String(value ?? "").replace(/[^\p{L}\p{N} .,:!?+%/()-]/gu, "").trim();
const wrap = (value, max = 22, limit = 3) => {
  const out=[]; let line="";
  for (const word of clean(value).split(/\s+/)) {
    if ((line+" "+word).trim().length > max && line) { out.push(line); line=word; }
    else line=(line+" "+word).trim();
  }
  if(line)out.push(line);
  return out.slice(0,limit);
};
const palette={bg:"#090a0c",panel:"#17191d",panel2:"#202329",cyan:"#d4a64f",blue:"#8b929b",purple:"#9fb68c",green:"#9fbd8b",amber:"#e0ad4f",muted:"#a5a9ae",white:"#eceef0",red:"#bd7777"};
const text=(value,x,y,size=28,color=palette.white,weight=650,anchor="start")=>wrap(value,25,2).map((line,i)=>`<text x="${x}" y="${y+i*size*1.18}" text-anchor="${anchor}" font-size="${size}" fill="${color}" font-weight="${weight}">${esc(line)}</text>`).join("");
const rounded=(x,y,w,h,fill=palette.panel,stroke=palette.blue,opacity=1)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="26" fill="${fill}" stroke="${stroke}" stroke-width="2" opacity="${opacity}"/>`;
const circle=(x,y,r,fill,opacity=1)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"/>`;
const line=(x1,y1,x2,y2,color=palette.cyan,width=5,opacity=1)=>`<path d="M${x1} ${y1} L${x2} ${y2}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}"/>`;

function chooseScene(segment,index,previousKind=null){
 const s=[segment.visualPrompt,segment.narration,segment.onScreenText].join(" ").toLowerCase();
 if(/ai coding|coding assistant|code assistant|copilot|code generation|generate code|developer tool|pair programming|autocomplete/.test(s))return "ai-coding";
 if(/dashboard|analytics|metric|kpi|conversion|revenue|latency|accuracy|score|chart/.test(s))return "dashboard";
 if(/code|api|json|query|sql|terminal|developer|function|token/.test(s))return "terminal";
 if(/server|datacenter|data center|gpu|model serving|inference|cloud|compute/.test(s))return "datacenter";
 if(/mobile|phone|app|screen|interface|ui|website|checkout|product page/.test(s))return "product";
 if(/customer|user|doctor|banker|driver|operator|engineer|person|human|support/.test(s))return "human";
 if(/before|after|problem|failure|risk|fraud|attack|bottleneck|slow|manual/.test(s))return "comparison";
 if(/flow|pipeline|step|stage|process|sequence|orchestrat|workflow/.test(s))return "timeline";
 if(/vector|embedding|retrieval|search|similarity|cluster|data|stream|event/.test(s))return "datastream";
 const options=["human","product","dashboard","datacenter","terminal","comparison","datastream","timeline"];
 const selected=options[index%options.length];
 return selected===previousKind?options[(index+1)%options.length]:selected;
}
function dashboard(p,headline,detail){
 const bars=[.35,.55,.42,.74,.62,.9,.78,.98];
 return `${rounded(48,300,984,790,"#0c1d30",palette.blue)}${text("LIVE SYSTEM METRICS",95,370,24,palette.cyan)}${["+28%","94.8%","120ms"].map((v,i)=>rounded(85+i*310,420,275,170,palette.panel,[palette.green,palette.purple,palette.amber][i])).join("")}${["+28%","94.8%","120ms"].map((v,i)=>text(v,115+i*310,505,44,[palette.green,palette.purple,palette.amber][i])).join("")}${["CONVERSION","MATCH QUALITY","P95 LATENCY"].map((v,i)=>text(v,115+i*310,555,17,palette.muted)).join("")}${rounded(85,640,900,360,palette.panel2,palette.panel2)}${bars.map((v,i)=>`<rect x="${140+i*105}" y="${940-v*220}" width="48" height="${v*220}" rx="12" fill="${i===Math.floor(p*bars.length)?palette.green:palette.blue}" opacity=".9"/>`).join("")}${line(130,950,950,950,palette.muted,2,.4)}${text(headline,540,1080,30,palette.white,700,"middle")}`;
}
function terminal(p,headline,detail){
 const rows=["POST /v1/recommendations","{ user_id: 4821, context: 'running shoes' }","embed(query) → vector[1536]","retrieve(top_k=100) → candidates","rerank(candidates, context)","return ranked_results"];
 return `${rounded(55,320,970,800,"#081522","#294d70")}${rounded(55,320,970,92,"#183653","#183653")}${[0,1,2].map(i=>circle(100+i*42,366,11,[palette.red,palette.amber,palette.green][i])).join("")}${text("SYSTEM TRACE  /  REQUEST 00841",205,378,22,palette.white)}${rows.map((r,i)=>`<rect x="92" y="${470+i*88}" width="890" height="66" rx="12" fill="${i===Math.floor(p*rows.length)? "#214a62":"#10243a"}" opacity=".95"/>${text(String(i+1).padStart(2,"0"),125,512+i*88,20,palette.cyan)}${text(r,185,512+i*88,20,i===Math.floor(p*rows.length)?palette.green:palette.white,550)}`).join("")}${text(headline,540,1200,30,palette.white,700,"middle")}${text(detail,540,1250,20,palette.muted,500,"middle")}`;
}
function aiCoding(p,headline,detail){
 const pulse=Math.floor(p*8);
 const promptLines=["Build a service that summarizes support tickets","Use the approved model endpoint","Add retries, tracing and safe fallbacks"];
 const codeLines=["async function summarize(ticket) {","  const context = await retrieve(ticket);","  const answer = await assistant.generate({","    context, policy: \"support-v2\"","  });","  return validateAndTrace(answer);","}"];
 const prompt=promptLines.map((v,i)=>`${rounded(90,360+i*105,900,78,i===pulse%3?"#183b52":"#10243a",i===pulse%3?palette.cyan:"#294d70")}${text(v,125,410+i*105,21,palette.white,550)}`).join("");
 const code=codeLines.map((v,i)=>`<rect x="125" y="${760+i*57}" width="830" height="45" rx="9" fill="${i===pulse%7?"#214a62":"#0a1726"}"/>${text(v,155,790+i*57,19,i===pulse%7?palette.green:palette.white,550)}`).join("");
 return `${rounded(65,300,950,1010,"#081522","#315778")}${rounded(90,330,900,70,"#183653","#183653")}${text("AI CODING ASSISTANT  /  EDITOR",125,375,22,palette.cyan,700)}${rounded(90,430,900,330,"#10243a","#315778")}${text("DEVELOPER REQUEST",125,475,20,palette.purple,700)}${prompt}${rounded(90,790,900,465,"#0a1726","#315778")}${text("GENERATED CODE  /  LIVE SUGGESTIONS",125,835,20,palette.green,700)}${code}${text("PROMPT → AI SUGGESTION → REVIEWED CODE",540,1370,22,palette.white,650,"middle")}${text(headline,540,1440,23,palette.cyan,650,"middle")}${text(detail,540,1490,18,palette.muted,500,"middle")}`;
}
function datacenter(p,headline,detail){
 const racks=[0,1,2,3].map(i=>{
  const x=100+i*230;
  const slots=Array.from({length:5},(_,j)=>{
   const lights=[0,1,2].map(k=>circle(x+42+k*32,550+j*86,6,(i+j+k+Math.floor(p*8))%3===0?palette.green:palette.cyan,.9)).join("");
   return `<rect x="${x+22}" y="${520+j*86}" width="130" height="62" rx="10" fill="#0a1726" stroke="#315778"/>${lights}`;
  }).join("");
  return `${rounded(x,480,175,520,"#10243a","#315778")}${slots}`;
 }).join("");
 const particles=Array.from({length:22},(_,i)=>{
  const x=120+(i*83)%850,y=350+((i*137)%850);
  return circle(x,y,3+(i%3),i%2?palette.cyan:palette.purple,.3+((p+i*.11)%0.6));
 }).join("");
 return `${racks}${particles}${text("COMPUTE IN MOTION",540,1160,36,palette.white,700,"middle")}${text(headline,540,1230,26,palette.cyan,650,"middle")}`;
}
function human(p,headline,detail){
 const pulse=1+Math.sin(p*6.28)*.04;
 return `${circle(540,570,175,"#193b58")}${circle(540,500,78,"#d6e6f4")}${rounded(405,600,270,410,"#234b6a","#5c91bb")}${rounded(90,420,290,210,palette.panel,palette.cyan)}${text("REAL-WORLD SIGNAL",235,485,22,palette.cyan,700,"middle")}${text(detail,235,545,20,palette.white,550,"middle")}${rounded(700,610,285,240,palette.panel,palette.purple)}${text("AI SYSTEM",842,680,24,palette.purple,700,"middle")}${text(headline,842,745,20,palette.white,600,"middle")}${line(380,690,405,690,palette.cyan,6)}${line(675,690,700,690,palette.purple,6)}${circle(540,570,190,"none",0)}${`<circle cx="540" cy="570" r="${175*pulse}" fill="none" stroke="${palette.cyan}" stroke-width="5" opacity=".35"/>`}`;
}
function product(p,headline,detail){
 return `${rounded(300,300,480,950,"#111d2c","#7593b2")}${rounded(325,350,430,850,"#f1f5fa","#f1f5fa")}${rounded(350,390,380,250,"#d7e5f2","#d7e5f2")}${circle(540,515,78,"#8ca8c2")}${text("PRODUCT EXPERIENCE",540,710,22,"#183653",700,"middle")}${text(headline,540,790,27,"#10243a",700,"middle")}${text(detail,540,865,19,"#38536d",550,"middle")}${[0,1,2].map(i=>rounded(360,930+i*78,360,58,i===Math.floor(p*3)?"#c4f2e2":"#e1eaf2","#c4d2df")).join("")}${rounded(360,1175,360,65,"#183653","#183653")}${text("CONTINUE",540,1218,21,palette.white,700,"middle")}`;
}
function comparison(p,headline,detail){
 return `${rounded(55,360,455,650,"#351f2b",palette.red)}${rounded(570,360,455,650,"#12372f",palette.green)}${text("BEFORE",280,440,30,palette.red,700,"middle")}${text("AFTER",795,440,30,palette.green,700,"middle")}${Array.from({length:5},(_,i)=>`<rect x="110" y="${520+i*82}" width="${270+(i%2)*70}" height="28" rx="14" fill="#b65b70" opacity=".6"/>`).join("")}${Array.from({length:5},(_,i)=>`<rect x="625" y="${520+i*82}" width="${310-(i%2)*30}" height="28" rx="14" fill="#4fc69b" opacity=".8"/>`).join("")}${text("MANUAL + SLOW",280,980,22,palette.white,600,"middle")}${text("AUTOMATED + FAST",795,980,22,palette.white,600,"middle")}${text(headline,540,1150,32,palette.white,700,"middle")}${text(detail,540,1210,20,palette.muted,500,"middle")}`;
}
function datastream(p,headline,detail){
 return `${Array.from({length:34},(_,i)=>{const x=90+(i*127)%900,y=420+((i*173)%700),r=8+(i%5)*3;return `${line(x,y,x+((i%3)-1)*75,y+100+(i%4)*22,i%2?palette.blue:palette.purple,2,.5)}${circle(x+Math.sin(p*6.28+i)*18,y+Math.cos(p*6.28+i)*22,r,i%3===0?palette.green:palette.cyan,.8)}`;}).join("")}${rounded(210,930,660,190,"#10243a",palette.purple)}${text("SIGNAL → CONTEXT → DECISION",540,1010,29,palette.white,700,"middle")}${text(headline,540,1080,24,palette.cyan,600,"middle")}${text(detail,540,1160,20,palette.muted,500,"middle")}`;
}
function timeline(p,headline,detail){
 const labels=["INGEST","UNDERSTAND","DECIDE","DELIVER"];
 return `${labels.map((v,i)=>{const x=130+i*275,active=i<=Math.floor(p*4);return `${circle(x,690,68,active?palette.cyan:palette.panel2,1)}${text(String(i+1),x,702,34,active?palette.bg:palette.white,800,"middle")}${text(v,x,820,19,active?palette.green:palette.muted,700,"middle")}${i<3?line(x+75,690,x+200,690,palette.blue,7,.65):""}`;}).join("")}${rounded(115,940,850,210,palette.panel,palette.blue)}${text(headline,540,1020,30,palette.white,700,"middle")}${text(detail,540,1080,21,palette.muted,550,"middle")}`;
}
function architectureDiagram(p,segment,headline,detail){
 const raw=Array.isArray(segment.diagramNodes)?segment.diagramNodes:[];
 const nodes=raw.map(value=>clean(value).slice(0,32)).filter(Boolean).slice(0,4);
 const labels=nodes.length>=2?nodes:["Incoming request","Routing layer","Target service","Response"].slice(0,3);
 const count=labels.length,top=360,nodeW=850,nodeH=125,gap=65;
 const active=Math.min(count-1,Math.floor(p*count));
 const cards=labels.map((label,i)=>{
  const y=top+i*(nodeH+gap),isActive=i===active,stroke=isActive?palette.amber:"#626970",fill=isActive?"#29251d":"#171a1e";
  const sub=i===0?"SOURCE":i===count-1?"DESTINATION":"PROCESSING STEP";
  return rounded(115,y,nodeW,nodeH,fill,stroke)+text(String(i+1).padStart(2,"0"),155,y+57,24,isActive?palette.amber:palette.muted,700)+text(label,220,y+72,35,palette.white,700)+text(sub,220,y+112,16,palette.muted,600)+(i<count-1?line(540,y+nodeH,540,y+nodeH+gap-15,isActive?palette.green:"#777d83",5,.9):"")+(i<count-1?circle(540,y+nodeH+gap-15,8,isActive?palette.green:"#777d83"):"");
 }).join("");
 const flowY=top+(count-1)*(nodeH+gap)+nodeH+45;
 return rounded(75,300,930,110,"#111418","#383e44")+text("SYSTEM FLOW / NARRATION-ALIGNED",110,365,22,palette.muted,700)+cards+text(headline,540,Math.min(1320,flowY+35),29,palette.amber,700,"middle")+text(detail,540,Math.min(1390,flowY+85),18,palette.muted,500,"middle");
}
function sceneBody(kind,p,headline,detail,segment){
 return architectureDiagram(p,segment,headline,detail);
}
export async function renderConceptFrames({job,segment,workDir,index,duration,fps=8,imagePath=null}){
 const dir=path.join(workDir,`frames-${String(index+1).padStart(2,"0")}`);await fs.mkdir(dir,{recursive:true});
 const previousKind=index>0?(job?.segments?.[index-1]?.__visualKind??null):null;
 const kind=chooseScene(segment,index,previousKind);
 segment.__visualKind=kind;
 const headline=clean(segment.onScreenText||segment.narration||job.title).slice(0,70)||"The system in action";
 const detail=clean(segment.narration||"").slice(0,110);
 const prompt=clean(segment.narration||"").slice(0,180);
 const count=Math.max(1,Math.ceil(duration*fps));
 for(let frame=0;frame<count;frame++){
  const p=frame/Math.max(1,count-1);
  const body=sceneBody(kind,p,headline,detail,segment);
  const scanY=330+(p*900);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#08090b"/><stop offset="1" stop-color="#15171a"/></linearGradient><pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#aeb4bc" stroke-opacity=".07" stroke-width="1"/></pattern><linearGradient id="shine"><stop stop-color="#e0ad4f" stop-opacity="0"/><stop offset=".5" stop-color="#e0ad4f" stop-opacity=".12"/><stop offset="1" stop-color="#e0ad4f" stop-opacity="0"/></linearGradient></defs>${imagePath?`<rect width="1080" height="1920" fill="#08090b" opacity=".30"/>`:`<rect width="1080" height="1920" fill="url(#bg)"/>`}<rect width="1080" height="1920" fill="url(#grid)"/><text x="72" y="105" fill="#d4a64f" font-size="22" font-weight="700" letter-spacing="2">AIWITHBH@I  /  SYSTEM DESIGN</text><text x="72" y="180" fill="#eceef0" font-size="37" font-weight="700">${esc(clean(job.title).slice(0,48))}</text>${body}<rect x="72" y="1515" width="936" height="5" rx="2" fill="#34383d"/><rect x="72" y="1515" width="${Math.max(10,936*p)}" height="5" rx="2" fill="#d4a64f"/><text x="72" y="1610" fill="#eceef0" font-size="29" font-weight="650">${esc(wrap(headline,32,1)[0]||"")}</text><text x="72" y="1670" fill="#a5a9ae" font-size="21">${esc(wrap(prompt,70,1)[0]||"")}</text><rect x="0" y="${scanY}" width="1080" height="2" fill="url(#shine)" opacity=".7"/><text x="72" y="1830" fill="#a5a9ae" font-size="18">SCENE ${String(index+1).padStart(2,"0")}  ·  ${kind.toUpperCase()}</text></svg>`;
  const framePath=path.join(dir,`frame-${String(frame).padStart(4,"0")}.png`);
  if(imagePath){
   // Animate the uploaded photograph itself with a gentle Ken Burns pan/zoom.
   // Only a small transparent title strip is added; no second diagram/image is composited.
   const scale=1.12,wide=Math.round(540*scale),tall=Math.round(960*scale);
   const maxLeft=wide-540,maxTop=tall-960;
   const drift=index%2===0?p:1-p;
   const left=Math.round(maxLeft*(index%3===0?drift:0.15+0.7*drift));
   const top=Math.round(maxTop*(index%3===1?drift:0.15+0.7*drift));
   const titleOverlay=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".48"/><stop offset=".22" stop-color="#000" stop-opacity="0"/><stop offset=".72" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".24"/></linearGradient></defs><rect width="540" height="960" fill="url(#shade)"/><text x="28" y="48" fill="#fff" font-size="13" font-weight="700" letter-spacing="1.4">AIWITHBH@I  /  SYSTEM DESIGN</text></svg>`);
   await sharp(imagePath).resize(wide,tall,{fit:"cover",position:"attention"}).extract({left,top,width:540,height:960}).composite([{input:titleOverlay}]).png().toFile(framePath);
  }else{
   const overlay=await sharp(Buffer.from(svg)).resize(540,960).png().toBuffer();
   await sharp(overlay).png().toFile(framePath);
  }
 }
 return {dir,count,fps,kind};
}
