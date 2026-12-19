"""Tests for speaker_gender.py. No pyVideoTrans, no network; the tone test needs librosa and numpy.

Run:  cd pyvideotrans && uv run --no-sync python -I -m unittest discover -s ../app/py -v
"""
import contextlib
import io
import tempfile
import unittest
import wave
from pathlib import Path

import speaker_gender as g

def cue(start_s, end_s):
    return {"start": int(start_s * 1000), "end": int(end_s * 1000)}

class FixLineLabels(unittest.TestCase):
    def test_moves_only_lines_clearly_of_the_other_gender(self):
        table = {"m": {"lines": 5, "gender": "male", "cutoffHz": 165}, "m2": {"lines": 2, "gender": "male", "cutoffHz": 165},
                 "f": {"lines": 4, "gender": "female", "cutoffHz": 165}}
        labels = ["m", "m2", "m", "f", "f"]
        ranges = [(75, 95), (227, 287), (88, 254), (90, 140), None]
        self.assertEqual(g.fix_line_labels(labels, ranges, table), (["m", "f", "m", "m", "f"], [1, 3]))

    def test_no_speaker_of_that_gender_keeps_label(self):
        table = {"m": {"lines": 1, "gender": "male", "cutoffHz": 165}}
        self.assertEqual(g.fix_line_labels(["m"], [(220, 260)], table), (["m"], []))

class ApplyOwnerGenders(unittest.TestCase):
    def test_owner_mark_wins_and_missing_gender_gets_plain_voice(self):
        table = {"m": {"lines": 5, "gender": "male"}, "frag": {"lines": 1, "gender": "male", "mergedInto": "m"}}
        plan = {"m": {"voice": g.VOICE_MALE, "pitch": "+0Hz"}, "frag": {"voice": g.VOICE_MALE, "pitch": "+0Hz"}}
        labels = g.apply_owner_genders(["m", "m", "m"], {"1": "male", "2": "female", "9": "female", "3": "x"}, table, plan)
        self.assertEqual(labels, ["m", "owner-female", "m"])
        self.assertEqual(g.build_line_roles(labels, [1, 2, 3], plan)["2"], g.VOICE_FEMALE)

    def test_moves_to_main_speaker_of_that_gender(self):
        table = {"m": {"lines": 5, "gender": "male"}, "f": {"lines": 3, "gender": "female"}}
        self.assertEqual(g.apply_owner_genders(["m", "f"], {"1": "female"}, table, {}), ["f", "f"])

class Classify(unittest.TestCase):
    def test_boundary(self):
        self.assertEqual(g.classify(164.9, 60), "male")
        self.assertEqual(g.classify(165, 60), "female")

    def test_unknown(self):
        self.assertEqual(g.classify(None, 60), "unknown")
        self.assertEqual(g.classify(float("nan"), 60), "unknown")
        self.assertEqual(g.classify(120, g.MIN_SPEECH_S - 0.5), "unknown")

    def test_custom_cutoff(self):
        self.assertEqual(g.classify(170, 60, cutoff=180), "male")

class EpisodeCutoff(unittest.TestCase):
    def test_widest_gap_in_band(self):
        self.assertEqual(g.episode_cutoff([131.5, 136.9, 151.1, 168.6, 170.5, 199.3, 225.0, 268.4]), 184.9)

    def test_gap_outside_band_ignored(self):
        self.assertEqual(g.episode_cutoff([100, 150, 160, 250]), 155)

    def test_fallbacks(self):
        self.assertEqual(g.episode_cutoff([]), g.MALE_BELOW_HZ)
        self.assertEqual(g.episode_cutoff([160, 168]), g.MALE_BELOW_HZ)
        self.assertEqual(g.episode_cutoff([110, 125, None, float("nan")]), g.MALE_BELOW_HZ)

class Grouping(unittest.TestCase):
    def test_groups_in_order(self):
        cues = [cue(0, 1), cue(1, 2), cue(2, 3)]
        groups = g.group_cues(cues, ["a", "b", "a"])
        self.assertEqual(groups, {"a": [cues[0], cues[2]], "b": [cues[1]]})

    def test_length_mismatch(self):
        with self.assertRaisesRegex(ValueError, "2 labels for 3 cues"):
            g.group_cues([cue(0, 1)] * 3, ["a", "b"])

class Table(unittest.TestCase):
    def test_table_with_fake_pitch(self):
        cues = [cue(0, 4), cue(4, 8), cue(8, 9), cue(9, 11), cue(11, 12)]
        labels = ["spk1", "spk0", "spk0", "spk1", "spk1"]
        f0s = {"spk0": 120.0, "spk1": 220.0}
        by_start = {c["start"]: lab for c, lab in zip(cues, labels)}
        table = g.speaker_table("x.wav", cues, labels, f0_fn=lambda wav, mine: f0s[by_start[mine[0]["start"]]])
        self.assertEqual(list(table), ["spk1", "spk0"])
        self.assertEqual(table["spk1"], {"lines": 3, "speechS": 7.0, "medianF0": 220.0, "cutoffHz": 170.0, "gender": "female"})
        self.assertEqual(table["spk0"], {"lines": 2, "speechS": 5.0, "medianF0": 120.0, "cutoffHz": 170.0, "gender": "male"})

    def test_format_has_a_row_per_speaker(self):
        table = {"spk0": {"lines": 2, "speechS": 5.0, "medianF0": None, "gender": "unknown"}}
        self.assertEqual(len(g.format_table(table).splitlines()), 2)

def male(lines):
    return {"lines": lines, "speechS": 60, "medianF0": 110, "gender": "male"}

def female(lines):
    return {"lines": lines, "speechS": 60, "medianF0": 220, "gender": "female"}

class Voices(unittest.TestCase):
    def test_pitch_string(self):
        self.assertEqual(g.pitch_string("+0Hz", 0), "+0Hz")
        self.assertEqual(g.pitch_string("+5Hz", -15), "-10Hz")
        self.assertEqual(g.pitch_string("-5Hz", 15), "+10Hz")

    def test_one_per_gender_is_plain(self):
        plan = g.assign_voices({"spk0": male(10), "spk1": female(5)}, "km-KH-SreymomNeural")
        self.assertEqual(plan["spk0"], {"voice": g.VOICE_MALE, "pitch": "+0Hz"})
        self.assertEqual(plan["spk1"], {"voice": g.VOICE_FEMALE, "pitch": "+0Hz"})

    def test_english_target_uses_the_english_voices(self):
        # The same rules, the target's male and female voice. Khmer (the default) is untouched.
        table = {"spk0": male(10), "spk1": female(5), "spk2": male(4), "spk3": {"lines": 1, "speechS": 1, "medianF0": None, "gender": "unknown"}}
        plan = g.assign_voices(table, "en-US-AvaNeural", "+0Hz", "en")
        self.assertEqual(plan["spk0"], {"voice": "en-US-AndrewNeural", "pitch": "+0Hz"})
        self.assertEqual(plan["spk1"], {"voice": "en-US-AvaNeural", "pitch": "+0Hz"})
        self.assertEqual(plan["spk2"], {"voice": "en-US-AndrewNeural", "pitch": "-15Hz"})
        self.assertEqual(plan["spk3"], {"voice": "en-US-AvaNeural", "pitch": "+0Hz"})
        khmer = g.assign_voices({"spk0": male(10)}, "km-KH-SreymomNeural")
        self.assertEqual(khmer["spk0"]["voice"], "km-KH-PisethNeural")

    def test_same_gender_gets_steps_by_line_count(self):
        table = {"spk0": male(5), "spk1": male(20), "spk2": male(10), "spk3": female(1)}
        plan = g.assign_voices(table, "km-KH-SreymomNeural", "+5Hz")
        self.assertEqual(plan["spk1"]["pitch"], "+5Hz")
        self.assertEqual(plan["spk2"]["pitch"], "-10Hz")
        self.assertEqual(plan["spk0"]["pitch"], "+20Hz")
        self.assertEqual(plan["spk3"]["pitch"], "+5Hz")

    def test_more_speakers_than_steps_cycles_with_warning(self):
        table = {f"spk{i}": male(10 - i) for i in range(4)}
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            plan = g.assign_voices(table, "km-KH-SreymomNeural")
        self.assertEqual(plan["spk3"]["pitch"], plan["spk0"]["pitch"])
        self.assertIn("only 3 distinct pitches", err.getvalue())

    def test_unknown_uses_fallback_at_base_pitch(self):
        unknown = {"lines": 1, "speechS": 1, "medianF0": None, "gender": "unknown"}
        plan = g.assign_voices({"spk0": unknown}, "km-KH-PisethNeural", "+3Hz")
        self.assertEqual(plan["spk0"], {"voice": "km-KH-PisethNeural", "pitch": "+3Hz"})

def spk(lines, speech_s, f0, gender):
    return {"lines": lines, "speechS": speech_s, "medianF0": f0, "gender": gender}

class MergeFragments(unittest.TestCase):
    def table(self):
        return {"m": spk(20, 60, 110, "male"), "m2": spk(10, 30, 140, "male"), "f": spk(15, 50, 220, "female"),
                "frag_m": spk(2, 5, 135, "male"), "frag_f": spk(2, 5, 180, "female"),
                "frag_u": spk(1, 1, 215, "unknown"), "silent": spk(1, 3, None, "unknown")}

    def test_fragments_join_closest_main_of_their_gender(self):
        table = self.table()
        labels = g.merge_fragments(["m", "frag_m", "frag_f", "frag_u", "silent", "f"], table)
        self.assertEqual(labels, ["m", "m2", "f", "f", "silent", "f"])
        self.assertNotIn("mergedInto", table["silent"])
        self.assertNotIn("mergedInto", table["m2"])

    def test_close_pitched_mains_of_one_gender_are_one_person(self):
        table = {"f1": spk(33, 90, 206, "female"), "f2": spk(29, 80, 243, "female"), "f3": spk(11, 40, 293, "female"),
                 "f4": spk(15, 50, 311, "female"), "m": spk(28, 70, 115, "male")}
        labels = g.merge_fragments(list(table), table)
        self.assertEqual(labels, ["f1", "f1", "f4", "f4", "m"])

    def test_equal_mains_of_one_voice_resolve_to_one_label(self):
        table = {k: spk(10, 30, 120, "male") for k in ("a", "b", "c")}
        labels = g.merge_fragments(["a", "b", "c"], table)
        self.assertEqual(len(set(labels)), 1)
        self.assertTrue(all(t["mergedInto"] in labels for t in table.values() if "mergedInto" in t))

    def test_no_main_of_that_gender_keeps_label(self):
        table = {"m": spk(20, 60, 110, "male"), "frag_f": spk(2, 5, 200, "female")}
        self.assertEqual(g.merge_fragments(["m", "frag_f"], table), ["m", "frag_f"])

    def test_no_main_speakers_changes_nothing(self):
        table = {"a": spk(2, 5, 110, "male"), "b": spk(2, 5, 220, "female")}
        self.assertEqual(g.merge_fragments(["a", "b"], table), ["a", "b"])

    def test_merged_copy_main_plan_and_use_no_pitch_step(self):
        table = self.table()
        g.merge_fragments(list(table), table)
        plan = g.assign_voices(table, g.VOICE_MALE)
        self.assertEqual(plan["frag_m"], plan["m2"])
        self.assertEqual(plan["frag_u"], {"voice": g.VOICE_FEMALE, "pitch": "+0Hz"})
        self.assertEqual(plan["m2"]["pitch"], "-15Hz")

    def test_merged_speaker_is_never_a_move_target(self):
        table = {"m": {"lines": 9, "gender": "male", "cutoffHz": 165},
                 "frag_f": {"lines": 1, "gender": "female", "cutoffHz": 165, "mergedInto": "x"}}
        self.assertEqual(g.fix_line_labels(["m"], [(220, 260)], table), (["m"], []))

class LineMaps(unittest.TestCase):
    plan = {"spk0": {"voice": g.VOICE_MALE, "pitch": "+0Hz"}, "spk1": {"voice": g.VOICE_FEMALE, "pitch": "+10Hz"}}

    def test_keys_are_strings_of_target_line_numbers(self):
        self.assertEqual(g.build_line_roles(["spk0", "spk1"], [1, 2], self.plan),
                         {"1": g.VOICE_MALE, "2": g.VOICE_FEMALE})
        self.assertEqual(g.build_line_pitches(["spk0", "spk1"], [1, 2], self.plan), {"1": "+0Hz", "2": "+10Hz"})

    def test_mismatch_raises(self):
        with self.assertRaisesRegex(ValueError, "voices: 2 speaker labels for 3 subtitle lines"):
            g.build_line_roles(["spk0", "spk1"], [1, 2, 3], self.plan)

class CacheKey(unittest.TestCase):
    def test_key_changes_with_every_input(self):
        base = ("hi", "v", "+0%", "+0%", "+0Hz")
        keys = {g.clip_cache_key(*base)}
        for i in range(5):
            changed = list(base)
            changed[i] += "x"
            keys.add(g.clip_cache_key(*changed))
        self.assertEqual(len(keys), 6)
        self.assertEqual(g.clip_cache_key(*base), g.clip_cache_key(*base))

class Characters(unittest.TestCase):
    def test_lines_without_a_voice_print_take_the_nearest_label(self):
        self.assertEqual(g.fill_gaps([None, "a", None, "b", None]), ["a", "a", "a", "b", "b"])
        self.assertEqual(g.fill_gaps([None, None]), [None, None])

    def test_same_voice_one_character_other_voice_another(self):
        try:
            import numpy
            import scipy
        except ImportError:
            self.skipTest("numpy/scipy not available outside the pyVideoTrans environment")
        a, b = [1.0, 0.1, 0.0], [0.0, 0.1, 1.0]
        got = g.cluster_labels([a, b, [0.98, 0.12, 0.01], None, [0.02, 0.1, 0.97], a])
        self.assertEqual(got[0], got[2])
        self.assertEqual(got[0], got[5])
        self.assertEqual(got[1], got[4])
        self.assertNotEqual(got[0], got[1])
        self.assertEqual(got[3], got[2])
        self.assertEqual(g.cluster_labels([a]), ["spk0"])
        c = [0.0, 1.0, 0.0]
        self.assertEqual(len(set(g.cluster_labels([a, b, c, a, b, c]))), 3)
        self.assertEqual(len(set(g.cluster_labels([a, b, c, a, b, c], count=2))), 2)
        self.assertEqual(len(set(g.cluster_labels([a, b, c, a, b, c], count=1))), 1)
        near = [[1.0, 0.0, 0.0], [0.99, 0.05, 0.0], [0.0, 1.0, 0.0], [0.02, 0.99, 0.0]]
        self.assertEqual(g.cluster_labels(near, count=4), g.cluster_labels(near))

class Tones(unittest.TestCase):
    def test_low_tone_male_high_tone_female(self):
        try:
            import librosa
            import numpy as np
        except ImportError:
            self.skipTest("librosa not available outside the pyVideoTrans environment")
        sr = 16000
        t = np.arange(sr) / sr
        pieces = [0.5 * np.sin(2 * np.pi * (120 if i % 2 == 0 else 220) * t) for i in range(12)]
        samples = (np.concatenate(pieces) * 32767).astype(np.int16)
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tones.wav"
            with wave.open(str(path), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(sr)
                w.writeframes(samples.tobytes())
            cues = [cue(i, i + 1) for i in range(12)]
            labels = ["low" if i % 2 == 0 else "high" for i in range(12)]
            table = g.speaker_table(str(path), cues, labels)
        self.assertEqual(table["low"]["gender"], "male")
        self.assertEqual(table["high"]["gender"], "female")

if __name__ == "__main__":
    unittest.main()
