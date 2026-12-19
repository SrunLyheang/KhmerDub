"""Tests for scene_sync.py (unit 44). The last test runs real ffmpeg on a synthetic clip.

Run:  cd pyvideotrans && uv run --no-sync python -I -m unittest discover -s ../app/py -v
"""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import scene_sync as s

class SnapStarts(unittest.TestCase):
    def test_line_starting_before_a_cut_moves_to_its_voice(self):
        lines = [(1.0, 3.0), (4.5, 7.5), (7.5, 10.0)]
        speech = [(1.0, 3.0), (4.5, 7.5), (8.5, 10.0)]
        self.assertEqual(s.snap_starts(lines, speech, [6.0, 8.0]), {2: 8.4})

    def test_never_moves_before_the_cut(self):
        self.assertEqual(s.snap_starts([(7.0, 10.0)], [(8.05, 10.0)], [8.0]), {0: 8.0})

    def test_early_line_without_a_cut_stays(self):
        self.assertEqual(s.snap_starts([(7.0, 10.0)], [(8.5, 10.0)], []), {})

    def test_small_lead_stays(self):
        self.assertEqual(s.snap_starts([(7.9, 10.0)], [(8.2, 10.0)], [8.0]), {})

    def test_line_spanning_a_cut_with_voice_at_start_stays(self):
        self.assertEqual(s.snap_starts([(4.5, 7.5)], [(4.5, 7.5)], [6.0]), {})

    def test_keeps_a_minimum_length(self):
        self.assertEqual(s.snap_starts([(7.0, 8.7)], [(8.5, 8.7)], [8.0]), {})

    def test_voice_of_previous_line_still_running_is_not_this_lines_voice(self):
        lines = [(5.0, 7.0), (7.0, 10.0)]
        speech = [(5.0, 7.4), (9.0, 10.0)]
        self.assertEqual(s.snap_starts(lines, speech, [8.0]), {1: 8.9})

    def test_voice_running_long_past_the_previous_line_is_this_lines_own(self):
        lines = [(1.0, 4.0), (6.0, 12.0)]
        speech = [(1.0, 10.0), (10.4, 12.0)]
        self.assertEqual(s.snap_starts(lines, speech, [9.0]), {})

    def test_voice_past_the_previous_line_but_ending_before_the_cut_still_moves(self):
        lines = [(1.0, 4.0), (6.0, 12.0)]
        speech = [(1.0, 7.0), (10.4, 12.0)]
        self.assertEqual(s.snap_starts(lines, speech, [9.0]), {1: 10.3})

    def test_short_tail_of_previous_line_across_a_cut_still_moves(self):
        lines = [(5.0, 7.0), (7.0, 10.0)]
        speech = [(5.0, 7.4), (9.0, 10.0)]
        self.assertEqual(s.snap_starts(lines, speech, [7.3]), {1: 8.9})

    def test_rerun_moves_nothing(self):
        lines = [(7.5, 10.0)]
        speech = [(8.5, 10.0)]
        first = s.snap_starts(lines, speech, [8.0])
        self.assertEqual(s.snap_starts([(first[0], 10.0)], speech, [8.0]), {})

class Parsing(unittest.TestCase):
    def test_speech_between_silences(self):
        err = "silence_start: 0\nsilence_end: 1.0 | silence_duration: 1\nsilence_start: 3.0\nsilence_end: 4.5\n"
        self.assertEqual(s.speech_from_silences(err, 6.0), [(1.0, 3.0), (4.5, 6.0)])

    def test_trailing_silence_and_negative_start(self):
        err = "silence_start: -0.01\nsilence_end: 2.0\nsilence_start: 5.0\n"
        self.assertEqual(s.speech_from_silences(err, 6.0), [(2.0, 5.0)])

    def test_cuts(self):
        err = "[Parsed_showinfo_2] n:0 pts:153600 pts_time:6 duration...\nn:1 pts:204800 pts_time:8.04 ..."
        self.assertEqual(s.cuts_from_showinfo(err), [6.0, 8.04])

@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
class RealClip(unittest.TestCase):
    """Red 0-6 s, blue 6-8 s, green 8-12 s; voice (a tone) at 1-3, 4.5-7.5 and 8.5-10."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = Path(cls.tmp.name)
        cls.video, cls.vocal = d / "ep01.mp4", d / "vocal.wav"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error",
                        "-f", "lavfi", "-i", "color=red:s=320x240:d=6:r=25",
                        "-f", "lavfi", "-i", "color=blue:s=320x240:d=2:r=25",
                        "-f", "lavfi", "-i", "color=green:s=320x240:d=4:r=25",
                        "-filter_complex", "[0][1][2]concat=n=3:v=1[v]", "-map", "[v]",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(cls.video)], check=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=300:d=12", "-af",
                        "volume='if(between(t,1,3)+between(t,4.5,7.5)+between(t,8.5,10),1,0)':eval=frame",
                        str(cls.vocal)], check=True)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_moves_only_the_line_that_starts_in_the_old_scene(self):
        cache = Path(self.tmp.name) / "scene_cuts.json"
        cuts = s.scene_cuts(self.video, cache)
        self.assertEqual([round(c) for c in cuts], [6, 8])
        moves = s.snap_starts([(1.0, 3.0), (4.5, 7.5), (7.5, 10.0)], s.speech(self.vocal), cuts)
        self.assertEqual(list(moves), [2])
        self.assertAlmostEqual(moves[2], 8.4, delta=0.05)

    def test_cuts_are_cached(self):
        cache = Path(self.tmp.name) / "cached.json"
        s.scene_cuts(self.video, cache)
        data = json.loads(cache.read_text(encoding="utf-8"))
        data["cuts"] = [1.23]
        cache.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(s.scene_cuts(self.video, cache), [1.23])

if __name__ == "__main__":
    unittest.main()

def reference_last_pass(segs, min_ms, max_ms):
    """pyVideoTrans's own last VAD pass, copied from videotrans/process/vad.py (get_speech_timestamp, "再次合并过短的")
    so the tests can check merge_short behaves exactly like it when there is no scene cut."""
    out = []
    for i, it in enumerate(segs):
        it = list(it)
        if not out or it[1] - it[0] >= min_ms:
            out.append(it)
            continue
        if out[-1][1] - out[-1][0] >= max_ms and i < len(segs) - 1:
            out.append(it)
            continue
        out[-1][1] = it[1]
    return out

class MergeShort(unittest.TestCase):
    def test_same_as_pyvideotrans_without_cuts(self):
        import random
        rnd = random.Random(7)
        for _ in range(300):
            t, segs = 0, []
            for _ in range(rnd.randint(1, 12)):
                t += rnd.randint(100, 3000)
                d = rnd.randint(150, 7000)
                segs.append([t, t + d])
                t += d
            self.assertEqual(s.merge_short([list(x) for x in segs], 1500, 6000, []), reference_last_pass(segs, 1500, 6000))

    def test_short_line_after_a_cut_is_not_glued_onto_the_old_scene(self):
        segs = [[7000, 10000], [10400, 11300]]
        self.assertEqual(reference_last_pass(segs, 1500, 6000), [[7000, 11300]])
        self.assertEqual(s.merge_short(segs, 1500, 6000, [10.2]), [[7000, 10000], [10400, 11300]])

    def test_cut_far_from_the_gap_changes_nothing(self):
        segs = [[7000, 10000], [10400, 11300]]
        self.assertEqual(s.merge_short(segs, 1500, 6000, [8.5, 12.0]), [[7000, 11300]])

    def test_short_reply_after_a_long_pause_is_its_own_line(self):
        segs = [[31400, 35200], [38600, 40000]]
        self.assertEqual(s.merge_short([list(x) for x in segs], 1500, 6000, [], 1000), segs)
        self.assertEqual(s.merge_short([list(x) for x in segs], 1500, 6000, [], None), [[31400, 40000]])
        self.assertEqual(s.merge_short([[31400, 35200], [35700, 37000]], 1500, 6000, [], 1000), [[31400, 37000]])

    def test_no_segments_pass_through(self):
        self.assertIsNone(s.merge_short(None, 1500, 6000, [1.0]))
        self.assertEqual(s.merge_short([], 1500, 6000, [1.0]), [])
