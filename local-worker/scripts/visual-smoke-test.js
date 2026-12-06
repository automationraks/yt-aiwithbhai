import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {renderConceptFrames} from "../src/visual-storyboard.js";
import {validateSceneDuration} from "../src/renderer.js";
const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiwithbhai-visual-test-"));
try{
 const cases=[
  ["Customer analytics dashboard","Conversion, revenue and latency metrics chart","dashboard"],
  ["Developer API debugging","JSON request and SQL query in terminal","terminal"],
  ["GPU model serving","Inference requests flowing through datacenter servers","datacenter"],
  ["Human in the loop","Engineer reviews a fraud alert with customer context","human"],
  ["Mobile product experience","Customer uses a phone app checkout interface","product"],
  ["Before and after comparison","Manual failure and automated risk detection improvement","comparison"],
  ["Streaming vector data","Embedding vectors and retrieval similarity signals","datastream"],
  ["Pipeline workflow stages","Ingest, understand, decide and deliver sequence","timeline"]
 ];
 const kinds=new Set();
for(const duration of [3,4.5,6,6.01])if(validateSceneDuration(duration)!==duration)throw new Error("Valid 10-scene duration was changed.");
for(const duration of [0,-1,6.02,NaN]){let rejected=false;try{validateSceneDuration(duration);}catch{rejected=true;}if(!rejected)throw new Error("Invalid scene duration was accepted: "+duration);}
 for(let i=0;i<cases.length;i++){
  const [title,narration,expected]=cases[i];
  const result=await renderConceptFrames({job:{title,topic:title},segment:{visualPrompt:narration,narration,onScreenText:title,diagramNodes:["Client request","Routing layer","Target service"]},workDir:root,index:i,duration:2,fps:2});
  if(result.kind!==expected)throw new Error(`Expected ${expected} scene but received ${result.kind}`);
  kinds.add(result.kind);
  if(result.count!==4)throw new Error("Unexpected storyboard frame count.");
  const files=(await fs.readdir(result.dir)).filter(x=>x.endsWith(".png"));
  if(files.length!==4)throw new Error("Storyboard did not generate all expected frames.");
  const meta=await sharp(path.join(result.dir,files[0])).metadata();
  if(meta.width!==540||meta.height!==960)throw new Error("Storyboard frame is not 9:16 portrait.");
 }
 // Uploaded photo assets must be visibly composited into the scene frames.
 const uploaded=path.join(root,"uploaded-scene.png");
 await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ff00ff"/><stop offset="1" stop-color="#00ffff"/></linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/></svg>`)).png().toFile(uploaded);
 const diagram=await renderConceptFrames({job:{title:"Architecture flow verification"},segment:{visualPrompt:"Client request passes through a load balancer to an API service",narration:"The load balancer selects an API service",onScreenText:"Request routing",diagramNodes:["Client request","Load balancer","API service"]},workDir:root,index:9,duration:2,fps:2,imagePath:uploaded});
 const pixel=await sharp(path.join(diagram.dir,"frame-0000.png")).extract({left:260,top:500,width:1,height:1}).removeAlpha().raw().toBuffer();
 if(pixel[0]<30||pixel[1]<30||pixel[2]<30)throw new Error("Uploaded scene image was not composited into the rendered frame: "+Array.from(pixel).join(","));
 const firstFrame=await fs.readFile(path.join(diagram.dir,"frame-0000.png"));
 const lastFrame=await fs.readFile(path.join(diagram.dir,"frame-0003.png"));
 if(firstFrame.equals(lastFrame))throw new Error("Uploaded scene image remained static; pan/zoom animation was not applied.");
 if(kinds.size!==8)throw new Error("Visual scenes are not sufficiently varied.");
 console.log("Visual storyboard smoke test passed: 8 narration categories, 32 portrait frames, and animated uploaded-image pan/zoom with caption-only overlays.");
}finally{await fs.rm(root,{recursive:true,force:true});}
