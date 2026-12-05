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
  const result=await renderConceptFrames({job:{title,topic:title},segment:{visualPrompt:narration,narration,onScreenText:title},workDir:root,index:i,duration:2,fps:2});
  if(result.kind!==expected)throw new Error(`Expected ${expected} scene but received ${result.kind}`);
  kinds.add(result.kind);
  if(result.count!==4)throw new Error("Unexpected storyboard frame count.");
  const files=(await fs.readdir(result.dir)).filter(x=>x.endsWith(".png"));
  if(files.length!==4)throw new Error("Storyboard did not generate all expected frames.");
  const meta=await sharp(path.join(result.dir,files[0])).metadata();
  if(meta.width!==540||meta.height!==960)throw new Error("Storyboard frame is not 9:16 portrait.");
 }
 if(kinds.size!==8)throw new Error("Visual scenes are not sufficiently varied.");
 console.log("Visual storyboard smoke test passed: 8 distinct scene types, 32 portrait frames.");
}finally{await fs.rm(root,{recursive:true,force:true});}
