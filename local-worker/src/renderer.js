import fs from "node:fs/promises";
import path from "node:path";
import {spawn} from "node:child_process";
import {analyzeUploadedImage,renderUploadedImageFrames} from "./image-animation.js";

function run(bin,args){return new Promise((resolve,reject)=>{const p=spawn(bin,args,{windowsHide:true});let err="";p.stderr.on("data",d=>err=(err+d.toString()).slice(-5000));p.on("error",reject);p.on("close",c=>c===0?resolve():reject(new Error(`${path.basename(bin)} exited ${c}: ${err}`)));});}
function capture(bin,args){return new Promise((resolve,reject)=>{const p=spawn(bin,args,{windowsHide:true});let out="",err="";p.stdout.on("data",d=>out+=d);p.stderr.on("data",d=>err+=d);p.on("error",reject);p.on("close",c=>c===0?resolve(out):reject(new Error(err)));});}
async function probe(ffprobe,file){return Number((await capture(ffprobe,["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",file])).trim());}
function lines(text,max=25){const out=[];let line="";for(const word of String(text??"").split(/\s+/)){if((line+" "+word).trim().length>max&&line){out.push(line);line=word;}else line=(line+" "+word).trim();}if(line)out.push(line);return out.slice(0,6);}
function srtTime(seconds){const ms=Math.max(0,Math.round(seconds*1000)),h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),z=ms%1000;return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")},${String(z).padStart(3,"0")}`;}
export async function writeApprovedScriptSubtitles(script,duration,file){
 const words=String(script??"").trim().split(/\s+/).filter(Boolean);
 if(!words.length||!Number.isFinite(duration)||duration<=0)throw new Error("Cannot create approved-script subtitles without narration and duration.");
 const groups=[];
 for(let i=0;i<words.length;){
  let end=Math.min(words.length,i+7);
  const punctuation=words.slice(i,end).findIndex((word,index)=>index>=2&&/[.!?]["')\]]*$/.test(word));
  if(punctuation>=0)end=i+punctuation+1;
  groups.push({text:words.slice(i,end).join(" "),start:i/words.length*duration,end:end/words.length*duration,count:end-i});
  i=end;
 }
 const entries=groups.map((group,index)=>`${index+1}\n${srtTime(group.start)} --> ${srtTime(group.end)}\n${group.text}\n`);
 await fs.writeFile(file,entries.join("\n"),"utf8");
}
export async function writeSubtitles(transcription,file){const entries=[];let index=1;for(const row of transcription.segments){const words=lines(row.text,34);const span=(row.end-row.start)/Math.max(1,words.length);words.forEach((text,i)=>entries.push(`${index++}\n${srtTime(row.start+i*span)} --> ${srtTime(Math.min(row.end,row.start+(i+1)*span))}\n${text}\n`));}await fs.writeFile(file,entries.join("\n"),"utf8");}

// Fifteen storyboard scenes cover a 60-90 second explainer, so each scene lasts 4-6 seconds.
// Keep a small rounding tolerance for decimal segment boundaries.
export function validateSceneDuration(value){
 const duration=Number(value);
 if(!Number.isFinite(duration)||duration<=0||duration>6.01)throw new Error(`Invalid scene duration: expected >0 and <=6.01 seconds for a 15-scene video; received ${String(value)}.`);
 return duration;
}

export async function renderSegments({job,workDir,ffmpeg,ffprobe,sceneAssets,narrationAlignment}){
 if(!Array.isArray(sceneAssets)||sceneAssets.length!==job.segments.length||sceneAssets.length!==15)throw new Error("Rendering requires one uploaded source image for each of the 15 narration scenes.");
 const words=Array.isArray(narrationAlignment?.words)?narrationAlignment.words:[];
 if(!words.length)throw new Error("Word-level narration timestamps are required for image animation.");
 const clips=[],imageAnalyses=[];
 for(let i=0;i<job.segments.length;i++){
  const seg=job.segments[i],duration=validateSceneDuration(seg.durationSeconds);
  const asset=sceneAssets.find(item=>Number(item.sequence)===Number(seg.sequence));
  if(!asset?.buffer||!asset?.mimeType)throw new Error("Uploaded source image is missing for scene "+seg.sequence+".");
  const analysis=await analyzeUploadedImage({image:asset.buffer,mimeType:asset.mimeType,narration:seg.narration,sequence:seg.sequence});
  imageAnalyses.push({sequence:seg.sequence,summary:analysis.imageSummary,regionCount:analysis.regions.length,confidence:analysis.averageConfidence,regions:analysis.regions.map(region=>({label:region.label,cue:region.cue,confidence:region.confidence}))});
  const storyboard=await renderUploadedImageFrames({image:asset.buffer,mimeType:asset.mimeType,analysis,narration:seg.narration,wordTimestamps:words,sceneStart:Number(seg.startSeconds),sceneEnd:Number(seg.endSeconds),workDir,index:i,fps:8});
  const clip=path.join(workDir,`clip-${String(i+1).padStart(2,"0")}.mp4`);
  await run(ffmpeg,["-framerate",String(storyboard.fps),"-i",path.join(storyboard.dir,"frame-%04d.png"),"-vf","scale=1080:1920:flags=lanczos,format=yuv420p","-t",String(duration),"-an","-r","24","-c:v","libx264","-preset","veryfast","-crf","21","-pix_fmt","yuv420p","-movflags","+faststart","-y",clip]);
  clips.push(clip);
 }
 const list=path.join(workDir,"concat.txt");
 await fs.writeFile(list,clips.map(x=>"file '"+x.replaceAll("\\","/").replaceAll("'","'\\''")+"'").join("\n"),"utf8");
 const silent=path.join(workDir,"silent.mp4");
 await run(ffmpeg,["-f","concat","-safe","0","-i",list,"-c","copy","-y",silent]);
 return {clips,silent,duration:await probe(ffprobe,silent),imageAnalyses};
}
export async function muxFinal({silent,audio,subtitles,final,ffmpeg,ffprobe}){
 // Pad streams independently to 60.5s before using -shortest. This avoids
 // codec/container time-base rounding turning an intended 30.0s output into
 // a value fractionally below the strict 30s minimum.
 const minimumSafeDuration=60.5;
 const [videoDuration,audioDuration]=await Promise.all([probe(ffprobe,silent),probe(ffprobe,audio)]);
 if(!Number.isFinite(videoDuration)||!Number.isFinite(audioDuration)||videoDuration<=0||audioDuration<=0) {
  throw new Error("Cannot mux final video: invalid input stream duration.");
 }
 const videoPad=Math.max(0,minimumSafeDuration-videoDuration);
 const audioPad=Math.max(0,minimumSafeDuration-audioDuration);
 const subtitleFilter=`subtitles='${subtitles.replaceAll("\\","/").replaceAll(":","\\:")}'`;
 const videoFilters=[videoPad>0?`tpad=stop_mode=clone:stop_duration=${videoPad.toFixed(3)}`:null,subtitleFilter].filter(Boolean).join(",");
 const args=["-i",silent,"-i",audio,"-vf",videoFilters,"-map","0:v:0","-map","1:a:0"];
 if(audioPad>0)args.push("-af",`apad=pad_dur=${audioPad.toFixed(3)}`);
 args.push("-c:v","libx264","-preset","veryfast","-crf","21","-c:a","aac","-b:a","192k","-shortest","-movflags","+faststart","-y",final);
 await run(ffmpeg,args);
 const duration=await probe(ffprobe,final);
 if(!Number.isFinite(duration)||duration<60||duration>90)throw new Error(`Final duration ${duration.toFixed(3)}s outside allowed 60-90s (video input ${videoDuration.toFixed(3)}s, audio input ${audioDuration.toFixed(3)}s).`);
 return duration;
}
