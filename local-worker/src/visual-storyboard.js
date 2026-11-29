import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const esc = value => String(value ?? "").replace(/[&<>"]/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
const wrap = (value, max = 24, limit = 3) => {
  const out=[]; let line="";
  for (const word of String(value ?? "").split(/\s+/)) {
    if ((line+" "+word).trim().length > max && line) { out.push(line); line=word; }
    else line=(line+" "+word).trim();
  }
  if(line)out.push(line);
  return out.slice(0,limit);
};
const classify = text => {
  const s=String(text??"").toLowerCase();
  if(/rerank|ranker|scor|pricing|inventory|personaliz/.test(s))return "ranking";
  if(/embedding|vector|multimodal|multi-modal|image.*text|semantic/.test(s))return "embedding";
  if(/nearest|ann |retriev|candidate|similarity|vector search/.test(s))return "retrieval";
  if(/cache|edge|cdn|latency|deliver/.test(s))return "delivery";
  if(/search|e-commerce|ecommerce|product|retail|keyword/.test(s))return "retail";
  if(/agent|workflow|tool call|orchestrat/.test(s))return "agent";
  if(/model|neural|training|inference|llm|transformer/.test(s))return "model";
  return "architecture";
};
const palette={bg:"#07111f",panel:"#10243a",panel2:"#142d48",cyan:"#43d9f5",blue:"#6597ff",purple:"#b58cff",green:"#5ee0ad",amber:"#ffc66d",muted:"#9bb2c9",white:"#f4f8ff"};
function textBlock(value,x,y,size=22,color=palette.white,weight=600){return wrap(value,25,2).map((line,i)=>`<text x="${x}" y="${y+i*30}" font-size="${size}" fill="${color}" font-weight="${weight}">${esc(line)}</text>`).join("");}
function card(x,y,w,h,label,detail,color=palette.cyan,active=false){
 return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="${palette.panel}" stroke="${color}" stroke-width="${active?4:2}" opacity="${active?1:.92}"/><rect x="${x+18}" y="${y+18}" width="9" height="${h-36}" rx="5" fill="${color}"/>${textBlock(label,x+42,y+48,23,palette.white,700)}${textBlock(detail,x+42,y+88,17,palette.muted,500)}`;
}
function diagram(kind,p){
 const pulse=(p*6)%1, dotX=120+760*pulse;
 if(kind==="retail")return `
 ${card(55,260,420,180,"KEYWORD SEARCH","Text match only",palette.amber,p<.25)}
 ${card(605,260,420,180,"VISUAL INTENT","Find by look + meaning",palette.green,p>=.25)}
 <path d="M475 350 H590" stroke="${palette.cyan}" stroke-width="8" stroke-linecap="round"/><path d="M570 330 L595 350 L570 370" fill="none" stroke="${palette.cyan}" stroke-width="8"/>
 ${card(140,590,800,210,"RELEVANT PRODUCTS","Image • description • user intent",palette.purple,p>.55)}
 <circle cx="${dotX}" cy="920" r="13" fill="${palette.cyan}"/><path d="M120 920 H960" stroke="${palette.muted}" stroke-width="3" opacity=".5"/>`;
 if(kind==="embedding")return `
 ${card(65,250,430,175,"PRODUCT IMAGE","Pixels → visual features",palette.blue,p<.35)}
 ${card(585,250,430,175,"PRODUCT TEXT","Description → language features",palette.purple,p<.65)}
 <path d="M280 440 V535 H540 M800 440 V535 H540 V585" fill="none" stroke="${palette.cyan}" stroke-width="6"/>
 ${card(190,610,700,190,"SHARED VECTOR SPACE","Image and text become comparable vectors",palette.green,p>.55)}
 <g transform="translate(540 900)"><circle r="100" fill="none" stroke="${palette.blue}" stroke-width="3"/><ellipse rx="100" ry="38" fill="none" stroke="${palette.purple}" stroke-width="3" transform="rotate(45)"/><ellipse rx="100" ry="38" fill="none" stroke="${palette.cyan}" stroke-width="3" transform="rotate(-45)"/><circle cx="${Math.cos(p*6.28)*55}" cy="${Math.sin(p*6.28)*35}" r="13" fill="${palette.green}"/></g>`;
 if(kind==="retrieval")return `
 ${card(55,245,300,150,"QUERY VECTOR","User intent",palette.cyan,p<.3)}
 <path d="M355 320 H455" stroke="${palette.cyan}" stroke-width="7"/><path d="M435 300 L460 320 L435 340" fill="none" stroke="${palette.cyan}" stroke-width="7"/>
 ${card(465,245,555,150,"ANN INDEX","Search millions of vectors",palette.blue,p>.2)}
 <g>${Array.from({length:18},(_,i)=>{const x=125+(i%6)*165,y=570+Math.floor(i/6)*125,active=i===Math.floor(p*18);return `<circle cx="${x}" cy="${y}" r="${active?31:20}" fill="${active?palette.green:palette.panel2}" stroke="${active?palette.green:palette.blue}" stroke-width="3"/>`;}).join("")}</g>
 <path d="M540 405 V510" stroke="${palette.purple}" stroke-width="6"/><text x="540" y="1010" text-anchor="middle" font-size="25" fill="${palette.green}" font-weight="700">TOP-K CANDIDATES</text>`;
 if(kind==="ranking")return `
 ${card(55,245,970,135,"RETRIEVED CANDIDATES","A shortlist enters the ranking model",palette.blue,p<.3)}
 ${["USER CONTEXT","INVENTORY","PRICE SIGNAL"].map((x,i)=>card(65+i*330,475,290,155,x,["Preferences + clicks","Stock availability","Value + margin"][i],[palette.cyan,palette.green,palette.amber][i],p>.2+i*.18)).join("")}
 <path d="M210 640 V740 H540 M540 640 V740 M870 640 V740" fill="none" stroke="${palette.purple}" stroke-width="5"/>
 ${card(180,760,720,155,"NEURAL RERANKER","Score, sort and return the best matches",palette.purple,p>.6)}
 `;
 if(kind==="delivery")return `
 ${card(65,265,390,180,"ORIGIN SERVICE","Full ranking system",palette.blue,p<.3)}
 ${card(625,265,390,180,"EDGE CACHE","Nearby cached response",palette.green,p>.3)}
 <path d="M455 355 H610" stroke="${palette.cyan}" stroke-width="7"/><path d="M590 335 L615 355 L590 375" fill="none" stroke="${palette.cyan}" stroke-width="7"/>
 ${card(190,600,700,190,"FAST RESPONSE","Serve results close to the user",palette.amber,p>.55)}
 <path d="M540 455 V580" stroke="${palette.green}" stroke-width="6"/><circle cx="${540+Math.sin(p*6.28)*120}" cy="900" r="18" fill="${palette.cyan}"/><path d="M250 900 H830" stroke="${palette.muted}" stroke-width="3" opacity=".5"/>`;
 if(kind==="agent")return `
 ${["PLAN","TOOL","OBSERVE","ACT"].map((x,i)=>{const xx=45+i*260;return card(xx,450,230,190,x,["Break down task","Call API / DB","Read result","Choose next step"][i],[palette.cyan,palette.blue,palette.purple,palette.green][i],Math.floor(p*4)===i);}).join("")}
 <path d="M275 545 H300 M535 545 H560 M795 545 H820" stroke="${palette.cyan}" stroke-width="7"/><path d="M800 525 L825 545 L800 565" fill="none" stroke="${palette.cyan}" stroke-width="7"/>
 <text x="540" y="820" text-anchor="middle" font-size="26" fill="${palette.muted}">FEEDBACK LOOP</text>`;
 return `
 ${card(70,265,410,180,"INPUT","Signals and context",palette.cyan,p<.25)}
 ${card(600,265,410,180,"PROCESS","Model / system logic",palette.purple,p>.25&&p<.7)}
 <path d="M480 355 H585" stroke="${palette.cyan}" stroke-width="7"/><path d="M565 335 L590 355 L565 375" fill="none" stroke="${palette.cyan}" stroke-width="7"/>
 ${card(190,625,700,180,"OUTPUT","Measured result and feedback",palette.green,p>.7)}
 <path d="M805 445 V570 H540 V610" fill="none" stroke="${palette.green}" stroke-width="5"/>`;
}
export async function renderConceptFrames({job,segment,workDir,index,duration,backgroundPath=null,fps=8}){
 const dir=path.join(workDir,`frames-${String(index+1).padStart(2,"0")}`);await fs.mkdir(dir,{recursive:true});
 const kind=classify([job.title,job.topic,segment.visualPrompt,segment.narration,segment.onScreenText].join(" "));
 const heading=String(segment.onScreenText||segment.visualPrompt||job.title).slice(0,90);
 const sub=String(segment.narration||"").slice(0,140);
 const count=Math.max(1,Math.ceil(duration*fps));
 for(let frame=0;frame<count;frame++){
  const p=frame/Math.max(1,count-1),bar=Math.round(900*p);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${palette.bg}"/><stop offset="1" stop-color="#142747"/></linearGradient></defs><rect width="540" height="960" fill="url(#bg)"/><circle cx="470" cy="210" r="190" fill="${palette.blue}" opacity=".07"/><text x="84" y="130" fill="${palette.cyan}" font-size="30" font-weight="700" letter-spacing="3">AIWITHBH@I  /  ENGINEERING EXPLAINED</text><text x="84" y="260" fill="${palette.white}" font-size="52" font-weight="700">${esc(heading.slice(0,48))}</text><text x="84" y="330" fill="${palette.muted}" font-size="30">${esc(job.topic||job.title).slice(0,64)}</text>${diagram(kind,p)}<rect x="84" y="1500" width="912" height="16" rx="4" fill="#29445f"/><rect x="42" y="1040" width="${Math.max(16,912*p)}" height="16" rx="4" fill="${palette.cyan}"/><text x="84" y="1660" fill="${palette.white}" font-size="38" font-weight="600">${esc(sub.slice(0,54))}</text><text x="84" y="1740" fill="${palette.muted}" font-size="28">${esc(segment.cameraMotion||"Animated technical walkthrough").slice(0,70)}</text></svg>`;
  let image=sharp(Buffer.from(svg)).resize(540,960);
  if(backgroundPath){try{const bg=await sharp(backgroundPath).resize(540,960,{fit:"cover"}).modulate({brightness:.28}).png().toBuffer();image=sharp(bg).composite([{input:Buffer.from(svg)}]);}catch{/* use diagram-only fallback */}}
  await image.png().toFile(path.join(dir,`frame-${String(frame).padStart(4,"0")}.png`));
 }
 return {dir,count,fps,kind};
}
