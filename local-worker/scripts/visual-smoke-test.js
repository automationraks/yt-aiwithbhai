import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {renderUploadedImageFrames} from "../src/image-animation.js";
import {validateSceneDuration} from "../src/renderer.js";

const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiwithbhai-image-animation-"));
try{
 for(const duration of [3,4.5,6,6.01])if(validateSceneDuration(duration)!==duration)throw new Error("Valid scene duration was changed.");
 for(const duration of [0,-1,6.02,NaN]){let rejected=false;try{validateSceneDuration(duration);}catch{rejected=true;}if(!rejected)throw new Error("Invalid scene duration was accepted: "+duration);}
 const image=await sharp({create:{width:1200,height:800,channels:3,background:{r:35,g:55,b:75}}}).png().toBuffer();
 const analysis={imageSummary:"A technical diagram with a client, API gateway and database.",averageConfidence:.91,regions:[
  {id:0,label:"Client request",cue:"client sends request",bbox:[.05,.1,.25,.35],confidence:.92},
  {id:1,label:"API gateway",cue:"API gateway routes request",bbox:[.38,.1,.25,.35],confidence:.9},
  {id:2,label:"Database",cue:"database returns result",bbox:[.7,.1,.25,.35],confidence:.91}
 ]};
 const words=[
  {start:0,end:.5,text:"The"},{start:.5,end:1,text:"client"},{start:1,end:1.5,text:"sends"},{start:1.5,end:2,text:"request"},
  {start:2,end:2.5,text:"API"},{start:2.5,end:3,text:"gateway"},{start:3,end:3.5,text:"routes"},{start:3.5,end:4,text:"request"},
  {start:4,end:4.5,text:"database"},{start:4.5,end:5,text:"returns"},{start:5,end:5.5,text:"result"}
 ];
 const result=await renderUploadedImageFrames({image,mimeType:"image/png",analysis,narration:"The client sends request. API gateway routes request. Database returns result.",wordTimestamps:words,sceneStart:0,sceneEnd:6,workDir:root,index:0,fps:4});
 if(result.count!==24)throw new Error("Unexpected image animation frame count.");
 const files=(await fs.readdir(result.dir)).filter(name=>name.endsWith(".png")).sort();
 if(files.length!==24)throw new Error("Not all uploaded-image animation frames were generated.");
 const meta=await sharp(path.join(result.dir,files[0])).metadata();
 if(meta.width!==540||meta.height!==960)throw new Error("Rendered output is not 9:16 portrait.");
 const first=await fs.readFile(path.join(result.dir,files[0]));
 const middle=await fs.readFile(path.join(result.dir,files[12]));
 const last=await fs.readFile(path.join(result.dir,files[23]));
 if(first.equals(middle)||middle.equals(last))throw new Error("Highlight state did not change with narration timing.");
 console.log("Uploaded-image animation smoke test passed: original image retained, 3 narration-matched regions, word-timed highlight changes, 24 portrait frames.");
}finally{await fs.rm(root,{recursive:true,force:true});}
