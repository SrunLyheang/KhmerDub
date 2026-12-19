"""Label each subtitle cue with a speaker and draft a voice per speaker.

Run from pyvideotrans/:  uv run --no-sync python ../app/py/diarize.py part1 [num_speakers]
Reads  app/work/partN.mp4 and app/work/out/partN/partN.srt (+ .km.srt for the preview)
Writes app/work/out/partN/speaker.json (one label per cue) and voices.json (edit this by hand).
"""
import json, re, subprocess, sys, urllib.request
from collections import Counter
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
PYVT = APP.parent / "pyvideotrans"
sys.path.insert(0, str(PYVT))

POOLS = {
    "male": [("km-KH-PisethNeural", "+0Hz"), ("km-KH-PisethNeural", "-15Hz"), ("km-KH-PisethNeural", "+15Hz")],
    "female": [("km-KH-SreymomNeural", "+0Hz"), ("km-KH-SreymomNeural", "+10Hz"), ("km-KH-SreymomNeural", "-10Hz")],
}
MALE_BELOW_HZ = 165  # Ponytail: median-pitch rule; children/deep female voices will be wrong, so check voices.json
MODELS = ["seg_model.onnx", "3dspeaker_speech_eres2net_large_sv_zh-cn_3dspeaker_16k.onnx"]

def parse_srt(path: Path):
    cues = []
    for block in re.split(r"\n\s*\n", path.read_text(encoding="utf-8").strip()):
        lines = block.splitlines()
        m = re.match(r"(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)", lines[1])
        h1, m1, s1, ms1, h2, m2, s2, ms2 = map(int, m.groups())
        cues.append({"start": ((h1 * 60 + m1) * 60 + s1) * 1000 + ms1,
                     "end": ((h2 * 60 + m2) * 60 + s2) * 1000 + ms2, "text": " ".join(lines[2:])})
    return cues

def ensure_models():
    from videotrans.configure.constants import BUILTINT_URL_HF
    d = PYVT / "models" / "onnx"
    d.mkdir(parents=True, exist_ok=True)
    for url in BUILTINT_URL_HF:
        name = url.split("/")[-1].split("?")[0]
        if name in MODELS and not (d / name).exists():
            print(f"downloading {name} ...", flush=True)
            urllib.request.urlretrieve(url, d / (name + ".part"))
            (d / (name + ".part")).rename(d / name)  # Rename last so a half file is never used

def median_f0(wav, cues, sr=16000, budget_s=60):
    import librosa, numpy as np
    audio, _ = librosa.load(wav, sr=sr)
    chunks, got = [], 0.0
    for c in cues:
        if got >= budget_s:
            break
        chunks.append(audio[int(c["start"] * sr / 1000): int(c["end"] * sr / 1000)])
        got += (c["end"] - c["start"]) / 1000
    f0, _, _ = librosa.pyin(np.concatenate(chunks), fmin=65, fmax=400, sr=sr)
    return float(np.nanmedian(f0))

def main():
    part = sys.argv[1]
    nspk = int(sys.argv[2]) if len(sys.argv) > 2 else -1
    out = APP / "work" / "out" / part
    wav = out / "audio16k.wav"
    ensure_models()
    if not wav.exists():
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(APP / "work" / f"{part}.mp4"),
                        "-vn", "-ac", "1", "-ar", "16000", str(wav)], check=True)
    cues = parse_srt(out / f"{part}.srt")
    km = parse_srt(out / f"{part}.km.srt")
    (out / "cues.json").write_text(json.dumps([[c["start"], c["end"]] for c in cues]))

    from videotrans.process._audio_speakers import built_speakers
    ok, err = built_speakers(input_file=str(wav), subtitles_file=str(out / "cues.json"),
                             speak_file=str(out / "speaker.json"), num_speakers=nspk, language="zh")
    if not ok:
        sys.exit(f"diarization failed: {err}")
    labels = json.loads((out / "speaker.json").read_text())
    assert len(labels) == len(cues), f"{len(labels)} labels for {len(cues)} cues"

    voices, seen = {}, {"male": 0, "female": 0}
    for spk, n in Counter(labels).most_common():
        mine = [c for c, l in zip(cues, labels) if l == spk]
        f0 = median_f0(wav, mine)
        gender = "male" if f0 < MALE_BELOW_HZ else "female"
        role, pitch = POOLS[gender][seen[gender] % len(POOLS[gender])]
        seen[gender] += 1
        voices[spk] = {"lines": n, "median_f0": round(f0, 1), "gender": gender, "voice": role, "pitch": pitch}
    (out / "voices.json").write_text(json.dumps(voices, indent=2))

    print(f"{part}: {len(cues)} cues, {len(voices)} speakers")
    for spk, v in voices.items():
        i = labels.index(spk)
        print(f"{spk}: {v['lines']:4d} lines  f0={v['median_f0']:6.1f}Hz  {v['gender']:6s} -> {v['voice']} {v['pitch']}")
        print(f"      zh: {cues[i]['text']}\n      km: {km[i]['text']}")

if __name__ == "__main__":
    main()
