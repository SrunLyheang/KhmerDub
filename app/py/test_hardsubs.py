"""Unit 74: the rules that turn burned-in subtitle frames into lines. The frames below are what Apple Vision read from the
phone call at 19.5-25.3 s of a real 10 min sample (4 frames a second).
Run from this folder:  python3.10 -m unittest test_hardsubs"""
import unittest

import hardsubs as h

def run(text, a, b, step=0.25):
    n = round((b - a) / step)
    return [(a + i * step, text) for i in range(n)]

CALL = (run("沈聿风你到底什么时候结婚", 19.5, 21.25) + run("天天盼着抱孙子", 21.5, 21.75) + run("天天盼着抱孙子", 22.25, 22.5)
        + run("你要是再不结婚", 22.5, 23.25) + run("给我们生个孙子", 23.25, 24.0) + run("我就死给你看", 24.0, 25.25))
LINES = [(4.7, 11.0), (13.5, 14.3), (27.7, 29.8), (31.8, 34.8)]

class Gaps(unittest.TestCase):
    def test_stretches_under_no_line(self):
        self.assertEqual(h.gaps(LINES, 40), [(0.0, 4.4), (11.3, 13.2), (14.6, 27.4), (30.1, 31.5), (35.1, 40)])

    def test_short_stretches_are_not_searched(self):
        self.assertEqual(h.gaps([(1.0, 3.0), (4.0, 6.0)], 7.0), [])

    def test_no_lines_means_one_gap(self):
        self.assertEqual(h.gaps([], 10.0), [(0.0, 10.0)])

class Cues(unittest.TestCase):
    def test_the_phone_call_becomes_five_cues(self):
        got = h.cues_from_frames(CALL)
        self.assertEqual([c[2] for c in got], ["沈聿风你到底什么时候结婚", "天天盼着抱孙子", "你要是再不结婚", "给我们生个孙子", "我就死给你看"])
        self.assertEqual((got[0][0], got[0][1]), (19.5, 21.25))
        self.assertEqual((got[1][0], got[1][1]), (21.5, 22.5))

    def test_junk_is_dropped(self):
        frames = run("你", 12.0, 12.75) + run("COPYRIGHT 2026", 30.0, 32.0) + run("好的好的", 40.0, 40.25)
        self.assertEqual(h.cues_from_frames(frames), [])

    def test_punctuation_and_spaces_do_not_split_a_cue(self):
        frames = [(1.0, "你好，世界"), (1.25, "你好 世界。"), (1.5, "你好世界")]
        self.assertEqual(h.cues_from_frames(frames), [(1.0, 1.75, "你好，世界")])

    def test_other_source_languages_use_letters(self):
        self.assertEqual(len(h.cues_from_frames(run("Where were you", 1.0, 2.0), language="en")), 1)

class Adding(unittest.TestCase):
    def test_only_cues_inside_a_gap_become_lines(self):
        cues = h.cues_from_frames(CALL + run("咳咳那个妈", 27.0, 28.75))
        got = h.new_lines(LINES, cues, 40)
        self.assertEqual([t for _, _, t in got], ["沈聿风你到底什么时候结婚", "天天盼着抱孙子", "你要是再不结婚", "给我们生个孙子", "我就死给你看"])

    def test_a_cue_that_sticks_out_of_its_gap_is_not_added(self):
        lines = [(1.0, 3.0), (10.0, 12.0)]
        self.assertEqual(h.new_lines(lines, [(2.9, 4.0, "伸出去太多的字幕")], 20), [])
        self.assertEqual(h.new_lines(lines, [(3.2, 4.0, "刚好放得下的字幕")], 20), [(3.2, 4.0, "刚好放得下的字幕")])

    def test_a_second_run_finds_nothing_new(self):
        first = h.new_lines(LINES, h.cues_from_frames(CALL), 40)
        again = h.new_lines(sorted(LINES + [(s, e) for s, e, _ in first]), h.cues_from_frames(CALL), 40)
        self.assertEqual(again, [])

class ScreenFixes(unittest.TestCase):
    """Unit 134: a heard line almost the same as the on-screen subtitle takes the on-screen words."""
    HEARD = "not only slapped her heart across the face"
    SHOWN = "not only slapped her hard across the face,"

    def test_windows_join_touching_lines(self):
        self.assertEqual(h.line_windows([(5.0, 7.0), (0.0, 2.0), (2.0, 3.0), (6.5, 8.0)]), [(0.0, 3.0), (5.0, 8.0)])

    def test_shown_text_joins_cues_in_order(self):
        cues = [(6.0, 7.0, "across the face"), (5.0, 6.0, "slapped her hard"), (9.0, 10.0, "next line")]
        self.assertEqual(h.shown_text(cues, 4.8, 7.2, "en"), "slapped her hard across the face")
        self.assertEqual(h.shown_text([(1.0, 2.0, "他不仅"), (2.0, 3.0, "狠狠打了她")], 0.5, 3.5, "zh-cn"), "他不仅狠狠打了她")
        self.assertEqual(h.shown_text(cues, 20.0, 21.0, "en"), "")

    def test_fixes_the_real_mishearing(self):
        fixed = "not only slapped her hard across the face"
        self.assertEqual(h.screen_fixes([(5.48, 7.16, self.HEARD)], [(5.5, 7.0, self.SHOWN)], "en", frozenset({"hard"})),
                         [(0, self.SHOWN, fixed, 0.88)])
        self.assertEqual(h.respell("他不仅狠狠扇了她一巴掌", "他不仅狠狠打了她一巴掌", "zh-cn"), ("他不仅狠狠打了她一巴掌", 0.91))

    def test_leaves_other_text_and_identical_lines_alone(self):
        lines = [(0.0, 2.0, "All because she forgot to add salt to the vegetable soup"), (3.0, 5.0, "Not only, slapped HER hard")]
        cues = [(0.5, 1.5, "Her husband, who had promised just a month"), (3.5, 4.5, "not only slapped her hard")]
        self.assertEqual(h.screen_fixes(lines, cues, "en"), [])

    def test_words_only_the_audio_has_are_kept(self):
        self.assertIsNone(h.respell("he went back on his word. From then on", "he went back on his word.", "en"))
        self.assertIsNone(h.respell("Was she really going to spend the rest of her life living", "Was she really going to spend the rest", "en"))

    def test_a_card_read_twice_adds_nothing(self):
        self.assertEqual(h.respell("ordering two cheap portions of chili chicken instead",
                                   "ordering two cheap portions of chilli chicken instead. chicken instead", "en")[0],
                         "ordering two cheap portions of chilli chicken instead")

    def test_heard_punctuation_stays(self):
        self.assertEqual(h.respell("Just as Shira began to believe he had really changed", "Just as Shaira began to believe he had really changed，", "en")[0],
                         "Just as Shaira began to believe he had really changed")

    def test_reader_misreads_are_not_swapped_in(self):
        lines = [(0, 2, "Shira's life became a vicious cycle"), (3, 5, "Her husband was just about to hit"), (6, 8, "Shira was beaten")]
        cues = [(0, 2, "Shairels life became a vicious cycle"), (3, 5, "Her husband was just about to hie her"),
                (6, 8, "Shaira was beaten"), (9, 10, "Shaira cried")]
        words = frozenset({"life", "became", "a", "vicious", "cycle", "her", "husband", "was", "just", "about", "to", "hie", "beaten"})
        self.assertEqual(h.screen_fixes(lines, cues, "en", words), [(2, "Shaira was beaten", "Shaira was beaten", 0.67)])

    def test_a_repeated_misread_never_replaces_a_real_word(self):
        lines = [(0, 2, "I'm going home now"), (3, 5, "I'm not afraid of you")]
        cues = [(0, 2, "Pm going home now"), (3, 5, "Pm not afraid of you")]
        words = frozenset({"i", "going", "home", "now", "not", "afraid", "of", "you"})
        self.assertEqual(h.screen_fixes(lines, cues, "en", words), [])

    def test_dictionary_missing_is_empty(self):
        self.assertEqual(h.load_dictionary("/no/such/file"), frozenset())

    def test_long_differences_are_not_swapped(self):
        self.assertIsNone(h.respell("one two three four five six seven eight nine ten", "one two three four five six A B C D", "en"))

if __name__ == "__main__":
    unittest.main()
