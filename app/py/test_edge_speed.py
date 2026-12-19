"""Unit 139: edge_speed wrappers, with fake engine objects (no network, no pyVideoTrans import)."""
import asyncio
import contextlib
import io
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

import edge_speed
import run_episode as r

def vail(p):
    return Path(p).is_file() and Path(p).stat().st_size > 0

class ConvertAfterSave(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.events = []

    def engine(self, delays, convert_ok=True):
        events = self.events

        class Engine:
            def _exit(self):
                return False

            async def _create_audio_with_retry(self, item, index, total, sem):
                await asyncio.sleep(delays[item["line"]])
                Path(item["filename"] + ".mp3").write_bytes(b"mp3")
                events.append(("saved", item["line"]))

            def convert_to_wav(self, mp3, wav):
                Path(wav).write_bytes(b"half" if not convert_ok else b"wav")
                events.append(("converted", Path(wav).stem))
                return convert_ok
        return Engine

    def run_lines(self, Engine, lines):
        wrapped = edge_speed.convert_after_save(Engine._create_audio_with_retry, vail, lambda self: False)
        items = [{"line": n, "filename": str(self.dir / f"{n}")} for n in lines]

        async def go():
            await asyncio.gather(*(wrapped(Engine(), it, i, len(items), None) for i, it in enumerate(items)))
        asyncio.run(go())
        return items

    def test_each_line_is_converted_right_after_its_save_while_others_download(self):
        self.run_lines(self.engine({1: 0.0, 2: 0.3}), [1, 2])
        self.assertEqual(self.events, [("saved", 1), ("converted", "1"), ("saved", 2), ("converted", "2")])
        self.assertTrue(vail(self.dir / "1") and vail(self.dir / "2"))

    def test_a_line_that_already_has_its_wav_is_not_converted_again(self):
        (self.dir / "1").write_bytes(b"cached")
        self.run_lines(self.engine({1: 0.0}), [1])
        self.assertEqual(self.events, [("saved", 1)])

    def test_a_failed_conversion_keeps_the_mp3_and_removes_the_half_wav(self):
        self.run_lines(self.engine({1: 0.0}, convert_ok=False), [1])
        self.assertFalse((self.dir / "1").exists())
        self.assertTrue(vail(self.dir / "1.mp3"))

    def test_a_stopped_run_converts_nothing(self):
        Engine = self.engine({1: 0.0})
        wrapped = edge_speed.convert_after_save(Engine._create_audio_with_retry, vail, lambda self: True)
        asyncio.run(wrapped(Engine(), {"line": 1, "filename": str(self.dir / "1")}, 0, 1, None))
        self.assertEqual(self.events, [("saved", 1)])

class RetryLog(unittest.TestCase):
    def save_with(self, error):
        class Base:
            async def save(self, path):
                raise error
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(type(error)):
            asyncio.run(edge_speed.logging_communicate(Base)().save("x.mp3"))
        return err.getvalue().strip()

    def test_each_failed_attempt_logs_its_type_and_is_raised_unchanged(self):
        class NoAudioReceived(Exception):
            pass
        self.assertEqual(self.save_with(NoAudioReceived("secret line text")), "edge error: NoAudioReceived")

    def test_an_http_error_logs_its_status_not_the_url(self):
        class WSServerHandshakeError(Exception):
            status = 403
        self.assertEqual(self.save_with(WSServerHandshakeError("wss://example/?key=abc")), "edge error: WSServerHandshakeError 403")

    def test_a_timeout_logs_timeout(self):
        self.assertEqual(self.save_with(asyncio.TimeoutError()), "edge error: timeout")

    def test_a_good_save_logs_nothing(self):
        class Base:
            async def save(self, path):
                return "ok"
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(asyncio.run(edge_speed.logging_communicate(Base)().save("x.mp3")), "ok")
        self.assertEqual(err.getvalue(), "")

class PitchedLinesOnce(unittest.TestCase):
    queue = [{"line": 1, "text": "a"}, {"line": 2, "text": "b"}, {"line": 3, "text": " "}, {"line": 4, "text": "d"}]
    pitches = {"2": "-3Hz", "3": "+2Hz"}

    def test_pitched_lines_are_left_out_of_the_engine_queue(self):
        sent = []
        run = edge_speed.skip_pitched(lambda *, queue_tts, **kw: sent.append(queue_tts), lambda: self.pitches)
        with contextlib.redirect_stderr(io.StringIO()):
            run(queue_tts=self.queue, language="km")
        self.assertEqual([it["line"] for it in sent[0]], [1, 3, 4])

    def test_the_pitch_pass_makes_exactly_the_lines_left_out(self):
        left_out = [it for it in self.queue if it not in edge_speed.without_pitched(self.queue, self.pitches)]
        made = []

        async def fake(sem, item, *args):
            made.append(item["line"])
        base = types.SimpleNamespace(BaseCon=types.SimpleNamespace(convert_to_wav=None))
        mods = {"videotrans": mock.MagicMock(), "videotrans.configure": mock.MagicMock(), "videotrans.configure.base": base}
        with mock.patch.dict(sys.modules, mods), mock.patch.object(r, "_speak_at_pitch", fake):
            r.regenerate_pitched(self.queue, self.pitches, {"2": "v", "3": "v"},
                                 {"rate": "+0%", "volume": "+0%"}, Path(tempfile.mkdtemp()))
        self.assertEqual(made, [it["line"] for it in left_out])

    def test_a_pitched_line_the_pitch_pass_could_not_make_goes_to_remake_missing(self):
        d = Path(tempfile.mkdtemp())
        queue = [{"line": 2, "text": "b", "filename": str(d / "2.wav")}]  # No clip: the engine never made it
        self.assertEqual(r._missing_items(queue), queue)

    def test_an_all_pitched_queue_skips_the_engine(self):
        called = []
        run = edge_speed.skip_pitched(lambda **kw: called.append(1), lambda: {"1": "-3Hz"})
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertIsNone(run(queue_tts=[{"line": 1, "text": "a"}]))
        self.assertEqual(called, [])

    def test_no_pitches_sends_the_whole_queue(self):
        sent = []
        edge_speed.skip_pitched(lambda *, queue_tts, **kw: sent.append(queue_tts), lambda: {})(queue_tts=self.queue)
        self.assertEqual(sent, [self.queue])

class Install(unittest.TestCase):
    def fakes(self):
        class EdgeTTS:
            async def _create_audio_with_retry(self, item, *a):
                pass

        class Communicate:
            pass
        edgetts = types.SimpleNamespace(EdgeTTS=EdgeTTS, Communicate=Communicate, vail_file=vail,
                                        _control_obj=types.SimpleNamespace(_stop_event=None))
        stage = types.SimpleNamespace(run_tts=lambda **kw: None)
        return edgetts, stage

    def test_installing_twice_wraps_once(self):
        edgetts, stage = self.fakes()
        orig_create, orig_comm, orig_run = edgetts.EdgeTTS._create_audio_with_retry, edgetts.Communicate, stage.run_tts
        for _ in range(2):
            self.assertTrue(edge_speed.install(edgetts, stage, lambda: {}))
        self.assertIs(edgetts.EdgeTTS._create_audio_with_retry._edge_speed_original, orig_create)
        self.assertIs(edgetts.Communicate._edge_speed_base, orig_comm)
        self.assertIs(stage.run_tts._edge_speed_original, orig_run)

    def test_a_changed_engine_gets_a_warning_and_nothing_changes(self):
        edgetts, stage = self.fakes()
        del edgetts.Communicate
        before = stage.run_tts
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertFalse(edge_speed.install(edgetts, stage, lambda: {}))
        self.assertIn("edge_speed not installed", err.getvalue())
        self.assertIs(stage.run_tts, before)

if __name__ == "__main__":
    unittest.main()
