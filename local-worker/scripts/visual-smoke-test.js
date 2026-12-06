import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {renderConceptFrames} from "../src/visual-storyboard.js";
import {validateSceneDuration} from "../src/renderer.js";
const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiwithbhai-visual-test-"));
try{
 const cases=[
  ["RAG retrieval","A user query is embedded, sent to vector retrieval, then relevant context is returned.",["User query","Embedding model","Vector search","Retrieved context"],"retrieval-flow"],
  ["Model serving","The request reaches the model runtime, inference executes on the GPU, and the response returns.",["API request","Model runtime","GPU inference","Generated response"],"model-flow"],
  ["Event processing","An incoming event enters the message queue and a consumer processes it.",["Incoming event","Message queue","Consumer service"],"event-flow"],
  ["API code path","The API validates JSON, runs the service function and returns the response.",["JSON request","Validation","Service function","API response"],"code-flow"],
  ["Identity security","The gateway checks identity, validates permissions and applies the access policy.",["User identity","Authentication","Permission check","Access policy"],"security-flow"],
  ["System architecture","The client request passes through a gateway to the service and database.",["Client request","API gateway","Application service","Database"],"architecture-flow"]
 ];
 for(const duration of [3,4.5,6,6.01])if(validateSceneDuration(duration)!==duration)throw new Error("Valid 10-scene duration was changed.");
 for(const duration of [0,-1,6.02,NaN]){let rejected=false;try{validateSceneDuration(duration);}catch{rejected=true;}if(!rejected)throw new Error("Invalid scene duration was accepted: "+duration);}
 const kinds=new Set();
 for(let i=0;i<cases.length;i++){
  const [title,narration,diagramNodes,expected]=cases[i];
  const result=await renderConceptFrames({job:{title,topic:title},segment:{visualPrompt:narration,narration,onScreenText:title,diagramNodes},workDir:root,index:i,duration:3,fps:4});
  if(result.kind!==expected)throw new Error(`Expected ${expected} scene but received ${result.kind}`);
  kinds.add(result.kind);
  if(result.count!==12)throw new Error("Unexpected storyboard frame count.");
  const files=(await fs.readdir(result.dir)).filter(x=>x.endsWith(".png")).sort();
  if(files.length!==12)throw new Error("Storyboard did not generate all expected frames.");
  const meta=await sharp(path.join(result.dir,files[0])).metadata();
  if(meta.width!==540||meta.height!==960)throw new Error("Storyboard frame is not 9:16 portrait.");
  const first=await fs.readFile(path.join(result.dir,"frame-0000.png"));
  const middle=await fs.readFile(path.join(result.dir,"frame-0006.png"));
  const last=await fs.readFile(path.join(result.dir,"frame-0011.png"));
  if(first.equals(middle)||middle.equals(last))throw new Error("Diagram state did not animate as narration progress advanced.");
 }
 if(kinds.size!==cases.length)throw new Error("Technical diagram categories were not differentiated.");
 console.log("Animated diagram smoke tests passed: "+cases.length+" technical categories, "+(cases.length*12)+" portrait frames, narration-progress highlighting and changing diagram states.");
}finally{await fs.rm(root,{recursive:true,force:true});}
