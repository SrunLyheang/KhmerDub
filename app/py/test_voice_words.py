"""Tests for voice_words.py (unit 136) that need no model."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import voice_words as vw

class VoiceWords(unittest.TestCase):
    def test_no_model_says_type_them_yourself(self):
        with tempfile.TemporaryDirectory() as d:
            out = vw.guess(Path(d) / "x.wav", "km", models=Path(d))
        self.assertIn("type the words yourself", out["error"])

    def test_finds_the_local_snapshot(self):
        with tempfile.TemporaryDirectory() as d:
            snap = Path(d) / "models--Systran--faster-whisper-large-v3-turbo" / "snapshots" / "abc"
            snap.mkdir(parents=True)
            self.assertEqual(vw.model_folder(Path(d)), snap)

    def test_segments_join_into_one_line(self):
        self.assertEqual(vw.join_segments([" សួស្តី", "", " ខ្ញុំ ", None]), "សួស្តី ខ្ញុំ")

    def test_main_prints_one_json_line(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(vw.main(["voice_words.py"]), 2)
        self.assertIn("usage", json.loads(buf.getvalue())["error"])

if __name__ == "__main__":
    unittest.main()
