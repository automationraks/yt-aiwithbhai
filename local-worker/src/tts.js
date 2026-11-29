import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

function retryDelayFromMessage(message, retryAfterHeader) {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
    const date = Date.parse(retryAfterHeader);
    if (Number.isFinite(date) && date > Date.now()) return date - Date.now();
  }
  const match = String(message || "").match(/retry in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
  if (!match) return 0;
  return Math.ceil(((Number(match[1] || 0) * 3600) + (Number(match[2] || 0) * 60) + Number(match[3] || 0)) * 1000);
}

function isGeminiCapacityError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return error?.status === 429 || error?.status === 503 ||
    /quota|rate.?limit|resource_exhausted|too many requests|capacity|overloaded/.test(message);
}

async function synthesizeWithGemini({ text, apiKey, model, voice, language }) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey);
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: "Read the narration verbatim. Do not add, omit, paraphrase, summarize, or announce anything.\n\n" + text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { languageCode: language || "en-IN", voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || "Kore" } } }
      }
    }),
    signal: AbortSignal.timeout(120000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || "Gemini TTS failed (" + response.status + ").");
    error.status = response.status;
    error.retryAfterMs = retryDelayFromMessage(error.message, response.headers.get("retry-after"));
    throw error;
  }
  const part = payload?.candidates?.[0]?.content?.parts?.find(p => p?.inlineData?.data);
  if (!part) throw new Error("Gemini TTS returned no audio part.");
  return { audio: Buffer.from(part.inlineData.data, "base64"), mimeType: part.inlineData.mimeType || "audio/L16;codec=pcm;rate=24000", provider: "gemini" };
}

function synthesizeWithFallback({ text, provider, python, voice, piperModel }) {
  return new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL("./fallback_tts.py", import.meta.url));
    const child = spawn(python || "python", [script, provider, voice || "", piperModel || ""], { stdio: ["pipe", "pipe", "pipe"] });
    const audio = [], errors = [];
    let byteCount = 0;
    const timeout = setTimeout(() => child.kill("SIGKILL"), 180000);
    child.stdout.on("data", chunk => { audio.push(chunk); byteCount += chunk.length; });
    child.stderr.on("data", chunk => errors.push(chunk));
    child.on("error", error => { clearTimeout(timeout); reject(error); });
    child.on("close", code => {
      clearTimeout(timeout);
      if (code !== 0 || byteCount < 1000) {
        reject(new Error(provider + " TTS failed (exit " + code + "): " + Buffer.concat(errors).toString("utf8").slice(-1200)));
        return;
      }
      resolve({ audio: Buffer.concat(audio), mimeType: "audio/L16;codec=pcm;rate=24000", provider });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(text);
  });
}

export async function synthesizeApprovedScript({ text, apiKey, model, voice, language, python, edgeVoice, piperModel }) {
  if (!text || !apiKey) throw new Error("Approved script and GEMINI_API_KEY are required.");
  try {
    return await synthesizeWithGemini({ text, apiKey, model, voice, language });
  } catch (geminiError) {
    if (!isGeminiCapacityError(geminiError)) throw geminiError;
    let edgeError;
    try {
      const result = await synthesizeWithFallback({
        text, provider: "edge", python, voice: edgeVoice || "en-IN-PrabhatNeural", piperModel
      });
      return { ...result, fallbackReason: geminiError.message.slice(0, 500) };
    } catch (error) {
      edgeError = error;
    }
    try {
      const result = await synthesizeWithFallback({
        text, provider: "piper", python, voice: "", piperModel
      });
      return { ...result, fallbackReason: (geminiError.message + "; Edge fallback unavailable: " + edgeError.message).slice(0, 900) };
    } catch (piperError) {
      const combined = new Error(
        "Gemini TTS capacity error: " + geminiError.message +
        ". Edge fallback: " + edgeError.message +
        ". Piper fallback: " + piperError.message
      );
      combined.status = piperError.status || geminiError.status;
      combined.retryAfterMs = Math.max(Number(geminiError.retryAfterMs) || 0, retryDelayFromMessage(geminiError.message));
      throw combined;
    }
  }
}
