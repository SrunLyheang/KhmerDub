"""Unit 73 Part A: the pure parts of speech_vad, and the install wiring with a fake VAD module and fake probabilities.
Run from this folder:  python3.10 -m unittest test_speech_vad"""
import types
import unittest

import speech_vad as v

FPS = 10

def probs(*runs):
    """runs: (seconds, probability) pieces laid end to end."""
    return [p for sec, p in runs for _ in range(int(sec * FPS))]

class Segments(unittest.TestCase):
    def test_speech_between_silences(self):
        self.assertEqual(v.segments_from_probs(probs((1, 0), (2, 0.9), (1, 0), (1, 0.9)), FPS),
                         [[1000, 3000], [4000, 5000]])

    def test_short_pause_is_closed(self):
        got = v.segments_from_probs(probs((1, 0.9), (0.2, 0), (1, 0.9), (2, 0)), FPS)
        self.assertEqual(got, [[0, 2200]])

    def test_threshold_is_exclusive_and_speech_to_the_end_is_kept(self):
        self.assertEqual(v.segments_from_probs([0.3, 0.3, 0.9, 0.9], FPS), [[200, 400]])
        self.assertEqual(v.segments_from_probs([0.9] * 5, FPS, threshold=0.5), [[0, 500]])

    def test_no_speech(self):
        self.assertEqual(v.segments_from_probs([0.0] * 20, FPS), [])
        self.assertEqual(v.segments_from_probs([], FPS), [])

class Splitting(unittest.TestCase):
    def test_short_segments_pass_through(self):
        self.assertEqual(v.split_long([[0, 4000], [5000, 9000]], [0.9] * 90, FPS, 5000), [[0, 4000], [5000, 9000]])

    def test_a_long_segment_is_cut_at_its_quietest_frame(self):
        p = [0.9] * 116
        p[70] = 0.1
        self.assertEqual(v.split_long([[0, 11600]], p, FPS, 8000), [[0, 7000], [7000, 11600]])

    def test_pieces_are_cut_again_until_they_fit(self):
        got = v.split_long([[0, 20000]], [0.9] * 200, FPS, 6000)
        self.assertTrue(all(e - s <= 6000 for s, e in got))
        self.assertEqual(got[0][0], 0)
        self.assertEqual(got[-1][1], 20000)
        self.assertTrue(all(a[1] == b[0] for a, b in zip(got, got[1:])))

class Install(unittest.TestCase):
    def setUp(self):
        self.saved = (v.speech_probs, v.require_model)
        v.require_model = lambda: None
        v.speech_probs = lambda wav: (probs((1, 0), (3, 0.9), (3, 0), (1.4, 0.9)), FPS)

    def tearDown(self):
        v.speech_probs, v.require_model = self.saved

    def test_both_vads_are_replaced_and_keep_a_short_reply_after_a_long_pause_apart(self):
        fake = types.SimpleNamespace(get_speech_timestamp=None, get_speech_timestamp_silero=None)
        v.install(fake, [], 700)
        kw = {"input_wav": "x.wav", "min_speech_duration_ms": 1500, "max_speech_duration_ms": 5000}
        self.assertEqual(fake.get_speech_timestamp(**kw), [[1000, 4000], [7000, 8400]])
        self.assertEqual(fake.get_speech_timestamp_silero(**kw), [[1000, 4000], [7000, 8400]])

    def test_without_a_pause_limit_the_old_glue_happens(self):
        fake = types.SimpleNamespace(get_speech_timestamp=None, get_speech_timestamp_silero=None)
        v.install(fake, [], None)
        got = fake.get_speech_timestamp(input_wav="x.wav", min_speech_duration_ms=1500, max_speech_duration_ms=5000)
        self.assertEqual(got, [[1000, 8400]])

    def test_a_missing_model_stops_with_a_plain_message(self):
        v.require_model = self.saved[1]
        old = v.MODEL
        v.MODEL = v.MODEL.with_name("nope.onnx")
        try:
            with self.assertRaisesRegex(RuntimeError, "speech detector model is missing"):
                v.install(types.SimpleNamespace(), [])
        finally:
            v.MODEL = old

if __name__ == "__main__":
    unittest.main()
