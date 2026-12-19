"""Voice quality (2026-11-02, owner's A/B by ear on four Khmer clips: both changes chosen).

Edge TTS sends 24 kHz 48 kbps mono MP3 (edge_tts/constants.py), which sounds thin, and pyVideoTrans speeds a long
line up with rubberband's default R2 engine (task/_rate.py _change_speed_rubberband), which sounds warbly on speech:
at 1.4x the sample lost 2.9 dB to smearing, R3 lost 0.5 dB. Here the speed-up uses rubberband's R3 engine (--fine),
and the finished voice track gets body, presence and a light compressor. In memory only (CUSTOMIZATIONS.md); no file
in pyvideotrans/ changes.
"""
import os
import subprocess
import sys
from pathlib import Path

import pyrubberband

FILTER = ("highpass=f=80,equalizer=f=200:t=q:w=1:g=3,equalizer=f=3000:t=q:w=1.5:g=2,"
          "aexciter=amount=1.5:drive=6:freq=4500,"
          "acompressor=threshold=0.125:ratio=3:attack=10:release=150:makeup=1.5,alimiter=limit=0.95,volume=-3.5dB")

_stretch = pyrubberband.time_stretch
_original_speed = _original_run = None

def _stretch_fine(y, sr, rate, rbargs=None):
    return _stretch(y, sr, rate, rbargs={**(rbargs or {}), "--fine": ""})

def change_speed_fine(input_path, target_duration, idx=0):
    """_rate._change_speed_rubberband with the R3 engine. It runs in a pool worker, a fresh process (spawn), where
    install() never ran, so the library is switched here, in the process that calls it."""
    from videotrans.task import _rate

    pyrubberband.time_stretch = _stretch_fine
    return (_original_speed or _rate._change_speed_rubberband)(input_path, target_duration, idx)

def polish(wav):
    """FILTER over the wav, in place. A failure keeps the plain voice (said on stderr): better than losing the part."""
    part = Path(wav).with_suffix(".polish.wav")
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav), "-af", FILTER, str(part)], capture_output=True, text=True)
    if r.returncode == 0 and part.exists():
        os.replace(part, wav)
    else:
        part.unlink(missing_ok=True)
        print(f"voice polish skipped, plain voice kept: {r.stderr.strip()[-300:]}", file=sys.stderr)

def run_polished(self):
    out = _original_run(self)
    if self.target_audio and Path(self.target_audio).exists():
        polish(self.target_audio)
    return out

def install(rate_module):
    """Replaces the module's _change_speed_rubberband (SpeedRate looks it up at call time) and wraps SpeedRate.run,
    which every speed mode goes through and which writes the whole voice track. Safe to call twice."""
    global _original_speed, _original_run
    if _original_run is None:
        _original_speed, _original_run = rate_module._change_speed_rubberband, rate_module.SpeedRate.run
    rate_module._change_speed_rubberband = change_speed_fine
    rate_module.SpeedRate.run = run_polished
