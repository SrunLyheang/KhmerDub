"""Tests for speaker_gender.gender_counts (the AI speaker guess tests went with the guess, unit 140).

Run:  cd pyvideotrans && uv run --no-sync python -I -m unittest discover -s ../app/py -v
"""
import unittest

import speaker_gender as g

class GenderCounts(unittest.TestCase):
    def test_counts_lines_by_voice(self):
        plan = {"m": {"voice": g.VOICE_MALE}, "f": {"voice": g.VOICE_FEMALE}}
        self.assertEqual(g.gender_counts(["f", "f", "m"], plan), {"lines": 3, "male": 1, "female": 2})

if __name__ == "__main__":
    unittest.main()
