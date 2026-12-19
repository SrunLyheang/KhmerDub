"""Unit 74: lines from subtitles burned into the picture, for stretches where recognition found no line.

A phone call whose caller cannot be heard has its words only on screen. Apple Vision (app/tools/find-text.swift, macOS)
reads frames inside the gaps; consecutive frames with the same text become one cue; cues inside a gap become lines.
The rules are pure (tested alone); read_frames needs ffmpeg and swift.
"""
import json
import re
import subprocess
import tempfile
from pathlib import Path

FIND_TEXT = Path(__file__).resolve().parents[1] / "tools" / "find-text.swift"
STEP = 0.25
MARGIN = 0.3
MIN_GAP = 1.2
MIN_CUE = 0.5
MIN_CHARS = 3
MIN_SCRIPT = 0.6  # Share of the cue's letters that must be of the source language's script
BRIDGE = 2  # Frames of dropout inside one subtitle that do not split it
SLACK = 0.2
LOWER_HALF = 0.55
CJK = re.compile(r"[぀-ヿ㐀-鿿가-힯]")
FIX_STEP = 0.5
FIX_MIN_MATCH = 0.6  # Share of the heard words the screen must also show, so it is the same sentence
FIX_MAX_SWAP = 3
WORD = re.compile(r"[぀-ヿ㐀-鿿가-힯]|[^\W_぀-ヿ㐀-鿿가-힯]+(?:'[^\W_぀-ヿ㐀-鿿가-힯]+)?")

def gaps(lines, total, margin=MARGIN, min_len=MIN_GAP):
    """[(start, end)] stretches of 0..total covered by no line (each widened by margin), min_len or longer."""
    out, x = [], 0.0
    for s, e in sorted(lines):
        if s - margin - x >= min_len:
            out.append((round(x, 3), round(s - margin, 3)))
        x = max(x, e + margin)
    if total - x >= min_len:
        out.append((round(x, 3), total))
    return out

def key(text):
    """The text without spaces and punctuation, to compare what two frames show."""
    return re.sub(r"\W+", "", text)

def script_share(k, language):
    """Share of the characters in k that are of the language's script (CJK for zh/ja/ko, else letters)."""
    if not k:
        return 0.0
    if language.split("-")[0] in ("zh", "ja", "ko", "yue"):
        return len(CJK.findall(k)) / len(k)
    return sum(c.isalpha() for c in k) / len(k)

def cues_from_frames(frames, language="zh", step=STEP):
    """frames: [(time, text)] for frames that show text. Returns [(start, end, text)]: runs of the same text (a dropout of
    up to BRIDGE frames is bridged) that are long and wordy enough and in the right script."""
    cues, cur = [], None
    for t, text in sorted(frames):
        k = key(text)
        if not k:
            continue
        if cur and k == cur["key"] and t - cur["last"] <= (BRIDGE + 1) * step + 1e-6:
            cur["last"] = t
            continue
        if cur:
            cues.append(cur)
        cur = {"key": k, "start": t, "last": t, "text": text.strip()}
    if cur:
        cues.append(cur)
    return [(c["start"], c["last"] + step, c["text"]) for c in cues
            if len(c["key"]) >= MIN_CHARS and c["last"] + step - c["start"] >= MIN_CUE
            and script_share(c["key"], language) >= MIN_SCRIPT]

def new_lines(lines, cues, total):
    """[(start, end, text)] for the cues that lie inside a gap. SLACK is smaller than the MARGIN every line keeps, so an
    accepted cue never overlaps a line."""
    out = []
    for s, e, text in cues:
        if any(gs - SLACK <= s and e <= ge + SLACK for gs, ge in gaps(lines, total, min_len=0)):
            out.append((round(s, 3), round(e, 3), text))
    return out

def _cjk(language):
    return language.split("-")[0] in ("zh", "ja", "ko", "yue")

def line_windows(lines):
    """[(start, end)] seconds -> the stretches they cover, touching or overlapping lines joined, in time order."""
    out = []
    for s, e in sorted(lines):
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out

def shown_text(cues, start, end, language):
    """The text of the cues whose middle lies in start..end, in time order; "" when none."""
    texts = [t for s, e, t in sorted(cues) if start <= (s + e) / 2 <= end]
    return ("" if _cjk(language) else " ").join(texts)

def respell(heard, shown, language, known=lambda new, old: True, min_match=FIX_MIN_MATCH, max_swap=FIX_MAX_SWAP):
    """(fixed text, match share) or None. Lines the two up word by word (case ignored) and swaps in the on-screen
    words only where both sides have the same number (up to max_swap) of differing words and known() accepts every
    new word, given the heard word it replaces (heart -> hard, Shira -> Shaira). Words only one side has are left as heard: the on-screen cards are split
    differently from the heard lines, and the dub says them. The heard punctuation stays. None when under min_match of
    the heard words are on screen, or nothing changes."""
    from difflib import SequenceMatcher

    h = list(WORD.finditer(heard))
    s = WORD.findall(shown)
    if not h:
        return None
    ops = SequenceMatcher(None, [m.group().lower() for m in h], [w.lower() for w in s], autojunk=False).get_opcodes()
    match = sum(i2 - i1 for tag, i1, i2, _, _ in ops if tag == "equal") / len(h)
    if match < min_match:
        return None
    out = heard
    for tag, i1, i2, j1, j2 in reversed(ops):
        if tag == "replace" and i2 - i1 == j2 - j1 <= max_swap and all(known(w.lower(), o.group().lower()) for w, o in zip(s[j1:j2], h[i1:i2])):
            out = out[:h[i1].start()] + ("" if _cjk(language) else " ").join(s[j1:j2]) + out[h[i2 - 1].end():]
    return (out, round(match, 2)) if out != heard else None

def load_dictionary(path="/usr/share/dict/words"):
    """The system word list (macOS has one), lowercase; empty when missing, so only words on 2+ cards are swapped in."""
    try:
        return frozenset(Path(path).read_text(encoding="utf-8", errors="ignore").lower().split())
    except OSError:
        return frozenset()

def screen_fixes(lines, cues, language, dictionary=frozenset()):
    """lines: [(start, end, text)]. [(index, shown, fixed, match)] for lines whose misheard words the screen corrects.
    A new word must be in dictionary (lowercase) or on 2+ cards of the part: the reader's one-off misreads (Shaira's
    read as "Shairels") are neither. A word on 2+ cards but not in dictionary never replaces a heard dictionary word or
    contraction: Vision reads "I'm" as "Pm" on every card, and only names (Shira -> Shaira) should come in that way. CJK is not checked: one character per token, and Vision reads it well."""
    from collections import Counter

    cards = Counter(w for _, _, t in cues for w in {x.lower() for x in WORD.findall(t)})

    def real(w):
        return w in dictionary or w.split("'")[0] in dictionary

    def known(new, old):
        return _cjk(language) or new in dictionary or (cards[new] >= 2 and not real(old))

    out = []
    for i, (s, e, heard) in enumerate(lines):
        shown = shown_text(cues, s, e, language)
        fixed = respell(heard, shown, language, known) if shown else None
        if fixed:
            out.append((i, shown, *fixed))
    return out

def read_frames(video, windows, tool=FIND_TEXT, step=STEP):
    """[(time, text)] of the subtitle-like text (lower half of the frame) in each (start, end) window of the video."""
    frames = []
    with tempfile.TemporaryDirectory() as tmp:
        for i, (a, b) in enumerate(windows):
            p = subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", str(video),
                                "-vf", f"fps={1 / step},scale=720:-2", "-q:v", "3", f"{tmp}/g{i:04d}_%05d.jpg"],
                               capture_output=True, text=True)
            if p.returncode != 0:
                raise RuntimeError(f"reading frames failed (ffmpeg exit {p.returncode}): {p.stderr[-300:]}")
        files = []
        for f in sorted(Path(tmp).glob("g*.jpg")):
            i, n = (int(x) for x in re.match(r"g(\d+)_(\d+)", f.name).groups())
            files.append((windows[i][0] + (n - 1) * step, f))
        for i in range(0, len(files), 400):
            chunk = files[i:i + 400]
            p = subprocess.run(["swift", str(tool), *[str(f) for _, f in chunk]], capture_output=True, text=True)
            if p.returncode != 0:
                raise RuntimeError(f"reading text failed (swift exit {p.returncode}): {p.stderr[-300:]}")
            by_file = {Path(r["file"]).name: r for r in map(json.loads, p.stdout.splitlines())}
            for t, f in chunk:
                boxes = [b for b in by_file.get(f.name, {}).get("boxes", []) if b["y"] >= LOWER_HALF]
                if boxes:
                    frames.append((t, " ".join(b["text"] for b in sorted(boxes, key=lambda b: b["y"]))))
    return frames
