"""Unit 73 Part B: the sync audit's rules on made-up lines and speech.
Run from this folder:  python3.10 -m unittest test_sync_audit"""
import json
import unittest
from pathlib import Path

import sync_audit as a

SPEECH = [(1.0, 3.0), (5.0, 8.0), (10.0, 12.0)]
LINES = [(1.0, 3.0), (5.0, 8.0), (10.0, 12.0)]

class Text(unittest.TestCase):
    def test_lines_that_match_the_speech_have_no_flags(self):
        per, missing = a.audit_text(LINES, SPEECH)
        self.assertEqual([p["flags"] for p in per], [[], [], []])
        self.assertEqual(missing, [])

    def test_a_deleted_line_is_missing_speech(self):
        per, missing = a.audit_text([LINES[0], LINES[2]], SPEECH)
        self.assertEqual(missing, [(5.0, 8.0)])

    def test_a_start_moved_two_seconds_later_is_a_late_start(self):
        per, _ = a.audit_text([(1.0, 3.0), (7.0, 8.0), (10.0, 12.0)], SPEECH)
        self.assertIn("lateStart", per[1]["flags"])
        self.assertEqual(per[1]["detail"]["lateStart"], 2.0)

    def test_speech_the_line_before_explains_is_not_a_late_start(self):
        per, _ = a.audit_text([(1.0, 6.0), (6.0, 8.0)], [(1.0, 8.0)])
        self.assertEqual(per[1]["flags"], [])

    def test_a_line_that_starts_before_its_speech(self):
        per, _ = a.audit_text([(4.0, 8.0)], [(5.0, 8.0)])
        self.assertIn("earlyStart", per[0]["flags"])

    def test_a_long_pause_inside_a_line(self):
        per, _ = a.audit_text([(1.0, 8.0)], [(1.0, 3.0), (5.0, 8.0)])
        self.assertIn("longPause", per[0]["flags"])
        self.assertEqual(per[0]["detail"]["longPause"], 2.0)

    def test_a_window_without_speech(self):
        per, _ = a.audit_text([(1.0, 3.0), (20.0, 22.0)], [(1.0, 3.0)])
        self.assertEqual(per[1]["flags"], ["noSpeech"])

    def test_short_speech_under_no_line_is_ignored(self):
        _, missing = a.audit_text(LINES, SPEECH + [(14.0, 14.5)])
        self.assertEqual(missing, [])

class Mix(unittest.TestCase):
    def clip(self, window, clip, start, slot, silent=False):
        return {"window": window, "clip": clip, "start": start, "slot": slot, "silent": silent}

    def test_clips_in_their_slots_are_fine(self):
        got = a.audit_mix([self.clip(3, 2.5, 0, 3), self.clip(2, 2, 3, 2)])
        self.assertEqual([g["flags"] for g in got], [[], []])

    def test_an_overlong_clip_overflows_and_pushes_the_next_line(self):
        got = a.audit_mix([self.clip(3, 5, 0, 3), self.clip(2, 2, 5, 2)])
        self.assertEqual(got[0]["flags"], ["overflow"])
        self.assertEqual(got[1]["flags"], ["drift"])
        self.assertEqual(got[1]["detail"]["drift"], 2.0)
        self.assertEqual(got[0]["detail"]["pushed"], 2.0)

    def test_a_clip_that_ends_inside_its_slot_borrows_the_silence_and_pushes_nothing(self):
        got = a.audit_mix([self.clip(2.18, 4.55, 0, 6.73), self.clip(2, 2, 6.73, 2)])
        self.assertEqual(got[0]["flags"], ["overflow"])
        self.assertEqual(got[0]["detail"], {"overflow": 2.37})
        self.assertEqual(got[1]["flags"], [])

    def test_a_clip_a_hair_over_its_slot_is_not_a_push(self):
        got = a.audit_mix([self.clip(2.0, 3.1, 0, 3.0), self.clip(2, 2, 3.1, 2)])
        self.assertEqual(got[0]["detail"], {"overflow": 1.1})
        self.assertEqual(got[1]["flags"], [])

    def test_an_overflow_line_says_how_much_its_clip_was_sped_up(self):
        capped = a.audit_mix([{**self.clip(2.0, 3.0, 0, 3.0), "raw": 6.0}])
        self.assertEqual(capped[0]["speedup"], 2.0)
        slotted = a.audit_mix([{**self.clip(2.0, 2.6, 0, 2.6), "raw": 3.0}])
        self.assertEqual(slotted[0]["speedup"], 1.15)
        self.assertEqual(slotted[0]["detail"]["overflow"], 0.6)

    def test_no_speedup_is_told_without_the_raw_length_or_for_a_clip_that_was_not_sped_up(self):
        self.assertNotIn("speedup", a.audit_mix([self.clip(2.0, 3.0, 0, 3.0)])[0])
        self.assertNotIn("speedup", a.audit_mix([{**self.clip(2.0, 3.0, 0, 6.0), "raw": 3.0}])[0])
        self.assertNotIn("speedup", a.audit_mix([{**self.clip(3.0, 2.5, 0, 3.0), "raw": 9.0}])[0])

    def test_a_silent_clip_is_flagged(self):
        self.assertEqual(a.audit_mix([self.clip(3, 3, 0, 3, silent=True)])[0]["flags"], ["silentUnderSpeech"])

    def test_no_clips(self):
        self.assertEqual(a.audit_mix([]), [])

FIXTURES = Path(__file__).parent / "fixtures"

class RealOverflow(unittest.TestCase):
    """Real overflow lines (fixtures/overflow_lines.json: job 4 lines 19, 34, 42, 74, 93; job 2 lines 131, 149, 156,
    159, slow video off), each with the line after it. All were flagged overflow, none moved the next line."""

    def setUp(self):
        self.cases = json.loads((FIXTURES / "overflow_lines.json").read_text(encoding="utf-8"))["lines"]

    def test_each_is_flagged_by_its_overlong_clip_and_pushes_nothing(self):
        self.assertEqual(len(self.cases), 9)
        for case in self.cases:
            with self.subTest(job=case["job"], line=case["line"]):
                got = a.audit_mix([{**c, "silent": False} for c in case["clips"]])
                self.assertEqual(got[0]["flags"], ["overflow"])
                self.assertAlmostEqual(got[0]["detail"]["overflow"], case["reported_overflow"], delta=0.011)
                self.assertNotIn("pushed", got[0]["detail"])
                self.assertEqual(got[1]["flags"], [])

    def test_the_clip_always_ends_by_the_next_line_starts(self):
        for case in self.cases:
            c = case["clips"][0]
            self.assertLessEqual(c["start"] + c["clip"], case["clips"][1]["start"] + 0.011)

class RealLongPauses(unittest.TestCase):
    """fix_sync cuts a line at its pause: pause_pieces (the audio) then split_text (the words). The 15 real longPause
    lines (fixtures/long_pause_lines.json, jobs 4 and 2) ran before fix_sync existed, so they were never cut. The speech
    around each pause is not in the bundle, so it is placed here: 55 % of the speech before the pause, the rest after.
    Only that placement is made up; the span, the pause and the text are real."""

    def setUp(self):
        self.cases = json.loads((FIXTURES / "long_pause_lines.json").read_text(encoding="utf-8"))["lines"]

    def cut(self, case, before=0.55):
        s, e, pause = case["start"], case["end"], case["pause"]
        first = (e - s - pause) * before
        spans, weights = a.pause_pieces((s, e), [(s, s + first), (s + first + pause, e)])
        return spans, a.split_text(case["text"], weights)

    def test_every_real_line_is_cut_in_two_and_keeps_all_its_words(self):
        self.assertEqual(len(self.cases), 15)
        for case in self.cases:
            with self.subTest(job=case["job"], line=case["line"]):
                spans, parts = self.cut(case)
                self.assertEqual(len(spans), 2)
                self.assertEqual(len(parts), 2)
                self.assertEqual(" ".join(parts).split(), case["text"].split())

    def test_line_88_a_3_34_s_pause_is_two_pieces_not_one(self):
        line = next(c for c in self.cases if (c["job"], c["line"]) == ("002271", 88))
        for before in (0.3, 0.55, 0.8):
            spans, parts = self.cut(line, before)
            self.assertEqual((len(spans), len(parts)), (2, 2))
            self.assertAlmostEqual(spans[1][0] - spans[0][1], 3.34, places=2)

class Report(unittest.TestCase):
    def test_counts_severity_and_summary(self):
        per, missing = a.audit_text([(1.0, 3.0), (7.0, 8.0)], [(1.0, 3.0), (5.0, 8.0)])
        rep = a.report([(1.0, 3.0), (7.0, 8.0)], per, missing)
        self.assertEqual(rep["counts"], {"lateStart": 1})
        self.assertEqual(rep["severe"], 1)
        self.assertEqual(rep["flagged"][0]["line"], 2)
        self.assertIn("1 sync flags in 2 lines, 1 over a second off", a.summary(rep))

    def test_a_clean_part_has_an_empty_summary(self):
        per, missing = a.audit_text(LINES, SPEECH)
        self.assertEqual(a.summary(a.report(LINES, per, missing)), "")

    def test_the_speedup_goes_into_the_flagged_row_but_not_into_the_severity(self):
        text = [{"flags": [], "detail": {}}]
        mix = a.audit_mix([{"window": 2.0, "clip": 2.6, "start": 0, "slot": 2.6, "silent": False, "raw": 5.2}])
        rep = a.report([(0.0, 2.0)], text, [], mix)
        self.assertEqual(rep["flagged"][0]["speedup"], 2.0)
        self.assertEqual(rep["flagged"][0]["detail"], {"overflow": 0.6})
        self.assertEqual(rep["severe"], 0)

class Fixes(unittest.TestCase):
    def test_a_late_start_goes_back_to_its_speech_but_not_into_the_line_before(self):
        lines = [(1.0, 3.0), (7.0, 8.0)]
        per, _ = a.audit_text(lines, [(1.0, 3.0), (5.0, 8.0)])
        self.assertEqual(a.earlier_starts(lines, per), {1: 5.0})
        per[1]["detail"]["lateStart"] = 5.0
        self.assertEqual(a.earlier_starts(lines, per), {1: 3.0})

    def test_a_line_is_cut_at_each_long_pause(self):
        spans, w = a.pause_pieces((0.0, 12.0), [(0.0, 3.0), (5.0, 7.0), (9.0, 12.0)])
        self.assertEqual(spans, [(0.0, 3.0), (5.0, 7.0), (9.0, 12.0)])
        self.assertEqual(w, [3.0, 2.0, 3.0])

    def test_a_short_pause_or_a_tiny_piece_is_not_cut(self):
        self.assertEqual(a.pause_pieces((0.0, 6.0), [(0.0, 3.0), (3.5, 6.0)])[0], [(0.0, 6.0)])
        self.assertEqual(a.pause_pieces((0.0, 6.0), [(0.0, 5.0), (5.9, 6.0)])[0], [(0.0, 6.0)])
        self.assertEqual(a.pause_pieces((0.0, 6.0), [(0.0, 0.2), (3.0, 6.0)])[0], [(0.0, 6.0)])
        self.assertEqual(a.pause_pieces((0.0, 6.0), [(0.0, 0.5), (3.0, 6.0)])[0], [(0.0, 0.5), (3.0, 6.0)])

    def test_windows_checked_and_found_wordless_are_not_missing(self):
        self.assertEqual(a.drop_checked([(70.0, 77.03), (171.4, 177.5)], [(69.98, 77.0)]), [(171.4, 177.5)])

    def test_text_is_cut_by_speech_share_at_the_nearest_break(self):
        self.assertEqual(a.split_text("Uncle Fu, come have some water", [3, 4]), ["Uncle Fu, come", "have some water"])
        self.assertEqual(a.split_text("你好吗，我很好谢谢你", [4, 6]), ["你好吗，", "我很好谢谢你"])
        self.assertEqual(a.split_text("一二三四五六", [1, 1]), ["一二三", "四五六"])
        self.assertEqual(a.split_text("ab", [1, 1, 1]), ["ab"])

if __name__ == "__main__":
    unittest.main()
