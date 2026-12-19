"""Guess each speaker's gender from voice pitch, then pick a voice (Khmer or English) and pitch per speaker.

Standalone check (run from pyvideotrans/):
    uv run --no-sync python ../app/py/speaker_gender.py <audio.wav> <subs.srt> <speaker.json> [--out speakers.json]

Used by run_episode.py (voice mode "auto"). Importing this file needs no pyVideoTrans and no librosa;
librosa is imported only inside median_f0.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

MALE_BELOW_HZ = 165  # Ponytail: median-pitch rule; children and deep female voices will be wrong, check speakers.json
CUTOFF_BAND_HZ = (150, 185)
CUTOFF_MIN_GAP_HZ = 10
MIN_SPEECH_S = 2
MAIN_MIN_SPEECH_S = 15
SAME_VOICE_RATIO = 1.2
F0_BUDGET_S = 60
F0_MIN_HZ = 65
F0_MAX_HZ = 400

VOICE_MALE = "km-KH-PisethNeural"
VOICE_FEMALE = "km-KH-SreymomNeural"
# The male and female voice of each target (keep in step with run_episode.ROLES and app/src/render/options.ts VOICE_ROLES).
VOICES = {"km": {"male": VOICE_MALE, "female": VOICE_FEMALE},
          "en": {"male": "en-US-AndrewNeural", "female": "en-US-AvaNeural"}}
PITCH_STEPS = {"male": [0, -15, +15], "female": [0, +10, -10]}

def group_cues(cues, labels):
    """cues: [{start, end}] in ms, labels: one string per cue -> {label: [cue, ...]} (in cue order)."""
    if len(cues) != len(labels):
        raise ValueError(f"{len(labels)} labels for {len(cues)} cues")
    groups = {}
    for cue, label in zip(cues, labels):
        groups.setdefault(label, []).append(cue)
    return groups

def classify(f0, speech_s, cutoff=MALE_BELOW_HZ):
    if f0 is None or math.isnan(f0) or speech_s < MIN_SPEECH_S:
        return "unknown"
    return "male" if f0 < cutoff else "female"

def episode_cutoff(f0s):
    """Male/female cutoff (Hz) for one episode's speaker pitches: the widest-gap midpoint in the band, else 165."""
    vals = sorted(f for f in f0s if f is not None and not math.isnan(f))
    lo, hi = CUTOFF_BAND_HZ
    gaps = [(b - a, (a + b) / 2) for a, b in zip(vals, vals[1:]) if lo <= (a + b) / 2 <= hi]
    gap, mid = max(gaps, default=(0, MALE_BELOW_HZ))
    return round(mid, 1) if gap >= CUTOFF_MIN_GAP_HZ else MALE_BELOW_HZ

def median_f0(wav, cues):
    """Median pitch (Hz) of the voiced frames of these cues, or None. Needs librosa (pyVideoTrans environment)."""
    import librosa
    import numpy as np

    sr = 16000
    audio, _ = librosa.load(wav, sr=sr, mono=True)
    chunks, got = [], 0.0
    for c in cues:
        if got >= F0_BUDGET_S:
            break
        piece = audio[int(c["start"] * sr / 1000): int(c["end"] * sr / 1000)]
        if len(piece):
            chunks.append(piece)
            got += len(piece) / sr
    if not chunks:
        return None
    f0, _, _ = librosa.pyin(np.concatenate(chunks), fmin=F0_MIN_HZ, fmax=F0_MAX_HZ, sr=sr)
    f0 = f0[~np.isnan(f0)]
    return float(np.median(f0)) if len(f0) else None

def speaker_table(wav, cues, labels, f0_fn=median_f0):
    """{label: {lines, speechS, medianF0, cutoffHz, gender}}, most lines first."""
    groups = group_cues(cues, labels)
    table = {}
    for label, mine in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        speech_s = sum(c["end"] - c["start"] for c in mine) / 1000
        f0 = f0_fn(wav, mine)
        f0 = None if f0 is None or math.isnan(f0) else round(f0, 1)
        table[label] = {"lines": len(mine), "speechS": round(speech_s, 1), "medianF0": f0}
    cutoff = episode_cutoff([t["medianF0"] for t in table.values() if t["speechS"] >= MIN_SPEECH_S])
    for t in table.values():
        t["cutoffHz"] = cutoff
        t["gender"] = classify(t["medianF0"], t["speechS"], cutoff)
    return table

def format_table(table):
    rows = ["speaker   lines  speech   median F0   gender"]
    for label, t in table.items():
        f0 = f"{t['medianF0']:7.1f} Hz" if t["medianF0"] is not None else "          -"
        rows.append(f"{label:<9}{t['lines']:>5}  {t['speechS']:>5.0f} s  {f0}   {t['gender']}")
    return "\n".join(rows)

LINE_MIN_FRAMES = 15

def line_f0_ranges(wav, cues):
    """Per cue: (20th, 80th percentile) pitch of its voiced frames, or None with too little voice."""
    import librosa
    import numpy as np

    sr = 16000
    audio, _ = librosa.load(wav, sr=sr, mono=True)
    out = []
    for c in cues:
        piece = audio[int(c["start"] * sr / 1000): int(c["end"] * sr / 1000)]
        f0 = librosa.pyin(piece, fmin=F0_MIN_HZ, fmax=F0_MAX_HZ, sr=sr)[0] if len(piece) >= 2048 else np.array([])
        f0 = f0[~np.isnan(f0)]
        out.append((float(np.percentile(f0, 20)), float(np.percentile(f0, 80))) if len(f0) >= LINE_MIN_FRAMES else None)
    return out

def main_speakers(table):
    """{gender: label of that gender's speaker with the most lines} (merged fragments left out)."""
    main = {}
    for label, t in sorted(table.items(), key=lambda kv: -kv[1]["lines"]):
        if "mergedInto" not in t:
            main.setdefault(t["gender"], label)
    return main

def fix_line_labels(labels, ranges, table):
    """Diarization sometimes gives a woman's line to a man (or back). A line whose whole 20-80 % pitch range is on
    the other side of the cutoff moves to that gender's main speaker. A range spanning the cutoff (a man and a
    woman in one line) keeps its label. Returns (labels, indexes changed)."""
    main = main_speakers(table)
    out, changed = list(labels), []
    for i, (label, r) in enumerate(zip(labels, ranges)):
        if r is None:
            continue
        t = table[label]
        heard = "female" if r[0] > t["cutoffHz"] else "male" if r[1] < t["cutoffHz"] else None
        if heard and heard != t["gender"] and heard in main:
            out[i] = main[heard]
            changed.append(i)
    return out, changed

def merge_fragments(labels, table):
    """Diarization splits one person into many speakers (46 for 140 lines), and each fragment would get its own
    gender guess and pitch. A speaker with less than MAIN_MIN_SPEECH_S of speech joins the main speaker of its
    gender with the closest median pitch (an unknown one: of any gender) and gets "mergedInto" in the table.
    No pitch, or no main speaker to join -> keeps its label. Returns the new labels."""
    main = {l: t for l, t in table.items() if t["speechS"] >= MAIN_MIN_SPEECH_S and t["medianF0"] is not None}
    into = {}
    for label in sorted(main, key=lambda l: -main[l]["lines"]):
        if label in into.values():
            continue
        near = [m for m in main if m != label and m not in into and main[m]["lines"] >= main[label]["lines"]
                and main[m]["gender"] == main[label]["gender"] != "unknown"
                and max(main[m]["medianF0"], main[label]["medianF0"]) / min(main[m]["medianF0"], main[label]["medianF0"]) < SAME_VOICE_RATIO]
        if near:
            into[label] = table[label]["mergedInto"] = near[0]
    main = {l: t for l, t in main.items() if l not in into}
    for label, t in table.items():
        if label in into or label in main or t["medianF0"] is None:
            continue
        same = [m for m in main if t["gender"] in ("unknown", main[m]["gender"])]
        if same:
            into[label] = t["mergedInto"] = min(same, key=lambda m: abs(main[m]["medianF0"] - t["medianF0"]))
    return [into.get(l, l) for l in labels]

def apply_owner_genders(labels, marks, table, plan, base_pitch="+0Hz", target="km"):
    """The owner's per-line choice from the review page (genders.json: {'<line>': 'male'|'female'}, 1-based by
    position) wins over the pitch rule. The line moves to that gender's main speaker; with none, it gets that
    gender's plain voice under a new label (added to plan). Returns the new labels."""
    main = main_speakers(table)
    out = list(labels)
    for n, g in marks.items():
        i = int(n) - 1
        if g not in ("male", "female") or not 0 <= i < len(out):
            continue
        if g in main:
            out[i] = main[g]
        else:
            out[i] = f"owner-{g}"
            plan[out[i]] = {"voice": VOICES[target][g], "pitch": base_pitch}
    return out

def gender_counts(labels, plan, target="km"):
    """{'lines', 'male', 'female'}: how many lines get each gender's voice (voices-report.json, the movie report's
    one-gender warning)."""
    voice = [plan[label]["voice"] for label in labels]
    return {"lines": len(voice), "male": voice.count(VOICES[target]["male"]), "female": voice.count(VOICES[target]["female"])}

def pitch_string(base, offset):
    """'+5Hz' and -15 -> '-10Hz'. Same format pyVideoTrans and options.ts accept."""
    return f"{int(base[:-2]) + offset:+d}Hz"

def assign_voices(table, fallback_role, base_pitch="+0Hz", target="km"):
    """{label: {voice, pitch}}. unknown speakers get the fallback voice at the base pitch. `target` picks the voices."""
    voices = VOICES[target]
    seen = {"male": 0, "female": 0}
    plan = {}
    for label, t in sorted(table.items(), key=lambda kv: -kv[1]["lines"]):
        g = t["gender"]
        if "mergedInto" in t:
            continue
        if g == "unknown":
            plan[label] = {"voice": fallback_role, "pitch": base_pitch}
            continue
        steps = PITCH_STEPS[g]
        if seen[g] == len(steps):
            print(f"warning: more than {len(steps)} {g} speakers, only {len(steps)} distinct pitches", file=sys.stderr)
        plan[label] = {"voice": voices[g],
                       "pitch": pitch_string(base_pitch, steps[seen[g] % len(steps)])}
        seen[g] += 1
    for label, t in table.items():
        if "mergedInto" in t:
            plan[label] = dict(plan[t["mergedInto"]])
    return plan

def _per_line(labels, lines, plan, key):
    if len(labels) != len(lines):
        raise ValueError(f"voices: {len(labels)} speaker labels for {len(lines)} subtitle lines")
    return {str(line): plan[label][key] for label, line in zip(labels, lines)}

def build_line_roles(labels, lines, plan):
    """{'<line no>': voice} - the shape of app_cfg.line_roles."""
    return _per_line(labels, lines, plan, "voice")

def build_line_pitches(labels, lines, plan):
    """{'<line no>': pitch} for every line."""
    return _per_line(labels, lines, plan, "pitch")

def clip_cache_key(text, voice, rate, volume, pitch):
    return hashlib.md5(f"{text}|{voice}|{rate}|{volume}|{pitch}".encode("utf-8")).hexdigest()

EMBED_MODEL = Path(__file__).resolve().parents[2] / "pyvideotrans" / "models" / "onnx" / \
    "3dspeaker_speech_eres2net_large_sv_zh-cn_3dspeaker_16k.onnx"
EMBED_MIN_S = 1.0
CLUSTER_CUT = 0.6

def line_embeddings(wav, cues):
    """One voice print per cue (a list, None for a cue under EMBED_MIN_S). Needs sherpa_onnx and librosa."""
    import librosa
    import sherpa_onnx

    audio, _ = librosa.load(wav, sr=16000, mono=True)
    ex = sherpa_onnx.SpeakerEmbeddingExtractor(
        sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(EMBED_MODEL), num_threads=4))
    out = []
    for c in cues:
        piece = audio[int(c["start"] * 16000 / 1000): int(c["end"] * 16000 / 1000)]
        if len(piece) < EMBED_MIN_S * 16000:
            out.append(None)
            continue
        stream = ex.create_stream()
        stream.accept_waveform(16000, piece)
        stream.input_finished()
        out.append(list(ex.compute(stream)))
    return out

def fill_gaps(labels):
    """Lines without a label (None) take the label of the nearest line before them, else after."""
    out = list(labels)
    known = [i for i, x in enumerate(out) if x is not None]
    if not known:
        return out
    for i, x in enumerate(out):
        if x is None:
            before = [k for k in known if k < i]
            out[i] = out[before[-1] if before else known[0]]
    return out

def cluster_labels(embeddings, cut=CLUSTER_CUT, count=0):
    """Labels "spk<n>" from voice prints (None entries get the nearest line's label). Needs numpy and scipy.
    Unit 112: count > 0 (the owner's Speakers number) caps the characters at that many; under the cap the distance cut stands."""
    import numpy as np
    from scipy.cluster.hierarchy import fcluster, linkage

    idx = [i for i, e in enumerate(embeddings) if e is not None]
    labels = [None] * len(embeddings)
    if len(idx) == 1:
        labels[idx[0]] = "spk0"
    elif idx:
        x = np.array([embeddings[i] for i in idx], dtype=float)
        x /= np.linalg.norm(x, axis=1, keepdims=True)
        tree = linkage(x, "average", metric="cosine")
        groups = fcluster(tree, cut, "distance")
        if 0 < count < len(set(groups)):  # A cap, never a split: fewer natural characters than count stay as they are
            groups = fcluster(tree, count, "maxclust")
        for i, c in zip(idx, groups):
            labels[i] = f"spk{c - 1}"
    return fill_gaps(labels)

def parse_srt(path):
    cues = []
    for block in re.split(r"\n\s*\n", Path(path).read_text(encoding="utf-8").strip()):
        lines = block.splitlines()
        m = re.match(r"(\d+):(\d+):(\d+)[,.](\d+) --> (\d+):(\d+):(\d+)[,.](\d+)", lines[1])
        h1, m1, s1, ms1, h2, m2, s2, ms2 = map(int, m.groups())
        cues.append({"start": ((h1 * 60 + m1) * 60 + s1) * 1000 + ms1,
                     "end": ((h2 * 60 + m2) * 60 + s2) * 1000 + ms2})
    return cues

def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    out = argv[argv.index("--out") + 1] if "--out" in argv else None
    if out:
        args.remove(out)
    if len(args) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    wav, srt, speaker_json = args
    try:
        table = speaker_table(wav, parse_srt(srt), json.loads(Path(speaker_json).read_text(encoding="utf-8")))
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(format_table(table))
    if out:
        Path(out).write_text(json.dumps(table, indent=2), encoding="utf-8")
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv))
