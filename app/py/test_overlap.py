"""Unit 99 steady voice (overlap.py): the pure layout, then the replaced method on a fake SpeedRate.
Run from this folder:  python3.10 -m unittest test_overlap"""
import io
import tempfile
import types
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest import mock

import overlap as o

class Layout(unittest.TestCase):
    def test_lines_that_fit_start_on_their_line(self):
        self.assertEqual(o.layout([0, 3000, 6000], [2000, 2500, 1000]), [(0, 2000), (3000, 5500), (6000, 7000)])

    def test_a_long_line_is_overlapped_by_at_most_300ms_then_the_next_waits(self):
        self.assertEqual(o.layout([0, 2000], [5000, 1500]), [(0, 5000), (4700, 6200)])
        self.assertEqual(o.layout([0, 4800], [5000, 1500]), [(0, 5000), (4800, 6300)])

    def test_a_late_line_does_not_make_the_ones_after_it_late(self):
        places = o.layout([0, 2000, 9000], [5000, 1500, 1000])
        self.assertEqual(places[2], (9000, 10000))

    def test_a_short_clip_is_overlapped_by_at_most_half(self):
        self.assertEqual(o.layout([0, 0], [600, 1000]), [(0, 600), (300, 1300)])

    def test_never_three_voices_at_once(self):
        # Line 1 runs to 6000. Line 2 is pushed to 5000 and ends at 5400; line 3 must wait for line 1's end (6000),
        # not start at 5400 - 200 while line 1 still talks.
        places = o.layout([0, 1000, 1500], [6000, 400, 1000], max_overlap=1000)
        self.assertEqual(places[1], (5000, 5400))
        self.assertEqual(places[2], (6000, 7000))
        for i, (s, e) in enumerate(p for p in places if p):
            talking = [x for x in places if x and x[0] < e and s < x[1]]
            self.assertLessEqual(len(talking), 2, f"line {i + 1}")

    def test_order_is_kept(self):
        places = o.layout([0, 100, 200, 300], [3000, 500, 500, 500])
        starts = [p[0] for p in places]
        self.assertEqual(starts, sorted(starts))

    def test_a_line_without_clip_stays_none_and_is_skipped(self):
        self.assertEqual(o.layout([0, 1000, 2000], [1500, None, 500]), [(0, 1500), None, (2000, 2500)])

class RunOverlapped(unittest.TestCase):
    def test_mixes_clips_and_moves_the_line_times(self):
        from pydub import AudioSegment
        from pydub.generators import Sine

        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d, "a.wav"), Path(d, "b.wav")
            Sine(440).to_audio_segment(duration=3000).export(a, format="wav")
            Sine(660).to_audio_segment(duration=1000).export(b, format="wav")
            q = [{"start_time": 0, "end_time": 1000, "filename": str(a)},
                 {"start_time": 1500, "end_time": 2500, "filename": str(b)},
                 {"start_time": 4000, "end_time": 5000, "filename": ""}]
            fake = types.SimpleNamespace(queue_tts=q, raw_total_time=6000, target_audio=str(Path(d, "out.wav")),
                                         AUDIO_SAMPLE_RATE=48000, AUDIO_CHANNELS=2)
            with redirect_stderr(io.StringIO()) as err:
                o.run_overlapped(fake)
            out = AudioSegment.from_file(fake.target_audio)
            self.assertEqual(len(out), 6000)
            self.assertEqual((out.frame_rate, out.channels), (48000, 2))
            self.assertEqual((q[0]["start_time"], q[0]["end_time"]), (0, 3000))
            self.assertEqual((q[1]["start_time"], q[1]["end_time"]), (2700, 3700))
            self.assertEqual((q[2]["start_time"], q[2]["end_time"]), (4000, 5000))
            self.assertLess(out[4500:5500].dBFS, -60)
            self.assertIn("1 waited", err.getvalue())

    def test_install_replaces_the_no_speed_change_path_and_the_speedup_assembly(self):
        rate = types.SimpleNamespace(SpeedRate=type("SpeedRate", (), {"_calculate_adjustments": lambda self: None}))
        o.install(rate)
        o.install(rate)
        self.assertIs(rate.SpeedRate._run_no_rate_change_mode, o.run_overlapped)
        self.assertIs(rate.SpeedRate._concat_audio_aligned, o.run_overlapped_after_speedup)
        self.assertTrue(rate.SpeedRate._calculate_adjustments.steady)

    def test_the_speedup_aims_for_the_slot_plus_the_overlap_then_the_slot_is_put_back(self):
        seen = []
        calc = o.with_overlap_room(lambda self: seen.extend(it["source_duration"] for it in self.queue_tts))
        rate = types.SimpleNamespace(queue_tts=[{"source_duration": 2000}, {"source_duration": 0}])
        calc(rate)
        self.assertEqual(seen, [2300, 0])
        self.assertEqual([it["source_duration"] for it in rate.queue_tts], [2000, 0])

    def test_after_speedup_the_first_line_goes_back_to_where_it_was(self):
        seen = []
        rate = types.SimpleNamespace(audio0_left_pad=1200, queue_tts=[{"start_time": 0}])
        with mock.patch.object(o, "run_overlapped", lambda self: seen.append(self.queue_tts[0]["start_time"])):
            o.run_overlapped_after_speedup(rate)
        self.assertEqual(seen, [1200])

if __name__ == "__main__":
    unittest.main()
