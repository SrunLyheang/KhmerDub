"""The dub catches up after a clip that ran past its slot (2026-10-25 evidence: one 0.57 s line put every later line of
a part 1.41 s late, to its end).

pyVideoTrans lays the clips end to end (task/_rate.py SpeedRate._concat_audio_aligned) and puts "slot - clip" of
silence after each, so a clip longer than its slot makes every later line start late for good, even where there is
silence to take the time back. Here a late line gets that much less silence after it (never less than none), so the
dub is back on its place at the first gap long enough. Nothing is cut, nothing overlaps, and when no clip passes its
slot the result is exactly the engine's. In memory only (CUSTOMIZATIONS.md); no file in pyvideotrans/ changes.
"""
import sys
from pathlib import Path

LATE_MS = 500

def layout(first_start, slots, lengths):
    """Per line (start, end, silence after) in ms, or None for a line pyVideoTrans skips (a slot of 0 or less).
    first_start: where the first line's dub starts; slots: each line's slot (pyVideoTrans source_duration, which runs
    to the next line's start); lengths: each clip's length, None when there is no clip file (the slot is then
    silence, as in pyVideoTrans). A line's silence ends where its slot does, or right away when it is late."""
    out, t, due = [], first_start, first_start
    for slot, n in zip(slots, lengths):
        if slot <= 0:
            out.append(None)
            continue
        due += slot
        end = t + (slot if n is None else n)
        tail = max(0, due - end)
        out.append((t, end, tail))
        t = end + tail
    return out

def lateness(first_start, slots, places):
    """ms each placed line starts after where its slot begins, in the same order as layout() (None stays None)."""
    out, due = [], first_start
    for slot, p in zip(slots, places):
        out.append(None if p is None else p[0] - due)
        due += max(slot, 0)
    return out

def _clip_ms(path):
    from pydub import AudioSegment

    return len(AudioSegment.from_file(path))

def concat_audio_caught_up(self):
    """SpeedRate._concat_audio_aligned of v4.15 (task/_rate.py:659-713) with layout() for the starts and silences.
    The first-line padding and the silence up to the video's end are the engine's, unchanged."""
    q = self.queue_tts
    if self.audio0_left_pad > 0:
        _audio0_ms = _clip_ms(q[0]["filename"])
        _sub_ms = q[0]["end_time"]
        if _sub_ms > _audio0_ms:
            _start_time = min(_sub_ms - _audio0_ms, self.audio0_left_pad)
            q[0]["start_time"] = _start_time
            q[0]["source_duration"] = q[0]["end_time"] - _start_time
    audio_list = []
    if q[0]["start_time"] > 0:
        audio_list.append(self._create_silen_file("head_0", q[0]["start_time"]))

    first = q[0]["start_time"]
    slots = [it["source_duration"] for it in q]
    files = [it["filename"] if slot > 0 and it.get("filename") and Path(it["filename"]).exists() else None
             for it, slot in zip(q, slots)]
    places = layout(first, slots, [_clip_ms(f) if f else None for f in files])
    total = first
    for i, (it, f, place) in enumerate(zip(q, files, places)):
        if place is None:
            continue
        it["start_time"], it["end_time"], tail = place
        audio_list.append(f or self._create_silen_file(f"nofilename_{i}", it["source_duration"]))
        if tail > 0:
            audio_list.append(self._create_silen_file(f"tail_{i}", tail))
        total = it["end_time"] + tail

    late = [ms for ms in lateness(first, slots, places) if ms is not None and ms >= LATE_MS]
    if late:
        print(f"dub catch-up: {len(late)} lines started late after a clip ran past its slot (the most "
              f"{max(late) / 1000:.2f} s); each catches up in the silence after it", file=sys.stderr)
    if total < self.raw_total_time:
        audio_list.append(self._create_silen_file("append_video_end", self.raw_total_time - total))
    self._exec_concat_audio(audio_list)

def install(rate_module):
    """Replaces SpeedRate._concat_audio_aligned on the class (TtsSpeedRate, the text-only dubbing, has its own and
    keeps it). _stage_align.py imports SpeedRate at call time, so this must run before align. Safe to call twice."""
    rate_module.SpeedRate._concat_audio_aligned = concat_audio_caught_up
