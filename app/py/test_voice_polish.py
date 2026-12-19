"""Voice quality (voice_polish.py): the R3 stretch, the voice filter, and the install on a fake SpeedRate.
Run from pyvideotrans/:  uv run --no-sync python -I -m unittest discover -s ../app/py -p test_voice_polish.py"""
import io
import subprocess
import tempfile
import types
import unittest
from contextlib import redirect_stderr
from pathlib import Path

import numpy as np

import voice_polish as vp

def _seconds(wav):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(wav)],
                         capture_output=True, text=True).stdout
    return float(out)

class Stretch(unittest.TestCase):
    def test_r3_engine_runs_and_shortens(self):
        sr = 24000
        y = np.sin(np.linspace(0, 2 * np.pi * 220 * 2, sr * 2)).astype(np.float32)
        self.assertAlmostEqual(len(vp._stretch_fine(y, sr, 1.5)) / sr, 2 / 1.5, delta=0.05)

class Polish(unittest.TestCase):
    def test_filters_in_place_and_keeps_the_length(self):
        with tempfile.TemporaryDirectory() as d:
            wav = Path(d) / "voice.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=300:d=2", "-ar", "48000", "-ac", "2", str(wav)], check=True)
            before = wav.read_bytes()
            vp.polish(wav)
            self.assertNotEqual(wav.read_bytes(), before)
            self.assertAlmostEqual(_seconds(wav), 2, delta=0.05)
            self.assertEqual([p.name for p in Path(d).iterdir()], ["voice.wav"])

    def test_a_failure_keeps_the_plain_voice(self):
        with tempfile.TemporaryDirectory() as d:
            wav = Path(d) / "voice.wav"
            wav.write_bytes(b"not audio")
            err = io.StringIO()
            with redirect_stderr(err):
                vp.polish(wav)
            self.assertEqual(wav.read_bytes(), b"not audio")
            self.assertIn("plain voice kept", err.getvalue())
            self.assertEqual([p.name for p in Path(d).iterdir()], ["voice.wav"])

class Install(unittest.TestCase):
    def test_twice_polishes_once_and_swaps_the_speed_function(self):
        calls = []

        class SpeedRate:
            target_audio = None

            def run(self):
                return "done"

        rate = types.SimpleNamespace(SpeedRate=SpeedRate, _change_speed_rubberband=lambda *a: "r2")
        saved = vp._original_speed, vp._original_run, vp.polish
        try:
            vp._original_speed = vp._original_run = None
            vp.polish = calls.append
            vp.install(rate)
            vp.install(rate)
            with tempfile.NamedTemporaryFile(suffix=".wav") as f:
                s = SpeedRate()
                s.target_audio = f.name
                self.assertEqual(s.run(), "done")
            self.assertEqual(calls, [f.name])
            self.assertIs(rate._change_speed_rubberband, vp.change_speed_fine)
        finally:
            vp._original_speed, vp._original_run, vp.polish = saved

if __name__ == "__main__":
    unittest.main()
