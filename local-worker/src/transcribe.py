import json, os, sys
from faster_whisper import WhisperModel

def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python transcribe.py <audio-or-video-file>")
    model = WhisperModel(os.getenv("WHISPER_MODEL", "small.en"), device="cpu", compute_type="int8")
    segments, info = model.transcribe(sys.argv[1], beam_size=5, vad_filter=True, word_timestamps=True)
    rows = []
    words = []
    for segment in segments:
        rows.append({"start": float(segment.start), "end": float(segment.end), "text": segment.text.strip()})
        for word in (segment.words or []):
            token = str(word.word or "").strip()
            if token:
                words.append({"start": float(word.start), "end": float(word.end), "text": token})
    text = " ".join(x["text"] for x in rows).strip()
    if not text or not words:
        raise SystemExit("Speech recognition returned no usable word-level timestamps.")
    print(json.dumps({"text": text, "language": info.language, "duration": info.duration, "segments": rows, "words": words}, ensure_ascii=False))

if __name__ == "__main__":
    main()
