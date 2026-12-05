import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
export async function synthesizeApprovedScript({text,python,edgeVoice}){
 if(!String(text??"").trim())throw new Error("Approved narration is empty.");
 return new Promise((resolve,reject)=>{
  const script=fileURLToPath(new URL("./fallback_tts.py",import.meta.url));
  const voice=edgeVoice||"en-US-GuyNeural";
  const child=spawn(python||"python",[script,"edge",voice,""],{stdio:["pipe","pipe","pipe"]});
  const audio=[],errors=[];let bytes=0;const timeout=setTimeout(()=>child.kill("SIGKILL"),180000);
  child.stdout.on("data",chunk=>{audio.push(chunk);bytes+=chunk.length;});child.stderr.on("data",chunk=>errors.push(chunk));
  child.on("error",error=>{clearTimeout(timeout);reject(error);});
  child.on("close",code=>{clearTimeout(timeout);if(code!==0||bytes<1000){reject(new Error("Required American English male Edge TTS voice "+voice+" failed (exit "+code+"): "+Buffer.concat(errors).toString("utf8").slice(-1000)));return;}resolve({audio:Buffer.concat(audio),mimeType:"audio/L16;codec=pcm;rate=24000",provider:"edge",voice});});
  child.stdin.on("error",()=>{});child.stdin.end(text);
 });
}
