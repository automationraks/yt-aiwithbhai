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

function xmlEscape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

async function synthesizeWithGemini({ text, apiKey, model, voice, language }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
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
    const error = new Error(payload?.error?.message || `Gemini TTS failed (${response.status}).`);
    error.status = response.status;
    error.retryAfterMs = retryDelayFromMessage(error.message, response.headers.get("retry-after"));
    throw error;
  }
  const part = payload?.candidates?.[0]?.content?.parts?.find(p => p?.inlineData?.data);
  if (!part) throw new Error("Gemini TTS returned no audio part.");
  return { audio: Buffer.from(part.inlineData.data, "base64"), mimeType: part.inlineData.mimeType || "audio/L16;codec=pcm;rate=24000", provider: "gemini" };
}

async function synthesizeWithAzure({ text, apiKey, region, voice, language }) {
  if (!apiKey || !region) throw new Error("Azure Speech fallback requires AZURE_SPEECH_KEY and AZURE_SPEECH_REGION.");
  const locale = language || "en-IN";
  const selectedVoice = voice || (locale.toLowerCase().startsWith("en-in") ? "en-IN-PrabhatNeural" : "en-US-JennyNeural");
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${xmlEscape(locale)}"><voice name="${xmlEscape(selectedVoice)}">${xmlEscape(text)}</voice></speak>`;
  const response = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm",
      "User-Agent": "AIWithBhaiStudio"
    },
    body: ssml,
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 1000);
    const error = new Error(`Azure Speech TTS failed (${response.status}): ${detail || response.statusText}`);
    error.status = response.status;
    error.retryAfterMs = retryDelayFromMessage(detail, response.headers.get("retry-after"));
    throw error;
  }
  return { audio: Buffer.from(await response.arrayBuffer()), mimeType: "audio/L16;codec=pcm;rate=24000", provider: "azure" };
}

export async function synthesizeApprovedScript({ text, apiKey, model, voice, language, azureApiKey, azureRegion, azureVoice }) {
  if (!text || !apiKey) throw new Error("Approved script and GEMINI_API_KEY are required.");
  try {
    return await synthesizeWithGemini({ text, apiKey, model, voice, language });
  } catch (geminiError) {
    if (!isGeminiCapacityError(geminiError)) throw geminiError;
    if (!azureApiKey || !azureRegion) {
      geminiError.retryAfterMs = Math.max(Number(geminiError.retryAfterMs) || 0, retryDelayFromMessage(geminiError.message));
      throw geminiError;
    }
    try {
      const result = await synthesizeWithAzure({ text, apiKey: azureApiKey, region: azureRegion, voice: azureVoice, language });
      return { ...result, fallbackReason: geminiError.message.slice(0, 500) };
    } catch (azureError) {
      const combined = new Error(`Gemini TTS capacity error: ${geminiError.message}. Azure fallback also failed: ${azureError.message}`);
      combined.status = azureError.status;
      combined.retryAfterMs = Math.max(Number(geminiError.retryAfterMs) || 0, Number(azureError.retryAfterMs) || 0, retryDelayFromMessage(geminiError.message));
      throw combined;
    }
  }
}
