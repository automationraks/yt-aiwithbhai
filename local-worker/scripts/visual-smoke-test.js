import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {renderConceptFrames} from "../src/visual-storyboard.js";
const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiwithbhai-visual-test-"));
try{
 const cases=[
  ["Multimodal retail product embeddings","Product image and text become shared vectors","embedding"],
  ["Two-stage retrieval ranking","Approximate nearest neighbor returns candidates","retrieval"],
  ["Neural re-ranking","Inventory, pricing and user context scores products","ranking"],
  ["Edge cache delivery","Serve ranked results close to the user","delivery"],
  ["AI agent workflow","Plan, tool call, observe and act","agent"]
 ];
 for(let i=0;i<cases.length;i++){
  const [title,narration,expected]=cases[i];
  const result=await renderConceptFrames({job:{title,topic:title},segment:{visualPrompt:narration,narration,onScreenText:title},workDir:root,index:i,duration:2,fps:2});
  if(result.kind!==expected)throw new Error(`Expected ${expected} scene but received ${result.kind}`);
  if(result.count!==4)throw new Error("Unexpected storyboard frame count.");
  const files=(await fs.readdir(result.dir)).filter(x=>x.endsWith(".png"));
  if(files.length!==4)throw new Error("Storyboard did not generate all expected frames.");
  const meta=await sharp(path.join(result.dir,files[0])).metadata();
  if(meta.width!==540||meta.height!==960)throw new Error("Storyboard frame is not 9:16 portrait.");
 }
 console.log("Visual storyboard smoke test passed: 5 scene types, 20 portrait frames.");
}finally{await fs.rm(root,{recursive:true,force:true});}
