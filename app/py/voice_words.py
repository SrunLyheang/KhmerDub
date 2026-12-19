"""Unit 136: guess the words of the owner's voice clip, so the page can prefill the box they then correct.

  cd pyvideotrans && uv run --no-sync python ../app/py/voice_words.py <clip.wav> km

Prints one JSON line: {"text": "..."} or {"error": "..."}. Uses the faster-whisper large-v3-turbo model already in
pyvideotrans/models (the one recognition and the missed-speech pass use). It never downloads anything: when the model
is missing, it says so and the owner types the words. Khmer guesses are often wrong; the page says so.
"""
import json
import sys
from pathlib import Path

MODELS = Path(__file__).resolve().parents[2] / "pyvideotrans" / "models"
MODEL_NAME = "large-v3-turbo"

def model_folder(models=MODELS, name=MODEL_NAME):
    """The local snapshot folder of the faster-whisper model, or None."""
    found = sorted(Path(models).glob(f"models--*faster-whisper-{name}/snapshots/*"))
    return found[0] if found else None

def join_segments(texts):
    """The segments' text as one line, with the spacing Whisper puts at their starts removed."""
    return " ".join(t.strip() for t in texts if t and t.strip())

def guess(wav, language, models=MODELS):
    folder = model_folder(models)
    if folder is None:
        return {"error": f"no local Whisper model ({MODEL_NAME}) in {models}: type the words yourself"}
    from faster_whisper import WhisperModel

    model = WhisperModel(str(folder), device="cpu", compute_type="int8", local_files_only=True)
    segments, _ = model.transcribe(str(wav), language=language, condition_on_previous_text=False, beam_size=5)
    return {"text": join_segments(s.text for s in segments)}

def main(argv):
    if len(argv) != 3:
        print(json.dumps({"error": "usage: voice_words.py <clip.wav> <language>"}))
        return 2
    try:
        out = guess(argv[1], argv[2])
    except Exception as e:  # Noqa: BLE001 - the page shows it and lets the user type the words
        out = {"error": f"{type(e).__name__}: {e}"}
    print(json.dumps(out, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv))
