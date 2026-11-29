import asyncio
import subprocess
import sys
import tempfile
from pathlib import Path

def main():
    if len(sys.argv) < 2:
        raise SystemExit("Usage: fallback_tts.py <edge|piper> [voice] [piper-model]")
    provider = sys.argv[1]
    voice = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else "en-IN-PrabhatNeural"
    model = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "./models/piper/en_US-lessac-medium.onnx"
    text = sys.stdin.read().strip()
    if not text:
        raise SystemExit("Narration text is empty.")

    with tempfile.TemporaryDirectory(prefix="aiwithbhai-tts-") as directory:
        root = Path(directory)
        if provider == "edge":
            import edge_tts
            mp3 = root / "speech.mp3"
            asyncio.run(edge_tts.Communicate(text, voice).save(str(mp3)))
            source = str(mp3)
        elif provider == "piper":
            wav = root / "speech.wav"
            subprocess.run(
                [sys.executable, "-m", "piper", "-m", model, "-f", str(wav), "--data-dir", str(Path(model).parent)],
                input=text, check=True, capture_output=True, text=True,
            )
            source = str(wav)
        else:
            raise SystemExit("Unsupported TTS provider: " + provider)

        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", source,
             "-f", "s16le", "-ar", "24000", "-ac", "1", "pipe:1"],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        sys.stdout.buffer.write(result.stdout)
        sys.stdout.buffer.flush()

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(type(error).__name__ + ": " + str(error), file=sys.stderr)
        raise
