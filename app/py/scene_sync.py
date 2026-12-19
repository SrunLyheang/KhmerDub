"""Unit 44: move a subtitle line's start past a scene cut when its voice only begins after the cut.

pyVideoTrans starts each Khmer clip at its line's start (_rate.py:415-419), so a line that recognition started
in the pause before a cut is dubbed in the old scene. Pure logic first (tested alone), then the ffmpeg calls.
Times are seconds in the pure parts, as ffmpeg prints them; the runner converts to pyVideoTrans's milliseconds.
"""
import json
import re
import subprocess
from pathlib import Path

SCENE = 0.3
EARLY = 0.4
EDGE = 0.15
LOOKBACK = 0.3
PAD = 0.1
MIN_LEN = 0.5  # Never leave a line shorter than this
TAIL = 0.5

def speech_from_silences(stderr, total):
    """silencedetect prints silence_start / silence_end; speech is everything between them."""
    speech, start = [], 0.0
    for kind, t in re.findall(r"silence_(start|end): (-?[\d.]+)", stderr):
        t = max(0.0, float(t))
        if kind == "start":
            if start is not None and t - start > 0.05:
                speech.append((start, t))
            start = None
        else:
            start = t
    if start is not None and total - start > 0.05:
        speech.append((start, total))
    return speech

def cuts_from_showinfo(stderr):
    return [float(t) for t in re.findall(r"pts_time:([\d.]+)", stderr)]

def snap_starts(lines, speech, cuts):
    """lines: [(start, end)] in seconds. Returns {index: new_start} for the lines to move."""
    moves = {}
    for i, (start, end) in enumerate(lines):
        nxt = lines[i + 1][0] if i + 1 < len(lines) else end + 5
        voice = next((a for a, _ in speech if start - LOOKBACK <= a < nxt), None)
        if voice is None or voice - start <= EARLY:
            continue
        between = [c for c in cuts if start + EDGE < c <= voice + EDGE]
        if not between:
            continue
        # A voice running at the line start that goes on past a cut is not a pause before the cut but speech across it
        # (dialogue under music never goes quiet): it is this line's own, and moving to the next dip in it left 2-5 s
        # of talking undubbed before the line. A voice that ends before the cut still belongs to the line
        # before.unless it only runs a short tail past the previous line's end: that is the previous line's, not this
        # line's.
        prev_end = lines[i - 1][1] if i else float("-inf")
        if any(a <= start < b and b > c and b > prev_end + TAIL for a, b in speech for c in between):
            continue
        new = max(between[-1], voice - PAD)
        if end - new >= MIN_LEN:
            moves[i] = round(new, 3)
    return moves

def _ffmpeg(args, what):
    p = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"{what} failed (ffmpeg exit {p.returncode}): {p.stderr[-400:]}")
    return p.stderr

def duration(file):
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(file)],
                       capture_output=True, text=True)
    if p.returncode != 0 or not p.stdout.strip():
        raise RuntimeError(f"ffprobe could not read the length of {file}: {p.stderr[-200:]}")
    return float(p.stdout)

def speech(audio):
    err = _ffmpeg(["-i", str(audio), "-vn", "-af", "silencedetect=noise=-35dB:d=0.25", "-f", "null", "-"],
                  "voice detection")
    return speech_from_silences(err, duration(audio))

def scene_cuts(video, cache_file):
    """Scene detection decodes the whole part, so the result is kept next to the part's other work files."""
    video, cache_file = Path(video), Path(cache_file)
    key = {"video": str(video), "size": video.stat().st_size, "scene": SCENE}
    if cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if {k: cached.get(k) for k in key} == key and isinstance(cached.get("cuts"), list):
                return [float(c) for c in cached["cuts"]]
        except (OSError, ValueError):
            pass
    err = _ffmpeg(["-i", str(video), "-an", "-vf", f"scale=320:-2,select='gt(scene,{SCENE})',showinfo",
                   "-f", "null", "-"], "scene detection")
    cuts = cuts_from_showinfo(err)
    tmp = cache_file.with_suffix(".part")
    tmp.write_text(json.dumps({**key, "cuts": cuts}), encoding="utf-8")
    tmp.replace(cache_file)
    return cuts

def merge_short(segs, min_ms, max_ms, cuts, max_gap_ms=None):
    """pyVideoTrans's last VAD pass (vad.py, both get_speech_timestamp and _silero: a segment shorter than min_ms is
    glued onto the one before, whatever the pause), except across a scene cut: a short first line of a new scene
    stays its own line instead of joining the old scene's last line and being dubbed there. Also not across a pause
    longer than max_gap_ms (None: any pause, as pyVideoTrans): a short reply after a long pause is another speaker's,
    and joined to the line before it was dubbed seconds early. segs in ms, cuts in s."""
    if not segs:
        return segs
    out = []
    for i, it in enumerate(segs):
        it = list(it)
        if not out or it[1] - it[0] >= min_ms:
            out.append(it)
            continue
        if out[-1][1] - out[-1][0] >= max_ms and i < len(segs) - 1:
            out.append(it)
            continue
        if max_gap_ms is not None and it[0] - out[-1][1] > max_gap_ms:
            out.append(it)
            continue
        if any(out[-1][1] / 1000 - EDGE <= c <= it[0] / 1000 + EDGE for c in cuts):
            out.append(it)
            continue
        out[-1][1] = it[1]
    return out
