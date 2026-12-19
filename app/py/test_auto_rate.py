"""Unit 102 auto voice speed (auto_rate.py). Run from this folder:  python3.10 -m unittest test_auto_rate"""
import unittest

import auto_rate as a

L = "ក" * 20

class PickRate(unittest.TestCase):
    def test_lines_with_room_stay_at_normal_speed(self):
        self.assertEqual(a.pick_rate([(0, 3000, L), (4000, 7000, L), (8000, 11000, L)]), 0)

    def test_lines_a_bit_too_long_take_the_first_step_that_fits(self):
        lines = [(i * 2000, i * 2000 + 1800, L) for i in range(5)] + [(10000, 13000, "")]
        self.assertEqual(a.pick_rate(lines), 10)

    def test_far_too_long_stops_at_the_fastest_step(self):
        self.assertEqual(a.pick_rate([(i * 500, i * 500 + 400, L) for i in range(10)]), 20)

    def test_empty_lines_are_not_counted(self):
        lines = [(0, 3000, L), (100, 200, "  "), (4000, 7000, L)]
        self.assertEqual(a.over_share(lines, 0), 0.0)

    def test_the_last_line_uses_its_own_length(self):
        self.assertEqual(a.over_share([(0, 1000, L)], 0), 1.0)
        self.assertEqual(a.over_share([(0, 3000, L)], 0), 0.0)

    def test_punctuation_is_not_speech(self):
        self.assertEqual(a.letters("ក ខ។!?"), 2)

if __name__ == "__main__":
    unittest.main()
