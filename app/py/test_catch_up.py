"""The dub catch-up after a clip that ran past its slot (catch_up.py). Pure layout, then the replaced method on a fake
SpeedRate. Run from this folder:  python3.10 -m unittest test_catch_up"""
import io
import random
import tempfile
import types
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest import mock

import catch_up as c

def engine_layout(first_start, slots, lengths):
    """The arithmetic of pyVideoTrans v4.15 task/_rate.py:676-697 (SpeedRate._concat_audio_aligned), to compare with."""
    out, total = [], first_start
    for slot, n in zip(slots, lengths):
        if slot <= 0:
            out.append(None)
            continue
        start = total
        if n is None:
            total += slot
            out.append((start, start + slot, 0))
            continue
        total += n
        tail = slot - n if n < slot else 0
        total += tail
        out.append((start, start + n, tail))
    return out

REAL_FIRST = 402770
REAL_SLOTS = [770, 3560, 2080, 2500]
REAL_CLIPS = [1750, 1860, 2080, 1500]

class Layout(unittest.TestCase):
    def test_line_158_no_longer_makes_every_later_line_late(self):
        engine = engine_layout(REAL_FIRST, REAL_SLOTS, REAL_CLIPS)
        self.assertEqual([p[0] - due for p, due in zip(engine, (402770, 403540, 407100, 409180))], [0, 980, 980, 980])
        got = c.layout(REAL_FIRST, REAL_SLOTS, REAL_CLIPS)
        self.assertEqual(c.lateness(REAL_FIRST, REAL_SLOTS, got), [0, 980, 0, 0])
        self.assertEqual(got[1], (404520, 406380, 720), "159 keeps its whole clip; its silence shrinks 1700 -> 720 ms")

    def test_with_no_clip_past_its_slot_it_is_the_engine_exactly(self):
        rnd = random.Random(7)
        for _ in range(300):
            slots = [rnd.choice([0, rnd.randint(1, 6000)]) for _ in range(rnd.randint(1, 30))]
            clips = [None if rnd.random() < 0.1 else rnd.randint(1, max(s, 1)) for s in slots]
            first = rnd.randint(0, 3000)
            self.assertEqual(c.layout(first, slots, clips), engine_layout(first, slots, clips))

    def test_never_overlaps_never_cuts_never_later_than_the_engine(self):
        rnd = random.Random(11)
        for _ in range(300):
            slots = [rnd.randint(1, 5000) for _ in range(rnd.randint(1, 30))]
            clips = [None if rnd.random() < 0.1 else rnd.randint(1, 8000) for _ in slots]
            got, engine = c.layout(0, slots, clips), engine_layout(0, slots, clips)
            for i, (p, e) in enumerate(zip(got, engine)):
                self.assertEqual(p[1] - p[0], e[1] - e[0], "every clip keeps its full length")
                self.assertLessEqual(p[0], e[0])
                self.assertGreaterEqual(p[0], sum(slots[:i]), "never earlier than its own slot")
                if i:
                    self.assertEqual(p[0], got[i - 1][1] + got[i - 1][2], "starts where the line before and its silence end")

    def test_back_to_back_lines_stay_late_until_there_is_silence(self):
        got = c.layout(0, [1000, 1000, 1000, 3000], [2000, 1000, 1000, 500])
        self.assertEqual(c.lateness(0, [1000, 1000, 1000, 3000], got), [0, 1000, 1000, 1000])
        self.assertEqual(got[3], (4000, 4500, 1500), "the last line takes the 1000 ms back from its silence")

    def test_a_line_with_no_clip_is_its_slot_of_silence_and_a_slot_of_zero_is_skipped(self):
        self.assertEqual(c.layout(500, [1000, 0, 800], [None, 400, 300]), [(500, 1500, 0), None, (1500, 1800, 500)])

class FakeRate:
    """What concat_audio_caught_up uses of a SpeedRate."""

    def __init__(self, queue, pad=0, total=0):
        self.queue_tts, self.audio0_left_pad, self.raw_total_time = queue, pad, total
        self.concat = None

    def _create_silen_file(self, name, ms):
        return f"silence:{name}:{max(1, int(ms))}"

    def _exec_concat_audio(self, files):
        self.concat = files

class Method(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def items(self, slots, clips):
        out = []
        for i, (slot, ms) in enumerate(zip(slots, clips)):
            f = self.tmp / f"{i}.wav"
            if ms is not None:
                f.write_bytes(b"x")
            out.append({"line": i + 1, "start_time": 0, "end_time": 0, "source_duration": slot, "filename": str(f)})
        return out

    def run_on(self, rate, clips):
        lengths = {it["filename"]: ms for it, ms in zip(rate.queue_tts, clips)}
        err = io.StringIO()
        with mock.patch.object(c, "_clip_ms", lambda p: lengths[p]), redirect_stderr(err):
            c.concat_audio_caught_up(rate)
        return err.getvalue()

    def test_real_lines_join_and_times_and_log(self):
        q = self.items(REAL_SLOTS, REAL_CLIPS)
        q[0]["start_time"] = REAL_FIRST
        rate = FakeRate(q, total=REAL_FIRST + sum(REAL_SLOTS) + 2000)
        log = self.run_on(rate, REAL_CLIPS)
        self.assertEqual([(it["start_time"], it["end_time"]) for it in q],
                         [(402770, 404520), (404520, 406380), (407100, 409180), (409180, 410680)])
        self.assertEqual(rate.concat, ["silence:head_0:402770", q[0]["filename"], q[1]["filename"], "silence:tail_1:720",
                                       q[2]["filename"], q[3]["filename"], "silence:tail_3:1000",
                                       "silence:append_video_end:2000"])
        self.assertIn("dub catch-up: 1 lines started late", log)
        self.assertIn("0.98 s", log)

    def test_missing_clip_and_first_line_padding_are_the_engines(self):
        q = self.items([3000, 1000], [1000, None])
        q[0]["end_time"] = 3000
        rate = FakeRate(q, pad=1200, total=5000)
        log = self.run_on(rate, [1000, None])
        self.assertEqual((q[0]["start_time"], q[0]["source_duration"]), (1200, 1800))
        self.assertEqual(rate.concat, ["silence:head_0:1200", q[0]["filename"], "silence:tail_0:800",
                                       "silence:nofilename_1:1000", "silence:append_video_end:1000"])
        self.assertEqual(log, "", "nothing late, nothing said")

class Install(unittest.TestCase):
    def test_replaces_speedrate_only(self):
        own = lambda self: "text dubbing"
        base = type("SpeedRate", (), {"_concat_audio_aligned": lambda self: "engine"})
        sub = type("TtsSpeedRate", (base,), {"_concat_audio_aligned": own})
        mod = types.SimpleNamespace(SpeedRate=base, TtsSpeedRate=sub)
        c.install(mod)
        c.install(mod)
        self.assertIs(mod.SpeedRate._concat_audio_aligned, c.concat_audio_caught_up)
        self.assertIs(mod.TtsSpeedRate._concat_audio_aligned, own)

if __name__ == "__main__":
    unittest.main()
