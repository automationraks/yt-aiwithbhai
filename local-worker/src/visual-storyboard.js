import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const esc=value=>String(value??"").replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
const clean=value=>String(value??"").replace(/[^\p{L}\p{N} .,:!?+%/()_-]/gu," ").replace(/\s+/g," ").trim();
const wrap=(value,max=26,limit=2)=>{
 const words=clean(value).split(/\s+/),lines=[];let line="";
 for(const word of words){if((line+" "+word).trim().length>max&&line){lines.push(line);line=word;}else line=(line+" "+word).trim();}
 if(line)lines.push(line);return lines.slice(0,limit);
};
const colors={bg:"#090b0f",panel:"#151a22",panelActive:"#28251d",line:"#56616d",muted:"#9ba6b2",white:"#f1f4f7",amber:"#efb64f",green:"#8fcea8",cyan:"#70c9d5"};
const text=(value,x,y,size,color=colors.white,weight=600,anchor="start")=>wrap(value,31,2).map((line,i)=>`<text x="${x}" y="${y+i*size*1.22}" text-anchor="${anchor}" font-size="${size}" font-family="Arial,sans-serif" font-weight="${weight}" fill="${color}">${esc(line)}</text>`).join("");
function nodeLabels(segment){
 const raw=Array.isArray(segment.diagramNodes)?segment.diagramNodes:[];
 const labels=raw.map(v=>clean(v).slice(0,34)).filter(Boolean).slice(0,4);
 if(labels.length>=2)return labels;
 const narration=clean(segment.narration);
 const fallback=Array.isArray(segment.visualSteps)?segment.visualSteps:[];
 const steps=fallback.map(v=>clean(v).slice(0,34)).filter(Boolean).slice(0,4);
 if(steps.length>=2)return steps;
 if(/retriev|vector|embedding|rag|similarity/i.test(narration))return ["User query","Embedding model","Vector retrieval","Context returned"];
 if(/token|llm|model|inference|prompt/i.test(narration))return ["Input request","Model runtime","Inference step","Generated output"];
 if(/database|cache|storage|persist|write|read/i.test(narration))return ["Application request","Data access","Database operation","Result returned"];
 if(/queue|event|message|stream|kafka/i.test(narration))return ["Incoming event","Message queue","Consumer service","Processed event"];
 return ["Incoming request","Processing step","Decision or action","Result returned"];
}
function sceneKind(segment){
 const s=(String(segment.visualType??"")+" "+String(segment.visualPrompt??"")+" "+String(segment.narration??"")).toLowerCase();
 if(/code|api|json|sql|query|function|token/.test(s))return "code-flow";
 if(/retriev|vector|embedding|rag|search/.test(s))return "retrieval-flow";
 if(/model|inference|gpu|serving/.test(s))return "model-flow";
 if(/event|queue|stream|message/.test(s))return "event-flow";
 if(/security|auth|identity|permission|policy/.test(s))return "security-flow";
 return "architecture-flow";
}
function renderDiagramFrame({job,segment,index,p,kind,labels}){
 const count=labels.length,active=Math.min(count-1,Math.floor(p*count)),next=Math.min(count-1,active+1);
 const top=420,nodeX=105,nodeW=870,nodeH=132,gap=82;
 const nodes=labels.map((label,i)=>{
  const y=top+i*(nodeH+gap),isActive=i===active,visible=p>=(i/count)*.42;
  const opacity=visible?1:.25,stroke=isActive?colors.amber:colors.line,fill=isActive?colors.panelActive:colors.panel;
  const sub=i===0?"INPUT":i===count-1?"OUTPUT":"SYSTEM STEP";
  const pulse=isActive?(0.78+0.22*Math.sin(p*Math.PI*10)).toFixed(3):"1";
  return `<g opacity="${opacity}"><rect x="${nodeX}" y="${y}" width="${nodeW}" height="${nodeH}" rx="24" fill="${fill}" stroke="${stroke}" stroke-width="${isActive?5:2}" opacity="${pulse}"/><circle cx="160" cy="${y+66}" r="27" fill="${isActive?colors.amber:"#293440"}"/><text x="160" y="${y+75}" text-anchor="middle" font-family="Arial" font-size="25" font-weight="700" fill="${isActive?"#111820":colors.white}">${String(i+1).padStart(2,"0")}</text><text x="215" y="${y+58}" font-family="Arial" font-size="31" font-weight="700" fill="${colors.white}">${esc(wrap(label,30,1)[0]??"")}</text><text x="215" y="${y+96}" font-family="Arial" font-size="16" letter-spacing="2" fill="${isActive?colors.amber:colors.muted}">${sub}</text>${isActive?`<rect x="nodeX" y="${y+nodeH-7}" width="${Math.max(80,nodeW*p)}" height="5" rx="2" fill="${colors.amber}"/>`:""}</g>`;
 }).join("");
 const connectors=labels.slice(0,-1).map((_,i)=>{
  const y1=top+i*(nodeH+gap)+nodeH,y2=y1+gap-10,lit=i<active;
  const x=540,packetY=y1+12+((p*count-i)%1)*(gap-24);
  return `<path d="M${x} ${y1} V${y2}" fill="none" stroke="${lit?colors.green:colors.line}" stroke-width="${lit?7:4}" stroke-linecap="round" stroke-dasharray="${lit?"none":"9 12"}"/><path d="M${x-12} ${y2-13} L${x} ${y2} L${x+12} ${y2-13}" fill="none" stroke="${lit?colors.green:colors.line}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>${i===active? `<circle cx="${x}" cy="${Math.min(y2-10,packetY)}" r="12" fill="${colors.amber}"><animate attributeName="r" values="8;14;8" dur="0.8s" repeatCount="indefinite"/></circle>`:""}`;
 }).join("");
 const activeLabel=labels[active]??"System step";
 const headline=clean(segment.onScreenText||activeLabel||job.title).slice(0,62);
 const narration=clean(segment.narration);
 const narrationLine=wrap(narration,66,2).join(" ");
 const progressWidth=Math.max(8,936*p);
 const visualPrompt=clean(segment.visualPrompt);
 const detail=visualPrompt&&visualPrompt.toLowerCase()!==narration.toLowerCase()?wrap(visualPrompt,66,1)[0]:"";
 return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
 <defs><linearGradient id="background" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#080a0e"/><stop offset="1" stop-color="#151a22"/></linearGradient><pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#aeb8c2" stroke-opacity=".055" stroke-width="1"/></pattern><filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="9" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
 <rect width="1080" height="1920" fill="url(#background)"/><rect width="1080" height="1920" fill="url(#grid)"/>
 <text x="72" y="100" fill="${colors.amber}" font-size="22" font-family="Arial" font-weight="700" letter-spacing="2">AIWITHBH@I  /  SYSTEM DESIGN</text>
 ${text(job.title,72,174,38,colors.white,700)}
 <rect x="72" y="225" width="936" height="94" rx="18" fill="#111821" stroke="#303b47" stroke-width="2"/>
 ${text(headline,105,284,28,colors.amber,700)}
 <text x="105" y="365" fill="${colors.muted}" font-family="Arial" font-size="18" letter-spacing="2">${kind.toUpperCase().replaceAll("-","  /  ")}</text>
 ${connectors}${nodes}
 <rect x="72" y="1465" width="936" height="6" rx="3" fill="#303943"/><rect x="72" y="1465" width="${progressWidth}" height="6" rx="3" fill="${colors.amber}"/>
 ${text("WHAT THE NARRATOR IS EXPLAINING",72,1540,18,colors.cyan,700)}
 ${text(narrationLine,72,1600,26,colors.white,550)}
 ${detail?text(detail,72,1700,18,colors.muted,500):""}
 <text x="72" y="1840" fill="${colors.muted}" font-family="Arial" font-size="18">SCENE ${String(index+1).padStart(2,"0")}  ·  ${String(active+1).padStart(2,"0")} / ${String(count).padStart(2,"0")} ACTIVE</text>
 <circle cx="1000" cy="100" r="5" fill="${colors.amber}" filter="url(#glow)"/>
 </svg>`;
}
export async function renderConceptFrames({job,segment,workDir,index,duration,fps=8}){
 const dir=path.join(workDir,`frames-${String(index+1).padStart(2,"0")}`);await fs.mkdir(dir,{recursive:true});
 const labels=nodeLabels(segment),kind=sceneKind(segment),count=Math.max(1,Math.ceil(duration*fps));
 for(let frame=0;frame<count;frame++){
  const p=frame/Math.max(1,count-1);
  const svg=renderDiagramFrame({job,segment,index,p,kind,labels});
  const framePath=path.join(dir,`frame-${String(frame).padStart(4,"0")}.png`);
  await sharp(Buffer.from(svg)).resize(540,960).png().toFile(framePath);
 }
 return {dir,count,fps,kind};
}
