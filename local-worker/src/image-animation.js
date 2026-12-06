import sharp from "sharp";

const VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const WIDTH = 540;
const HEIGHT = 960;

function config() {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new Error("Uploaded-image understanding requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
  return { account, token };
}

function extractText(result) {
  if (typeof result === "string") return result;
  if (typeof result?.response === "string") return result.response;
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(part => typeof part === "string" ? part : part?.text ?? "").join("\n");
  return JSON.stringify(result);
}

async function inspectWithVision(image, mimeType, narration, sequence) {
  const { account, token } = config();
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${VISION_MODEL}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      messages: [
        { role: "system", content: "You are a precise computer-vision analyst for technical explainer videos. Inspect the supplied original image, not an imagined replacement. Identify visible regions that can be highlighted while the exact narration is spoken. Return JSON only. Coordinates are normalized 0..1 relative to the ORIGINAL image: bbox=[left,top,width,height]. Do not invent invisible elements. A region must visibly exist in the image and be relevant to the narration." },
        { role: "user", content: [
          { type: "text", text: `Scene ${sequence}. Exact narration: "${narration}". Return {imageSummary:string,regions:[{label:string,cue:string,bbox:[number,number,number,number],confidence:number}]}. Provide 1-6 distinct visible regions in narration order. cue must be a short exact phrase from the narration that explains that region. Use a larger region only when a specific component cannot be isolated. If the image is irrelevant or contains no identifiable relevant region, return regions: []. Confidence is 0..1. Keep labels concise.` },
          { type: "image_url", image_url: { url: `data:${mimeType};base64,${image.toString("base64")}` } }
        ] }
      ],
      guided_json: {
        type: "object",
        properties: {
          imageSummary: { type: "string" },
          regions: { type: "array", items: { type: "object", properties: {
            label: { type: "string" }, cue: { type: "string" },
            bbox: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 },
            confidence: { type: "number", minimum: 0, maximum: 1 }
          }, required: ["label", "cue", "bbox", "confidence"], additionalProperties: false } }
        },
        required: ["imageSummary", "regions"], additionalProperties: false
      },
      max_tokens: 900,
      temperature: 0
    }),
    signal: AbortSignal.timeout(120000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) throw new Error(`Image understanding failed (${response.status}): ${JSON.stringify(payload?.errors ?? payload).slice(0, 700)}`);
  const raw = extractText(payload?.result ?? payload);
  let parsed;
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    parsed = JSON.parse(cleaned);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("Image understanding returned invalid JSON: " + raw.slice(0, 500));
    parsed = JSON.parse(match[0]);
  }
  const regions = (Array.isArray(parsed.regions) ? parsed.regions : []).map((region, index) => {
    const box = Array.isArray(region.bbox) ? region.bbox.map(Number) : [];
    const [x, y, w, h] = box;
    const confidence = Number(region.confidence);
    if (box.length !== 4 || !box.every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.001 || y + h > 1.001 || !Number.isFinite(confidence)) return null;
    return { id: index, label: String(region.label ?? `Region ${index + 1}`).slice(0, 70), cue: String(region.cue ?? "").slice(0, 180), bbox: [x, y, w, h], confidence: Math.max(0, Math.min(1, confidence)) };
  }).filter(Boolean).slice(0, 6);
  if (!regions.length) throw new Error(`Uploaded image for scene ${sequence} could not be matched to the narration. Upload a more relevant image; no replacement image was generated.`);
  const average = regions.reduce((sum, region) => sum + region.confidence, 0) / regions.length;
  if (average < 0.42) throw new Error(`Uploaded image for scene ${sequence} has low visual-analysis confidence (${average.toFixed(2)}). Review or replace it before rendering.`);
  return { imageSummary: String(parsed.imageSummary ?? "").slice(0, 500), regions, averageConfidence: Number(average.toFixed(3)) };
}

function words(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter(Boolean);
}

function cueWindow(cue, narrationWords) {
  const target = words(cue);
  if (!target.length) return null;
  for (let start = 0; start <= narrationWords.length - target.length; start++) {
    if (target.every((word, index) => narrationWords[start + index] === word)) return { start, end: start + target.length - 1 };
  }
  return null;
}

function svgOverlay({ regions, active, width, height, label, progress, sequence }) {
  const box = regions[active]?.pixelBox;
  const pulse = 0.72 + 0.28 * Math.sin(progress * Math.PI * 8);
  const dim = box ? `<defs><mask id="focus"><rect width="${width}" height="${height}" fill="white"/><rect x="${box.x - 10}" y="${box.y - 10}" width="${box.w + 20}" height="${box.h + 20}" rx="14" fill="black"/></mask></defs><rect width="${width}" height="${height}" fill="#05080d" opacity=".48" mask="url(#focus)"/><rect x="${box.x - 7}" y="${box.y - 7}" width="${box.w + 14}" height="${box.h + 14}" rx="14" fill="none" stroke="#ffc45c" stroke-width="4" opacity="${pulse}"/><rect x="${box.x - 13}" y="${box.y - 13}" width="${box.w + 26}" height="${box.h + 26}" rx="18" fill="none" stroke="#ffc45c" stroke-width="1.5" opacity=".45"/>` : "";
  const safeLabel = String(label ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#05080d" opacity=".06"/>${dim}<rect x="24" y="24" width="210" height="38" rx="19" fill="#0b121b" opacity=".92"/><text x="40" y="49" fill="#ffc45c" font-family="Arial" font-size="16" font-weight="700">SCENE ${String(sequence).padStart(2, "0")} · LIVE FOCUS</text><rect x="24" y="${height - 92}" width="${width - 48}" height="60" rx="12" fill="#080d14" opacity=".92"/><text x="44" y="${height - 55}" fill="#ffffff" font-family="Arial" font-size="22" font-weight="700">${safeLabel.slice(0, 58)}</text><rect x="24" y="${height - 20}" width="${(width - 48) * progress}" height="4" rx="2" fill="#ffc45c"/></svg>`);
}

export async function renderUploadedImageFrames({ image, mimeType, analysis, narration, wordTimestamps = [], sceneStart = 0, sceneEnd, workDir, index, fps = 8 }) {
  const meta = await sharp(image).metadata();
  if (!meta.width || !meta.height) throw new Error(`Uploaded image for scene ${index + 1} is unreadable.`);
  const scale = Math.min(WIDTH / meta.width, HEIGHT / meta.height);
  const drawWidth = Math.round(meta.width * scale), drawHeight = Math.round(meta.height * scale);
  const offsetX = Math.round((WIDTH - drawWidth) / 2), offsetY = Math.round((HEIGHT - drawHeight) / 2);
  const base = await sharp(image).rotate().resize(WIDTH, HEIGHT, { fit: "contain", background: "#05080d" }).png().toBuffer();
  const narrationTokens = words(narration);
  const spoken = wordTimestamps.filter(word => Number(word.end) > sceneStart && Number(word.start) < sceneEnd);
  const spokenTokens = spoken.map(word => words(word.text)[0] ?? "");
  const regions = analysis.regions.map(region => {
    const [x, y, w, h] = region.bbox;
    const cue = words(region.cue);
    let spokenStart = -1;
    for (let candidate = 0; cue.length && candidate <= spokenTokens.length - cue.length; candidate++) {
      if (cue.every((token, offset) => spokenTokens[candidate + offset] === token)) { spokenStart = candidate; break; }
    }
    const narrationMatch = cueWindow(region.cue, narrationTokens);
    if (!narrationMatch) throw new Error(`Image analysis cue for scene ${index + 1} did not match the approved narration: "${region.cue}". The image was not animated with an approximate timing guess.`);
    if (spokenStart < 0) spokenStart = Math.min(Math.max(0, spoken.length - 1), Math.round(narrationMatch.start / Math.max(1, narrationTokens.length) * spoken.length));
    const spokenEnd = Math.min(spoken.length - 1, spokenStart + Math.max(0, cue.length - 1));
    const first = spoken[spokenStart];
    const last = spoken[spokenEnd];
    return { ...region, start: first ? Math.max(sceneStart, Number(first.start)) : sceneStart + regionIndex / analysis.regions.length * (sceneEnd - sceneStart), end: last ? Math.min(sceneEnd, Number(last.end)) : sceneStart + (regionIndex + 1) / analysis.regions.length * (sceneEnd - sceneStart), pixelBox: { x: offsetX + x * drawWidth, y: offsetY + y * drawHeight, w: Math.max(18, w * drawWidth), h: Math.max(18, h * drawHeight) } };
  });
  regions.sort((a, b) => a.start - b.start);
  const duration = Math.max(0.1, sceneEnd - sceneStart), count = Math.ceil(duration * fps);
  const dir = `${workDir}/frames-${String(index + 1).padStart(2, "0")}`;
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(dir, { recursive: true });
  for (let frame = 0; frame < count; frame++) {
    const localTime = sceneStart + frame / fps;
    let active = 0;
    for (let regionIndex = 0; regionIndex < regions.length; regionIndex++) {
      if (localTime >= regions[regionIndex].start) active = regionIndex;
      else break;
    }
    const progress = Math.min(1, frame / Math.max(1, count - 1));
    const overlay = svgOverlay({ regions, active, width: WIDTH, height: HEIGHT, label: regions[active]?.label ?? "Explaining this visual", progress, sequence: index + 1 });
    const framePath = path.join(dir, `frame-${String(frame).padStart(4, "0")}.png`);
    await sharp(base).composite([{ input: overlay }]).png().toFile(framePath);
  }
  return { dir, count, fps, analysis };
}

export async function analyzeUploadedImage({ image, mimeType = "image/jpeg", narration, sequence }) {
  return inspectWithVision(image, mimeType, narration, sequence);
}
