"""Unit 99, steady voice: every line placed where its character speaks, and allowed to talk over the line
before it a little.

With "TTS speedup" and "slow video" both off, pyVideoTrans lays the clips end to end (task/_rate.py:735
SpeedRate._run_no_rate_change_mode), so a clip longer than its line makes every later line late for good. Here each
clip starts on its own line instead, mixed over the one before when that one is still talking: at most MAX_OVERLAP_MS
(and at most half the earlier clip), and only one earlier clip at a time. A line that would cover more waits. So a delay
never piles up: the next line with room starts on its own time again. With "TTS speedup" on too, the clips are first
sped up to their slot (capped like any job), then placed the same way. In memory only (CUSTOMIZATIONS.md); no file in
pyvideotrans/ changes.
"""
import sys
from pathlib import Path

MAX_OVERLAP_MS = 300

def layout(starts, lengths, max_overlap=MAX_OVERLAP_MS):
    """Per line (start, end) in ms, or None for a line with no clip (lengths None). starts: each line's own start,
    in order. A clip starts on its line unless that would (a) start before the clip before it, (b) cover more than
    min(max_overlap, half) of the clip before it, or (c) still overlap the clip before that one."""
    out, prev, older_end = [], None, 0
    for own, n in zip(starts, lengths):
        if n is None:
            out.append(None)
            continue
        start = max(own, older_end)
        if prev is not None:
            p_start, p_end = prev
            start = max(start, p_start, p_end - min(max_overlap, (p_end - p_start) // 2))
            older_end = max(older_end, p_end)
        prev = (start, start + n)
        out.append(prev)
    return out

def run_overlapped(self):
    """Replaces SpeedRate._run_no_rate_change_mode: the clips mixed onto silence as long as the video (or the voice, if
    longer), each line's start_time / end_time moved to where its clip plays (the subtitle follows the voice)."""
    from pydub import AudioSegment

    q = self.queue_tts
    clips = [AudioSegment.from_file(it["filename"]) if it.get("filename") and Path(it["filename"]).exists() else None
             for it in q]
    places = layout([it["start_time"] for it in q], [None if c is None else len(c) for c in clips])
    total = max([self.raw_total_time or 0] + [p[1] for p in places if p])
    out = AudioSegment.silent(duration=total, frame_rate=self.AUDIO_SAMPLE_RATE).set_channels(self.AUDIO_CHANNELS)
    moved = 0
    for it, clip, place in zip(q, clips, places):
        if place is None:
            continue
        moved += place[0] > it["start_time"]
        it["start_time"], it["end_time"] = place
        out = out.overlay(clip.set_frame_rate(self.AUDIO_SAMPLE_RATE).set_channels(self.AUDIO_CHANNELS), position=place[0])
    out.export(self.target_audio, format="wav")
    print(f"steady voice: {len(q)} lines on their own time, {moved} waited for the line before", file=sys.stderr)

def run_overlapped_after_speedup(self):
    """Replaces SpeedRate._concat_audio_aligned when TTS speedup is on: the clips are already sped up to their slot.
    _prepare_data moved the first line to 0 (_rate.py:402-405); it goes back to where its character speaks."""
    if getattr(self, "audio0_left_pad", 0) > 0:
        self.queue_tts[0]["start_time"] = self.audio0_left_pad
    run_overlapped(self)

def with_overlap_room(calculate):
    """Wraps SpeedRate._calculate_adjustments: the speed-up aims for slot + MAX_OVERLAP_MS, not the slot, since the
    layout lets a line run that far into the next one. Less squeeze, a little more overlap. The 2x cap is unchanged."""
    def run(self):
        grown = [it for it in self.queue_tts if it.get("source_duration", 0) > 0]
        for it in grown:
            it["source_duration"] += MAX_OVERLAP_MS
        try:
            calculate(self)
        finally:
            for it in grown:
                it["source_duration"] -= MAX_OVERLAP_MS
    run.steady = True
    return run

def install(rate_module):
    """Replaces the no-speed-change path on SpeedRate (taken with voice_autorate and video_autorate off) and the final
    assembly of the speed-up path (replacing catch_up's, so install after it), and gives the speed-up the overlap's
    room. TtsSpeedRate (text-only dubbing, never run by this runner) inherits the first. Safe to call twice."""
    sr = rate_module.SpeedRate
    sr._run_no_rate_change_mode = run_overlapped
    sr._concat_audio_aligned = run_overlapped_after_speedup
    if not getattr(sr._calculate_adjustments, "steady", False):
        sr._calculate_adjustments = with_overlap_room(sr._calculate_adjustments)
