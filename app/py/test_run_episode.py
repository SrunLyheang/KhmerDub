"""Tests for run_episode.py that need no pyVideoTrans and no models.

Run:  cd pyvideotrans && uv run --no-sync python -I -m unittest discover -s ../app/py -v
"""
import contextlib
import copy
import io
import json
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path

import run_episode as r

SCRIPT = Path(r.__file__)

def good_config(video: str, out_dir: str) -> dict:
    return {
        "video": video,
        "outDir": out_dir,
        "target": "km",
        "options": {
            "recognition": {"engine": "faster-whisper", "sourceLanguage": "zh-cn", "model": "large-v3-turbo", "llmCorrection": False},
            "translation": {"engine": "deepseek", "review": False},
            "voice": {"mode": "single", "role": "km-KH-SreymomNeural", "rate": "+0%", "volume": "+0%", "pitch": "+0Hz"},
            "audio": {"separateVocals": True, "ttsSpeedup": True, "slowVideo": False, "backgroundVolume": 2.5},
            "speakers": {"diarize": False, "count": 0},
            "subtitles": {"burn": True},
            "episodes": {"minMin": 10, "maxMin": 20, "minRestMin": 5},
        },
    }

class TempDirCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.video = self.dir / "ep01.mp4"
        self.video.write_bytes(b"not really a video")
        self.cfg = good_config(str(self.video), str(self.dir / "work"))

    def assertConfigError(self, cfg, text):
        with self.assertRaises(r.ConfigError) as cm:
            r.validate_config(cfg)
        self.assertIn(text, str(cm.exception))

class MissedSpeechModel(unittest.TestCase):
    """Unit 113: FunASR movies hear missed speech with the downloaded faster-whisper model, not "Fun-ASR-Nano-2512"."""

    def test_funasr_uses_the_faster_whisper_default(self):
        self.assertEqual(r.missed_speech_model({"engine": "funasr", "model": "Fun-ASR-Nano-2512"}), "large-v3-turbo")
        self.assertEqual(r.missed_speech_model({"engine": "qwen-asr", "model": "1.7B"}), "large-v3-turbo")

    def test_faster_whisper_keeps_its_own_model(self):
        self.assertEqual(r.missed_speech_model({"engine": "faster-whisper", "model": "medium"}), "medium")

class RemoveScratch(TempDirCase):
    """Unit 111: the runner removes its own tmp/<pid> on every exit, and nothing else."""

    def run_main(self, pipeline):
        import os
        scratch = self.dir / "tmp" / str(os.getpid())
        (scratch / "abc").mkdir(parents=True)
        (scratch / "abc" / "novoice.mp4").write_bytes(b"big")
        config = self.dir / "config.json"
        config.write_text(json.dumps(self.cfg), encoding="utf-8")

        def fake(cfg, report, state):
            state["scratch"] = str(scratch)
            return pipeline()

        out, cwd = os.dup(1), os.getcwd()
        try:
            with mock_attr(r, "run_pipeline", fake):
                code = r.main(["run_episode.py", str(config)])
        finally:
            os.dup2(out, 1)
            os.close(out)
            os.chdir(cwd)
            sys.stdout = sys.__stdout__
        return code, scratch

    def test_removed_after_a_review_stop(self):
        code, scratch = self.run_main(lambda: {"review": True, "target_srt": "x", "source_srt": "y"})
        self.assertEqual(code, 0)
        self.assertFalse(scratch.exists())

    def test_removed_after_a_failure(self):
        def boom():
            raise RuntimeError("dubbing: no")
        code, scratch = self.run_main(boom)
        self.assertEqual(code, 1)
        self.assertFalse(scratch.exists())

    def test_a_folder_not_named_after_this_process_is_left(self):
        other = self.dir / "tmp" / "dubbing_cache"
        other.mkdir(parents=True)
        self.assertFalse(r.remove_scratch(str(other)))
        self.assertTrue(other.exists())
        self.assertFalse(r.remove_scratch(None))

class CheckTracks(TempDirCase):
    """Unit 119: the separated background and Chinese voice are kept for the check editor at a review stop."""

    def wav(self, name, channels, seconds=1.0):
        path = self.dir / "scratch" / name
        path.parent.mkdir(exist_ok=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
                        "-ac", str(channels), str(path)], check=True)
        return str(path)

    def probe(self, path):
        p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                            "stream=channels,codec_name:format=duration", "-of", "json", str(path)],
                           capture_output=True, text=True, check=True)
        info = json.loads(p.stdout)
        return info["streams"][0]["codec_name"], info["streams"][0]["channels"], float(info["format"]["duration"])

    def keep(self, instrument, vocal):
        out = self.dir / "out" / "ep01"
        trk = types.SimpleNamespace(cfg=types.SimpleNamespace(instrument=instrument, vocal=vocal))
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            r.keep_check_tracks(trk, str(out))
        return out, err.getvalue()

    def assertNoPart(self, out):
        self.assertEqual([p.name for p in out.iterdir() if ".part" in p.name], [])

    def test_both_tracks_are_kept_small_and_as_long_as_the_part(self):
        out, _ = self.keep(self.wav("instrument.wav", 2, 2.0), self.wav("vocal.wav", 2, 2.0))
        codec, channels, seconds = self.probe(out / "check-bg.m4a")
        self.assertEqual((codec, channels), ("aac", 2))
        self.assertAlmostEqual(seconds, 2.0, delta=0.1)
        codec, channels, seconds = self.probe(out / "check-zh.m4a")
        self.assertEqual((codec, channels), ("aac", 1))
        self.assertAlmostEqual(seconds, 2.0, delta=0.1)
        self.assertNoPart(out)

    def test_no_check_dir_keeps_nothing(self):
        trk = types.SimpleNamespace(cfg=types.SimpleNamespace(instrument=self.wav("instrument.wav", 2), vocal=None))
        r.keep_check_tracks(trk, None)
        self.assertFalse((self.dir / "out").exists())

    def test_a_folder_that_cannot_be_made_does_not_fail(self):
        (self.dir / "out").write_text("a file where the folder should be")
        trk = types.SimpleNamespace(cfg=types.SimpleNamespace(instrument=self.wav("instrument.wav", 2), vocal=None))
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            r.keep_check_tracks(trk, str(self.dir / "out" / "ep01"))
        self.assertIn("check tracks skipped", err.getvalue())

    def test_no_separation_keeps_nothing_and_does_not_fail(self):
        out, err = self.keep(str(self.dir / "scratch" / "missing.wav"), "")
        self.assertEqual(list(out.iterdir()), [])
        self.assertEqual(err, "")

    def test_a_missing_instrument_writes_no_background_and_removes_an_old_one(self):
        out = self.dir / "out" / "ep01"
        out.mkdir(parents=True)
        (out / "check-bg.m4a").write_bytes(b"from an earlier stop")
        out, _ = self.keep(None, self.wav("vocal.wav", 1))
        self.assertFalse((out / "check-bg.m4a").exists())
        self.assertTrue((out / "check-zh.m4a").is_file())
        self.assertNoPart(out)

    def test_a_failed_encode_is_logged_not_raised(self):
        bad = self.dir / "scratch" / "instrument.wav"
        bad.parent.mkdir()
        bad.write_bytes(b"not a wav at all")
        out, err = self.keep(str(bad), self.wav("vocal.wav", 1))
        self.assertFalse((out / "check-bg.m4a").exists())
        self.assertTrue((out / "check-zh.m4a").is_file())
        self.assertIn("check track check-bg.m4a skipped", err)
        self.assertNoPart(out)

@contextlib.contextmanager
def mock_attr(obj, name, value):
    old = getattr(obj, name)
    setattr(obj, name, value)
    try:
        yield
    finally:
        setattr(obj, name, old)

class ScratchFolders(TempDirCase):
    def test_record_scratch_folder_appends_distinct_paths_once(self):
        note = self.dir / "scratch.txt"
        first = self.dir / "tmp" / "first"
        second = self.dir / "tmp" / "second"

        r.record_scratch_folder(note, first)
        r.record_scratch_folder(note, second)
        r.record_scratch_folder(note, first)

        self.assertEqual(note.read_text(encoding="utf-8"), f"{first}\n{second}\n")

    def test_record_scratch_folder_preserves_existing_line_without_newline(self):
        note = self.dir / "scratch.txt"
        first = self.dir / "tmp" / "first"
        second = self.dir / "tmp" / "second"
        note.write_text(str(first), encoding="utf-8")

        r.record_scratch_folder(note, second)

        self.assertEqual(note.read_text(encoding="utf-8"), f"{first}\n{second}\n")

class CountMissing(TempDirCase):
    def test_present_missing_and_empty(self):
        ok = self.dir / "0.wav"
        ok.write_bytes(b"RIFF....")
        empty = self.dir / "1.wav"
        empty.write_bytes(b"")
        queue = [
            {"text": "hello", "filename": str(ok)},
            {"text": "hello", "filename": str(self.dir / "nope.wav")},
            {"text": "hello", "filename": str(empty)},
            {"text": "hello", "filename": ""},
        ]
        self.assertEqual(r.count_missing(queue), 3)

    def test_lines_without_text_are_ignored(self):
        queue = [
            {"text": "", "filename": str(self.dir / "a.wav")},
            {"text": "   ", "filename": str(self.dir / "b.wav")},
            {"filename": str(self.dir / "c.wav")},
        ]
        self.assertEqual(r.count_missing(queue), 0)

    def test_empty_queue(self):
        self.assertEqual(r.count_missing([]), 0)

    def test_punctuation_only_line_needs_no_clip(self):
        self.assertEqual(r.count_missing([{"line": 247, "text": "។"}, {"line": 248, "text": " ... "}]), 0)
        self.assertEqual(r.count_missing([{"line": 1, "text": "សួស្តី។"}]), 1)

class RemakeMissing(TempDirCase):
    def test_only_missing_lines_are_made_again_with_their_voice_and_pitch(self):
        import sys
        import types
        from unittest import mock

        base = types.SimpleNamespace(BaseCon=types.SimpleNamespace(convert_to_wav=None))
        ok = self.dir / "1.wav"
        ok.write_bytes(b"RIFF....")
        queue = [{"line": 1, "text": "hi", "filename": str(ok)},
                 {"line": 2, "text": "hello", "filename": str(self.dir / "2.wav")}]
        calls = []

        async def fake(sem, item, voice, pitch, rate, volume, cache_dir, convert, keep_on_fail=False):
            calls.append((item["line"], voice, pitch, rate))

        voice = {"role": "km-KH-PisethNeural", "pitch": "+5Hz", "rate": "+10%", "volume": "+10%"}
        mods = {"videotrans": mock.MagicMock(), "videotrans.configure": mock.MagicMock(), "videotrans.configure.base": base}
        with mock.patch.dict(sys.modules, mods), mock.patch.object(r, "_speak_at_pitch", fake):
            n = r.remake_missing(queue, {"2": "-3Hz"}, {}, voice, self.dir / "cache", rounds=1)
        self.assertEqual((n, calls), (1, [(2, "km-KH-PisethNeural", "-3Hz", "+10%")]))

    def test_a_line_edge_drops_again_gets_another_round(self):
        import sys
        import types
        from unittest import mock

        base = types.SimpleNamespace(BaseCon=types.SimpleNamespace(convert_to_wav=None))
        queue = [{"line": 197, "text": "សួស្តី", "filename": str(self.dir / "197.wav")}]
        calls = []

        async def flaky(sem, item, *args, **kwargs):
            calls.append(item["line"])
            if len(calls) == 2:
                Path(item["filename"]).write_bytes(b"RIFF....")

        voice = {"role": "km-KH-PisethNeural", "pitch": "+5Hz", "rate": "+10%", "volume": "+10%"}
        mods = {"videotrans": mock.MagicMock(), "videotrans.configure": mock.MagicMock(), "videotrans.configure.base": base}
        with mock.patch.dict(sys.modules, mods), mock.patch.object(r, "_speak_at_pitch", flaky):
            r.remake_missing(queue, {}, {}, voice, self.dir / "cache", pause_s=0)
        self.assertEqual((calls, r.count_missing(queue)), ([197, 197], 0))

    def test_pause_doubles_between_rounds_up_to_the_cap(self):
        from unittest import mock

        base = mock.MagicMock()
        queue = [{"line": 3, "text": "សួស្តី", "filename": str(self.dir / "3.wav")}]

        async def refuses(sem, item, *args, **kwargs):  # Edge never makes it
            pass

        voice = {"role": "km-KH-PisethNeural", "pitch": "+0Hz", "rate": "+0%", "volume": "+0%"}
        mods = {"videotrans": mock.MagicMock(), "videotrans.configure": mock.MagicMock(), "videotrans.configure.base": base}
        with mock.patch.dict(sys.modules, mods), mock.patch.object(r, "_speak_at_pitch", refuses), \
                mock.patch.object(r.time, "sleep") as sleep:
            r.remake_missing(queue, {}, {}, voice, self.dir / "cache")
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [30, 60, 120, 120, 120])

class MissingMessage(TempDirCase):
    def test_untranslated_lines_are_named(self):
        queue = [{"line": 8, "text": "宅宅宅宅宅宅宅宅宅宅宅宅宅宅"}, {"line": 9, "text": "សួស្តី"}]
        msg = r.missing_message(queue, "/x/km.srt")
        self.assertIn("1 lines are not in Khmer", msg)
        self.assertIn('line 8 ("宅宅宅', msg)
        self.assertIn("1 more missing, probably throttled", msg)
        self.assertIn("/x/km.srt", msg)

    def test_khmer_only_means_throttled(self):
        msg = r.missing_message([{"line": 1, "text": "សួស្តី"}], "/x/km.srt")
        self.assertEqual(msg, "Edge TTS: 1 lines missing (probably throttled), rerun to retry")

    def test_english_target_names_lines_without_latin_letters(self):
        queue = [{"line": 3, "text": "你好吗"}, {"line": 4, "text": "Hello there"}]
        msg = r.missing_message(queue, "/x/en.srt", "en")
        self.assertIn("1 lines are not in English", msg)
        self.assertIn('line 3 ("你好吗…")', msg)
        self.assertIn("/x/en.srt", msg)
        self.assertEqual(r.missing_message([{"line": 4, "text": "Hello there"}], "/x/en.srt", "en"),
                         "Edge TTS: 1 lines missing (probably throttled), rerun to retry")

class KmStyle(TempDirCase):
    def fake_base(self):
        class BaseTrans:
            def _get_key(self, it):
                return f"key-{it}"
        return type("Base", (), {"get_prompt": staticmethod(lambda **kw: "rules\n{lang_prompt}\nend"), "BaseTrans": BaseTrans})

    def test_style_goes_after_lang_prompt_and_into_cache_key(self):
        style = self.dir / "km-style.txt"
        style.write_text("SPEAK NATURALLY", encoding="utf-8")
        base = self.fake_base()
        self.assertTrue(r.add_km_style(base, style))
        self.assertEqual(base.get_prompt(ainame="deepseek"), "rules\n{lang_prompt}\nSPEAK NATURALLY\nend")
        key = base.BaseTrans()._get_key("hi")
        style.write_text("OTHER RULES", encoding="utf-8")
        base2 = self.fake_base()
        r.add_km_style(base2, style)
        self.assertTrue(key.startswith("key-hi-"))
        self.assertNotEqual(key, base2.BaseTrans()._get_key("hi"))

    def test_chinese_sources_get_the_chinese_style_file(self):
        for lang in ("zh-cn", "zh-tw", "yue", "auto"):
            self.assertEqual(r.style_file_for(lang), r.KM_STYLE_ZH)
        self.assertEqual(r.style_file_for("en"), r.KM_STYLE)
        self.assertTrue(r.KM_STYLE_ZH.is_file())

    def test_missing_file_changes_nothing(self):
        base = self.fake_base()
        self.assertFalse(r.add_km_style(base, self.dir / "nope.txt"))
        self.assertEqual(base.BaseTrans()._get_key("hi"), "key-hi")

class OwnerLineRoles(unittest.TestCase):
    def test_marked_lines_get_that_genders_voice_by_position(self):
        self.assertEqual(r.owner_line_roles({"1": "male", "3": "female"}, [5, 6, 7]),
                         {"5": "km-KH-PisethNeural", "7": "km-KH-SreymomNeural"})

    def test_bad_marks_are_skipped(self):
        self.assertEqual(r.owner_line_roles({"4": "male", "1": "child"}, [1, 2]), {})

class EmptyLines(unittest.TestCase):
    def test_counts_only_lines_with_words_in_the_source(self):
        self.assertEqual(r.empty_lines(["你好", "再见", "…"], ["សួស្តី", "", ""]), [2])

    def test_none_empty(self):
        self.assertEqual(r.empty_lines(["a", "b"], ["x", "y"]), [])

    def test_whitespace_counts_as_empty(self):
        self.assertEqual(r.empty_lines(["a"], ["  "]), [1])

class ThaiLines(unittest.TestCase):
    def test_finds_a_thai_word_inside_a_khmer_line(self):
        self.assertEqual(r.thai_lines(["សួស្តី", "ខ្ញុំพยักក្បាល", "Mu Qingyan"]), [2])

    def test_khmer_only_is_clean(self):
        self.assertEqual(r.thai_lines(["ខ្ញុំងក់ក្បាលយ៉ាងម៉ឺងម៉ាត់", ""]), [])

    def test_chinese_left_in_a_khmer_line(self):
        self.assertEqual(r.thai_lines(["那就红薯三百斤，四十斤猪肉", "ធំ越ល្អ", "សួស្តី？！"]), [1, 2])

class RetimeLike(unittest.TestCase):
    def test_copies_source_times_onto_stretched_target(self):
        tgt = [{"start_time": 0, "end_time": 3180, "startraw": "a", "endraw": "b", "time": "a --> b"}]
        src = [{"start_time": 0, "end_time": 2500, "startraw": "00:00:00,000", "endraw": "00:00:02,500"}]
        r.retime_like(tgt, src)
        self.assertEqual((tgt[0]["end_time"], tgt[0]["time"]), (2500, "00:00:00,000 --> 00:00:02,500"))

class Hallucinations(unittest.TestCase):
    def test_loops_are_found(self):
        texts = ["宅" * 18, "你好，我是李明", "谢谢观看" * 8, "哈哈哈", "宅宅 宅宅宅宅宅宅"]
        self.assertEqual(r.hallucinated_indexes(texts), [0, 2, 4])

    def test_longer_phrase_loops_are_found(self):
        texts = ["Mr. Sterling, " * 4, "Mr. Sterling, Mr. Sterling", "你好，你好，你好"]
        self.assertEqual(r.hallucinated_indexes(texts), [0])

    def test_keep_except(self):
        self.assertEqual(r.keep_except(["a", "b", "c"], {1}), ["a", "c"])

class ExtraParams(TempDirCase):
    def test_slow_video_and_background_volume(self):
        extra = r.extra_params(self.cfg)
        self.assertIs(extra["video_autorate"], False)
        self.assertEqual(extra["backaudio_volume"], 2.5)
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["audio"]["slowVideo"] = True
        cfg["options"]["audio"]["backgroundVolume"] = 4
        self.assertIs(r.extra_params(cfg)["video_autorate"], True)
        self.assertEqual(r.extra_params(cfg)["backaudio_volume"], 4)

    def test_bed_mode_leaves_the_background_out(self):
        # Embed_bgm False only with separation on and slow video off; absent otherwise (today's behaviour).
        cfg = copy.deepcopy(self.cfg)
        for sep, slow, want in ((True, False, {"embed_bgm": False}), (True, True, {}), (False, False, {}), (False, True, {})):
            cfg["options"]["audio"]["separateVocals"], cfg["options"]["audio"]["slowVideo"] = sep, slow
            got = {k: v for k, v in r.extra_params(cfg).items() if k == "embed_bgm"}
            self.assertEqual(got, want, (sep, slow))

class Translation(TempDirCase):
    def test_engine_maps_to_translate_type(self):
        self.assertEqual(r.build_args(self.cfg).translate_type, 5)
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["translation"]["engine"] = "google"
        self.assertEqual(r.build_args(cfg).translate_type, 0)

    def test_bad_translation_and_volume_are_refused(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["translation"]["engine"] = "baidu"
        self.assertConfigError(cfg, "options.translation.engine")
        cfg = copy.deepcopy(self.cfg)
        del cfg["options"]["translation"]
        self.assertConfigError(cfg, "options.translation: missing")
        for bad in (0.05, 4.5, "2", True):
            cfg = copy.deepcopy(self.cfg)
            cfg["options"]["audio"]["backgroundVolume"] = bad
            self.assertConfigError(cfg, "options.audio.backgroundVolume")

    def test_split_at_cuts_is_optional(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["recognition"]["splitAtCuts"] = True
        r.validate_config(cfg)
        cfg["options"]["recognition"]["splitAtCuts"] = 1
        self.assertConfigError(cfg, "options.recognition.splitAtCuts")

    def test_fix_from_screen_is_optional(self):
        # Absent (older jobs) or true; false is refused like splitAtCuts
        r.validate_config(copy.deepcopy(self.cfg))
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["recognition"]["fixFromScreen"] = True
        r.validate_config(cfg)
        cfg["options"]["recognition"]["fixFromScreen"] = False
        self.assertConfigError(cfg, "options.recognition.fixFromScreen")

    def test_loudness_is_node_only_and_optional(self):
        # Options.audio.loudness (Node evens the loudness after the dub) may be present as true; anything else is
        # refused.
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["audio"]["loudness"] = True
        r.validate_config(cfg)
        cfg["options"]["audio"]["loudness"] = False
        self.assertConfigError(cfg, "options.audio.loudness")

    def test_music_is_node_only_and_optional(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["audio"]["music"] = {"file": "a.mp3", "volume": 0.2}
        r.validate_config(cfg)
        cfg["options"]["audio"]["music"] = "a.mp3"
        self.assertConfigError(cfg, "options.audio.music")

    def test_steady_voice_and_cut_pauses_are_optional(self):
        cfg = copy.deepcopy(self.cfg)
        self.assertFalse(r.steady(cfg))
        a = cfg["options"]["audio"]
        a.update(timing="overlap", cutPauses=True, ttsSpeedup=False, slowVideo=False)
        r.validate_config(cfg)
        self.assertTrue(r.steady(cfg))
        a["ttsSpeedup"] = True
        r.validate_config(cfg)
        a.update(ttsSpeedup=False, slowVideo=True)
        self.assertConfigError(cfg, "turn off slow video")
        a.update(slowVideo=False, timing="fast")
        self.assertConfigError(cfg, 'options.audio.timing: must be "overlap"')
        a.update(timing="overlap", cutPauses=False)
        self.assertConfigError(cfg, "options.audio.cutPauses")
        a.pop("cutPauses")
        a.update(timing="overlap", speedPauses=True)  # Same rules, Node does the work
        r.validate_config(cfg)
        a.update(speedPauses=False)
        self.assertConfigError(cfg, "options.audio.speedPauses")
        a.pop("speedPauses")
        a["hqSeparation"] = True
        r.validate_config(cfg)
        a["hqSeparation"] = False
        self.assertConfigError(cfg, "options.audio.hqSeparation")

    def test_auto_voice_speed(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["voice"]["rate"] = "auto"
        r.validate_config(cfg)
        self.assertEqual(r.build_args(cfg).voice_rate, "+0%")
        srt = self.dir / "km.srt"
        srt.write_text("".join(f"{i + 1}\n00:00:0{i * 2},000 --> 00:00:0{i * 2 + 1},800\n{'ក' * 20}\n\n" for i in range(5)),
                       encoding="utf-8")
        trk = types.SimpleNamespace(cfg=types.SimpleNamespace(target_sub=str(srt), voice_rate="+0%"))
        with contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(r.apply_auto_rate(trk, cfg), 10)
        self.assertEqual((trk.cfg.voice_rate, cfg["options"]["voice"]["rate"]), ("+10%", "+10%"))
        self.assertIn("auto voice speed: +10%", err.getvalue())
        sparse = self.dir / "work" / "km.srt"
        sparse.parent.mkdir()
        sparse.write_text("1\n00:00:00,000 --> 00:00:09,000\nក\n\n", encoding="utf-8")
        trk2 = types.SimpleNamespace(cfg=types.SimpleNamespace(target_sub=str(sparse), voice_rate="+0%"))
        cfg["options"]["voice"]["rate"] = "auto"
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(r.apply_auto_rate(trk2, cfg), 10)
        self.assertEqual(trk2.cfg.voice_rate, "+10%")
        cfg["options"]["voice"]["rate"] = "fast"
        self.assertConfigError(cfg, "options.voice.rate")

    def test_glossary_copied_only_when_changed(self):
        src, dst = self.dir / "g.txt", self.dir / "out.txt"
        self.assertFalse(r.sync_glossary(src, dst))
        src.write_text("弟=ប្អូនប្រុស\n", encoding="utf-8")
        self.assertTrue(r.sync_glossary(src, dst))
        self.assertEqual(dst.read_text(encoding="utf-8"), "弟=ប្អូនប្រុស\n")
        self.assertFalse(r.sync_glossary(src, dst))
        src.write_text("哥=បងប្រុស\n", encoding="utf-8")
        self.assertTrue(r.sync_glossary(src, dst))

    def test_glossary_is_emptied_for_another_target(self):
        # Our glossary is Chinese -> Khmer: an English job must not see it, nor the copy a Khmer run left behind.
        src, dst = self.dir / "g.txt", self.dir / "out.txt"
        src.write_text("弟弟=ប្អូនប្រុស\n", encoding="utf-8")
        self.assertFalse(r.sync_glossary(src, dst, "en"))
        self.assertFalse(dst.exists())
        self.assertTrue(r.sync_glossary(src, dst, "km"))
        self.assertTrue(r.sync_glossary(src, dst, "en"))
        self.assertEqual(dst.read_text(encoding="utf-8"), "")
        self.assertFalse(r.sync_glossary(src, dst, "en"))
        self.assertTrue(r.sync_glossary(src, dst, "km"))
        self.assertEqual(dst.read_text(encoding="utf-8"), "弟弟=ប្អូនប្រុស\n")

    def test_deepseek_error_message(self):
        StopTask = type("StopTask", (Exception,), {})
        msg = r.translation_error("deepseek", StopTask("Authentication Fails\nhttps://api.deepseek.com/v1/\n{...}"))
        self.assertEqual(msg, r.DEEPSEEK_HINT + " (Authentication Fails)")
        self.assertIsNone(r.translation_error("google", StopTask("x")))
        self.assertIsNone(r.translation_error("deepseek", ValueError("x")))

class Review(TempDirCase):
    """Unit 25: with stopAfter "trans" the run ends after Translate; nothing that makes the voice runs."""

    def test_stages_stop_after_trans(self):
        self.assertEqual(r.stages_to_run(False, "trans"), ["prepare", "recogn", "diariz", "trans"])
        self.assertEqual(r.stages_to_run(True, "trans"), ["prepare", "recogn", "diariz", "trans"])
        self.assertEqual(r.stages_to_run(False), [s for s in r.STAGES if s != "voices"])
        self.assertEqual(r.stages_to_run(True), r.STAGES)

    def test_stop_after_and_review_are_validated(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["stopAfter"] = "trans"
        r.validate_config(cfg)
        cfg["stopAfter"] = None
        r.validate_config(cfg)
        cfg["stopAfter"] = "dubbing"
        self.assertConfigError(cfg, "stopAfter")
        cfg = copy.deepcopy(self.cfg)
        cfg["checkDir"] = str(self.dir / "out" / "ep01")
        r.validate_config(cfg)
        cfg["checkDir"] = "out/ep01"
        self.assertConfigError(cfg, "checkDir: must be an absolute path")
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["translation"]["review"] = "yes"
        self.assertConfigError(cfg, "options.translation.review")
        del cfg["options"]["translation"]["review"]
        self.assertConfigError(cfg, "options.translation.review: missing")

    def test_subtitles_only_is_validated(self):
        """Unit 96: voice.off is only true, needs the stop after Translate, and keeps the film's own sound."""
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["voice"]["off"] = True
        cfg["stopAfter"] = "trans"
        r.validate_config(cfg)
        cfg["stopAfter"] = None
        self.assertConfigError(cfg, "stopAfter: Subtitles only")
        cfg["stopAfter"] = "trans"
        cfg["options"]["audio"]["music"] = {"file": "a.mp3", "volume": 0.15}
        self.assertConfigError(cfg, "options.audio.music: Subtitles only")
        del cfg["options"]["audio"]["music"]
        cfg["options"]["voice"]["off"] = False
        self.assertConfigError(cfg, "options.voice.off: must be true")

class PunctuationHotwords(unittest.TestCase):
    def test_only_faster_whisper_on_english_without_own_hotwords(self):
        en = {"engine": "faster-whisper", "sourceLanguage": "en"}
        self.assertEqual(r.punctuation_hotwords(en, ""), r.PUNCT_SAMPLE["en"])
        self.assertEqual(r.punctuation_hotwords(en, "Sterling"), "Sterling")
        self.assertEqual(r.punctuation_hotwords({**en, "sourceLanguage": "auto"}, ""), "")
        self.assertEqual(r.punctuation_hotwords({"engine": "funasr", "sourceLanguage": "en"}, ""), "")

class Recognize(unittest.TestCase):
    """Unit 137: FunASR sees mps only during recognition on the Mac; Whisper never does; mps failure falls back."""

    def trk(self, settings, fail_on=()):
        seen = []

        def recogn():
            seen.append(settings.get("device_name"))
            if settings.get("device_name") in fail_on:
                raise RuntimeError("MPS backend out of memory")
        return types.SimpleNamespace(recogn=recogn), seen

    def test_funasr_on_mac_uses_mps_then_restores(self):
        st = {"device_name": "cpu"}
        trk, seen = self.trk(st)
        r.recognize(trk, st, "funasr", "darwin")
        self.assertEqual(seen, ["mps"])
        self.assertEqual(st["device_name"], "cpu")

    def test_whisper_and_pc_never_see_mps(self):
        for engine, platform in (("faster-whisper", "darwin"), ("funasr", "win32")):
            st = {"device_name": "auto"}
            trk, seen = self.trk(st)
            r.recognize(trk, st, engine, platform)
            self.assertEqual(seen, ["auto"])

    def test_mps_failure_retries_on_the_cpu_and_restores(self):
        st = {"device_name": "auto"}
        trk, seen = self.trk(st, fail_on=("mps",))
        with contextlib.redirect_stderr(io.StringIO()):
            r.recognize(trk, st, "funasr", "darwin")
        self.assertEqual(seen, ["mps", "auto"])
        self.assertEqual(st["device_name"], "auto")

    def test_second_failure_is_raised_and_restores(self):
        st = {"device_name": "auto"}
        trk, _ = self.trk(st, fail_on=("mps", "auto"))
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(RuntimeError):
            r.recognize(trk, st, "funasr", "darwin")
        self.assertEqual(st["device_name"], "auto")

class InjectKeys(unittest.TestCase):
    """Unit 32: the page's key reaches pyVideoTrans in memory and leaves the environment."""

    def test_key_set_in_memory_and_removed_from_env(self):
        params, env = {"deepseek_key": "from-gui"}, {"MT_DEEPSEEK_KEY": "sk-test-0000000000000000", "OTHER": "x"}
        self.assertTrue(r.inject_keys(params, env))
        self.assertEqual(params["deepseek_key"], "sk-test-0000000000000000")
        self.assertEqual(env, {"OTHER": "x"})

    def test_every_service_key_reaches_its_params_name(self):
        # Gemini serves recognition and translation with one key; OpenAI speech-to-text has its own name.
        params, env = {}, {"MT_GEMINI_KEY": "g" * 30, "MT_OPENAI_ASR_KEY": "o" * 30, "MT_ELEVENLABS_KEY": "e" * 30}
        self.assertTrue(r.inject_keys(params, env))
        self.assertEqual(params, {"gemini_key": "g" * 30, "openairecognapi_key": "o" * 30, "elevenlabstts_key": "e" * 30})
        self.assertEqual(env, {})

    def test_engine_tables_line_up(self):
        self.assertEqual(set(r.RECOGN_TYPE), set(r.MODEL_NAME))
        self.assertTrue(set(r.AI_TRANSLATORS) <= set(r.TRANSLATE_TYPE))
        StopTask = type("StopTask", (Exception,), {})
        self.assertIn("gemini translation failed", r.translation_error("gemini", StopTask("401")))
        self.assertIsNone(r.translation_error("microsoft", StopTask("x")))

    def test_no_key_keeps_the_gui_key(self):
        params, env = {"deepseek_key": "from-gui"}, {}
        self.assertFalse(r.inject_keys(params, env))
        self.assertEqual(params["deepseek_key"], "from-gui")

class LocalLlm(unittest.TestCase):
    """Unit 121: the local model (Ollama) set from our config, checked before anything slow."""

    def test_address_and_model_reach_params_with_a_dummy_key(self):
        params, env = {}, {"MT_LOCALLLM_API": "http://localhost:11434/v1", "MT_LOCALLLM_MODEL": "gemma3:12b", "OTHER": "x"}
        self.assertTrue(r.inject_local_llm(params, env))
        self.assertEqual(params, {"localllm_api": "http://localhost:11434/v1", "localllm_model": "gemma3:12b",
                                  "localllm_key": "ollama"})
        self.assertEqual(env, {"OTHER": "x"})

    def test_works_on_params_without_update(self):
        class Params:
            def __init__(self): self.d = {}
            def __setitem__(self, k, v): self.d[k] = v
            def get(self, k, default=None): return self.d.get(k, default)
        p = Params()
        self.assertTrue(r.inject_local_llm(p, {"MT_LOCALLLM_API": "http://h/v1", "MT_LOCALLLM_MODEL": "m"}))
        self.assertEqual(p.d, {"localllm_api": "http://h/v1", "localllm_model": "m", "localllm_key": "ollama"})

    def test_a_key_set_in_the_gui_is_kept(self):
        params = {"localllm_key": "from-gui"}
        r.inject_local_llm(params, {"MT_LOCALLLM_API": "http://h/v1", "MT_LOCALLLM_MODEL": "m"})
        self.assertEqual(params["localllm_key"], "from-gui")

    def test_unset_variables_leave_the_gui_values(self):
        params = {"localllm_api": "gui", "localllm_model": "gui-model"}
        self.assertFalse(r.inject_local_llm(params, {}))
        self.assertEqual(params, {"localllm_api": "gui", "localllm_model": "gui-model"})

    def test_llm_correction_uses_the_local_model(self):
        settings = {"llm_ai_type": 1}
        concert = [{"id": 4}, {"id": 5}, {"id": 99}, {"id": 9}]
        r.use_local_llm(settings, concert, local_id=9)
        self.assertEqual(settings["llm_ai_type"], 3)

    def test_preflight_ok(self):
        seen = []
        fetch = lambda url: seen.append(url) or {"data": [{"id": "qwen3:14b"}, {"id": "gemma3:12b"}]}
        r.check_local_llm("http://localhost:11434/v1/", "gemma3:12b", fetch)
        self.assertEqual(seen, ["http://localhost:11434/v1/models"])

    def test_preflight_untagged_model_matches_latest(self):
        r.check_local_llm("http://h/v1", "gemma3", lambda url: {"data": [{"id": "gemma3:latest"}]})

    def test_preflight_ollama_not_running(self):
        def down(url):
            raise OSError("Connection refused")
        with self.assertRaisesRegex(RuntimeError, "Ollama isn't running at http://h/v1"):
            r.check_local_llm("http://h/v1", "gemma3:12b", down)

    def test_preflight_model_not_pulled(self):
        with self.assertRaisesRegex(RuntimeError, "ollama pull gemma3:12b"):
            r.check_local_llm("http://h/v1", "gemma3:12b", lambda url: {"data": [{"id": "qwen3:14b"}]})

    def test_preflight_only_when_the_run_translates(self):
        cfg = {"options": {"translation": {"engine": "local-llm"}}}
        self.assertTrue(r.needs_local_llm(cfg))
        self.assertFalse(r.needs_local_llm({**cfg, "stopAfter": "recogn"}))
        self.assertTrue(r.needs_local_llm({**cfg, "stopAfter": "trans"}))
        self.assertFalse(r.needs_local_llm({"options": {"translation": {"engine": "google"}}}))

    def test_translation_error_names_ollama(self):
        StopTask = type("StopTask", (Exception,), {})
        msg = r.translation_error("local-llm", StopTask("Connection error"))
        self.assertIn("Ollama", msg)
        self.assertNotIn("balance", msg)

class SeparationLost(TempDirCase):
    def test_only_when_requested_and_the_track_is_missing(self):
        track = self.dir / "instrument.wav"
        track.write_bytes(b"RIFF....")
        self.assertFalse(r.separation_lost(True, str(track)))
        self.assertTrue(r.separation_lost(True, str(self.dir / "nope.wav")))
        self.assertTrue(r.separation_lost(True, None))  # PyVideoTrans never set the path
        self.assertFalse(r.separation_lost(False, None))

class ValidateConfig(TempDirCase):
    def test_good_config_passes(self):
        self.assertIs(r.validate_config(self.cfg), self.cfg)

    def test_missing_top_level_key(self):
        for key in ("video", "outDir", "target", "options"):
            cfg = copy.deepcopy(self.cfg)
            del cfg[key]
            self.assertConfigError(cfg, f"{key}: missing")

    def test_video_must_exist_and_be_absolute(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["video"] = str(self.dir / "gone.mp4")
        self.assertConfigError(cfg, "file not found")
        cfg["video"] = "ep01.mp4"
        self.assertConfigError(cfg, "absolute")

    def english(self):
        """The same config for an English episode: the target in the config AND in the options, an English voice."""
        cfg = copy.deepcopy(self.cfg)
        cfg["target"] = "en"
        cfg["options"]["target"] = {"language": "en"}
        cfg["options"]["voice"]["role"] = "en-US-AvaNeural"
        return cfg

    def test_target_is_km_or_en(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["target"] = "fr"
        self.assertConfigError(cfg, "target: must be one of km, en")

    def test_english_config_passes(self):
        cfg = self.english()
        self.assertIs(r.validate_config(cfg), cfg)

    def test_config_target_must_match_options_target(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["target"] = "en"
        self.assertConfigError(cfg, "target: must be the language in options.target")
        cfg = self.english()
        cfg["target"] = "km"
        self.assertConfigError(cfg, "target: must be the language in options.target")

    def test_bad_options_target(self):
        cfg = self.english()
        cfg["options"]["target"] = {"language": "fr"}
        self.assertConfigError(cfg, "options.target.language")
        cfg["options"]["target"] = {"lang": "en"}
        self.assertConfigError(cfg, "options.target.lang")

    def test_voice_must_belong_to_the_target(self):
        cfg = self.english()
        cfg["options"]["voice"]["role"] = "km-KH-SreymomNeural"
        self.assertConfigError(cfg, "options.voice.role")
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["voice"]["role"] = "en-US-AvaNeural"
        self.assertConfigError(cfg, "options.voice.role")
        cfg = self.english()
        cfg["options"]["voice"]["role"] = "en-US-AndrewNeural"
        r.validate_config(cfg)

    def test_english_to_english_is_refused(self):
        cfg = self.english()
        cfg["options"]["recognition"]["sourceLanguage"] = "en"
        self.assertConfigError(cfg, "nothing to translate")

    def test_the_target_reaches_pyvideotrans(self):
        self.assertEqual(r.build_args(self.cfg).target_language_code, "km")
        self.assertEqual(r.build_args(self.english()).target_language_code, "en")

    def test_bad_voice_values(self):
        for path, value, text in [
            (("voice", "mode"), "both", "options.voice.mode"),
            (("voice", "role"), "en-US-GuyNeural", "options.voice.role"),
            (("voice", "rate"), "10%", "options.voice.rate"),
            (("voice", "pitch"), "+0", "options.voice.pitch"),
            (("recognition", "engine"), "whisper", "options.recognition.engine"),
            (("recognition", "sourceLanguage"), "xx", "options.recognition.sourceLanguage"),
            (("recognition", "model"), "Fun-ASR-Nano-2512", "options.recognition.model"),
            (("recognition", "llmCorrection"), "yes", "options.recognition.llmCorrection"),
            (("audio", "slowVideo"), "no", "options.audio.slowVideo"),
            (("speakers", "count"), -1, "options.speakers.count"),
            (("speakers", "count"), True, "options.speakers.count"),
        ]:
            cfg = copy.deepcopy(self.cfg)
            cfg["options"][path[0]][path[1]] = value
            with self.subTest(path=path, value=value):
                self.assertConfigError(cfg, text)

    def test_unknown_and_missing_option_keys(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["voice"]["speed"] = "fast"
        self.assertConfigError(cfg, "options.voice.speed: unknown option")
        cfg = copy.deepcopy(self.cfg)
        del cfg["options"]["audio"]["ttsSpeedup"]
        self.assertConfigError(cfg, "options.audio.ttsSpeedup: missing")
        cfg = copy.deepcopy(self.cfg)
        del cfg["options"]["episodes"]
        self.assertConfigError(cfg, "options.episodes: missing")

    def test_diarize_must_match_voice_mode(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["speakers"]["diarize"] = True
        self.assertConfigError(cfg, "must be false")
        cfg["options"]["voice"]["mode"] = "auto"
        self.assertIs(r.validate_config(cfg), cfg)
        cfg["options"]["speakers"]["diarize"] = False
        self.assertConfigError(cfg, "must be true")

    def test_not_an_object(self):
        self.assertConfigError([], "JSON object")

class BuildArgs(TempDirCase):
    def test_default_options_map_to_the_cli_fields(self):
        a = r.build_args(self.cfg)
        self.assertEqual((a.recogn_type, a.model_name), (0, "large-v3-turbo"))
        self.assertEqual((a.source_language_code, a.target_language_code), ("zh-cn", "km"))
        self.assertEqual((a.voice_role, a.voice_rate, a.volume, a.pitch), ("km-KH-SreymomNeural", "+0%", "+0%", "+0Hz"))
        self.assertTrue(a.voice_autorate)
        self.assertTrue(a.is_separate)
        self.assertEqual((a.name, a.output_dir), (str(self.video), str(self.dir / "work")))

    def test_fixed_choices_never_change(self):
        a = r.build_args(self.cfg)
        self.assertEqual((a.tts_type, a.subtitle_type), (0, 0))
        self.assertIs(a.clear_cache, False)
        self.assertEqual(a.task, "vtv")

    def test_changing_options_changes_the_mapping(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["recognition"]["engine"] = "funasr"
        cfg["options"]["recognition"]["model"] = "Fun-ASR-Nano-2512"
        cfg["options"]["voice"]["role"] = "km-KH-PisethNeural"
        cfg["options"]["audio"]["separateVocals"] = False
        cfg["options"]["audio"]["ttsSpeedup"] = False
        a = r.build_args(cfg)
        self.assertEqual((a.recogn_type, a.model_name), (3, "Fun-ASR-Nano-2512"))
        self.assertEqual(a.voice_role, "km-KH-PisethNeural")
        self.assertFalse(a.is_separate)
        self.assertFalse(a.voice_autorate)

    def test_model_and_llm_correction(self):
        self.assertEqual(r.build_args(self.cfg).rephrase, 0)
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["recognition"]["model"] = "tiny"
        cfg["options"]["recognition"]["llmCorrection"] = True
        r.validate_config(cfg)
        a = r.build_args(cfg)
        self.assertEqual((a.model_name, a.rephrase), ("tiny", 1))

    def test_cloud_engine_takes_only_its_model(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["recognition"]["engine"] = "gemini-asr"
        cfg["options"]["recognition"]["model"] = "gemini-3.5-transcribe"
        r.validate_config(cfg)
        cfg["options"]["recognition"]["model"] = "tiny"
        self.assertConfigError(cfg, "options.recognition.model")

class Script(TempDirCase):
    """Runs the real script as a subprocess. Every failure here happens before pyVideoTrans is imported."""

    def run_script(self, cfg) -> tuple:
        path = self.dir / "config.json"
        path.write_text(cfg if isinstance(cfg, str) else json.dumps(cfg), encoding="utf-8")
        p = subprocess.run([sys.executable, str(SCRIPT), str(path)], capture_output=True, text=True, timeout=60)
        return p.returncode, p.stdout, p.stderr

    def assertOneFailureLine(self, code, stdout, text):
        lines = stdout.splitlines()
        self.assertEqual(len(lines), 1, stdout)
        result = json.loads(lines[0])
        self.assertIs(result["ok"], False)
        self.assertIn(text, result["error"])
        self.assertEqual(code, 1)

    def test_missing_video(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["video"] = str(self.dir / "gone.mp4")
        code, out, _ = self.run_script(cfg)
        self.assertOneFailureLine(code, out, "file not found")

    def test_invalid_option(self):
        cfg = copy.deepcopy(self.cfg)
        cfg["options"]["voice"]["role"] = "nope"
        code, out, _ = self.run_script(cfg)
        self.assertOneFailureLine(code, out, "options.voice.role")

    def test_not_json(self):
        code, out, _ = self.run_script("{ this is not json")
        self.assertOneFailureLine(code, out, "cannot read")

    def test_no_arguments(self):
        p = subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True, timeout=60)
        self.assertOneFailureLine(p.returncode, p.stdout, "usage")

class FitRate(unittest.TestCase):
    def test_short_clip_is_slowed_to_fill_its_window(self):
        self.assertEqual(r.fit_rate(1150, 2000, 0), -10)
        self.assertEqual(r.fit_rate(1600, 2000, 0), -10)

    def test_clip_that_nearly_fills_the_window_stays(self):
        self.assertIsNone(r.fit_rate(1750, 2000, 0))
        self.assertIsNone(r.fit_rate(2400, 2000, 0))

    def test_tiny_windows_and_tiny_gains_stay(self):
        self.assertIsNone(r.fit_rate(300, 800, 0))
        self.assertIsNone(r.fit_rate(1690, 2000, -8))

    def test_base_rate_is_part_of_the_calculation(self):
        self.assertEqual(r.fit_rate(1650, 2000, 10), -9)

class SpeakAtPitch(TempDirCase):
    """Edge refuses some text+pitch pairs on every try; the clip dubbing made must survive that."""

    def run_speak(self, communicate):
        import asyncio
        from unittest import mock
        clip = self.dir / "350.wav"
        clip.write_bytes(b"RIFF normal pitch clip")
        item = {"line": 350, "text": "វាមិនយល់ទេ", "filename": str(clip)}
        fake = types.ModuleType("edge_tts")
        fake.Communicate = communicate
        with mock.patch.dict(sys.modules, {"edge_tts": fake}), mock.patch.object(r, "EDGE_RETRY_DELAY_S", 0), \
                contextlib.redirect_stderr(io.StringIO()):
            asyncio.run(r._speak_at_pitch(asyncio.Semaphore(1), item, "km-KH-SreymomNeural", "-10Hz", "+15%",
                                          "+0%", self.dir / "cache", lambda src, dst: False))
        return clip

    def test_refused_pitch_keeps_the_normal_clip(self):
        class Refuses:
            def __init__(self, *a, **k): pass
            async def save(self, path): raise RuntimeError("No audio was received")
        clip = self.run_speak(Refuses)
        self.assertEqual(clip.read_bytes(), b"RIFF normal pitch clip")
        self.assertEqual(r.count_missing([{"text": "វាមិនយល់ទេ", "filename": str(clip)}]), 0)

    def speak_failing_at_pitch(self, error):
        """Edge fails every try at the line's pitch with `error` and works at +0Hz; returns the pitches tried."""
        import asyncio
        from unittest import mock
        tried = []

        class FailsAtPitch:
            def __init__(self, text, **k): self.pitch = k["pitch"]; tried.append(self.pitch)
            async def save(self, path):
                if self.pitch != "+0Hz":
                    raise error
                Path(path).write_bytes(b"mp3")

        (self.dir / "cache").mkdir()
        clip = self.dir / "72.wav"
        item = {"line": 72, "text": "វាមិនយល់ទេ", "filename": str(clip)}
        fake = types.ModuleType("edge_tts")
        fake.Communicate = FailsAtPitch
        convert = lambda src, dst: Path(dst).write_bytes(b"RIFF normal") > 0
        with mock.patch.dict(sys.modules, {"edge_tts": fake}), mock.patch.object(r, "EDGE_RETRY_DELAY_S", 0), \
                contextlib.redirect_stderr(io.StringIO()):
            asyncio.run(r._speak_at_pitch(asyncio.Semaphore(1), item, "km-KH-SreymomNeural", "+5Hz", "+20%",
                                          "+0%", self.dir / "cache", convert, "+0Hz"))
        self.assertEqual(clip.read_bytes(), b"RIFF normal")
        return tried

    def test_refused_pitch_is_made_at_the_normal_pitch_on_the_next_try(self):
        self.assertEqual(self.speak_failing_at_pitch(RuntimeError("No audio was received. Please verify")), ["+5Hz", "+0Hz"])

    def test_network_errors_get_two_tries_at_the_pitch_first(self):
        self.assertEqual(self.speak_failing_at_pitch(TimeoutError("connect")), ["+5Hz", "+5Hz", "+0Hz"])

class SyncReportLog(TempDirCase):
    """One run prints its sync audit twice, after recognition (source lines only) and again after align (adds the
    voice clips). Job 4 of the evidence bundle read "13 flags" then "30 flags" in a single log: the 17 extra were the
    overflow lines of the second audit, not a rerun. The two lines must say which audit they are."""

    def audit(self, mix=None):
        return {"lines": [(0.0, 3.0), (5.0, 8.0)], "text": [{"flags": ["longPause"], "detail": {"longPause": 2.0}}, {"flags": [], "detail": {}}],
                "missing": [], "mix": mix}

    def write(self, audit, stage):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            r.write_sync_report(self.dir, audit, stage)
        return err.getvalue()

    def test_each_audit_says_where_in_the_run_it_was_made(self):
        first = self.write(self.audit(), r.AUDIT_AFTER_RECOGNITION)
        self.assertIn("sync audit (after recognition", first)
        self.assertIn("1 sync flags in 2 lines", first)
        mix = [{"flags": [], "detail": {}}, {"flags": ["overflow"], "detail": {"overflow": 1.4}}]
        second = self.write(self.audit(mix), r.AUDIT_AFTER_ALIGN)
        self.assertIn("sync audit (after align", second)
        self.assertIn("2 sync flags in 2 lines, 2 over a second off", second)
        self.assertEqual(json.loads((self.dir / "sync-report.json").read_text(encoding="utf-8"))["counts"], {"longPause": 1, "overflow": 1})

    def test_no_audit_removes_a_stale_report_and_prints_nothing(self):
        (self.dir / "sync-report.json").write_text("{}", encoding="utf-8")
        self.assertEqual(self.write(None, r.AUDIT_AFTER_ALIGN), "")
        self.assertFalse((self.dir / "sync-report.json").exists())

class FillEmpty(unittest.TestCase):
    def setUp(self):
        self.src = [{"text": t} for t in ["一", "二", "三", "四"]]
        self.tgt = [{"text": t} for t in ["មួយ", "", "បី", ""]]

    def test_only_the_empty_lines_are_sent_and_filled(self):
        sent = []
        answer = lambda items: (sent.extend(it["text"] for it in items), [{"text": "ពីរ"}, {"text": "បួន"}])[1]
        self.assertEqual(r.fill_empty(self.src, self.tgt, [2, 4], answer), [])
        self.assertEqual(sent, ["二", "四"])
        self.assertEqual([it["text"] for it in self.tgt], ["មួយ", "ពីរ", "បី", "បួន"])

    def test_lines_still_empty_or_with_thai_letters_are_reported(self):
        answer = lambda items: [{"text": ""}, {"text": "สวัสดี"}]
        self.assertEqual(r.fill_empty(self.src, self.tgt, [2, 4], answer), [2, 4])
        self.assertEqual(self.tgt[3]["text"], "")

    def test_real_subtitle_items_are_sent(self):  # Dict(SrtItem) crashed: it iterates field names, has no keys
        sys.path.insert(0, str(r.PYVT_DIR))
        from videotrans.task.taskcfg import SrtItem

        src = [SrtItem(text=t, line=i + 1) for i, t in enumerate(["一", "二"])]
        tgt = [SrtItem(text=t, line=i + 1) for i, t in enumerate(["មួយ", ""])]
        self.assertEqual(r.fill_empty(src, tgt, [2], lambda items: [SrtItem(text="ពីរ")]), [])
        self.assertEqual(tgt[1].text, "ពីរ")

class LanguageMismatch(unittest.TestCase):
    def test_chinese_heard_with_english_picked_stops(self):
        self.assertEqual(r.language_mismatch("en", "zh", 0.95), "zh-cn")
        self.assertEqual(r.language_mismatch("zh-cn", "en", 0.9), "en")

    def test_same_language_unsure_or_auto_goes_on(self):
        self.assertIsNone(r.language_mismatch("zh-cn", "zh", 0.99))
        self.assertIsNone(r.language_mismatch("zh-tw", "zh", 0.99))
        self.assertIsNone(r.language_mismatch("yue", "zh", 0.99))
        self.assertIsNone(r.language_mismatch("ja", "ja", 0.99))
        self.assertIsNone(r.language_mismatch("en", "zh", 0.5))
        self.assertIsNone(r.language_mismatch("auto", "zh", 0.99))

class AfterRecognition(unittest.TestCase):
    STEPS = ["fill_from_hard_subs", "fix_from_screen", "drop_hallucinations", "fix_sync", "snap_to_scenes", "audit_text_stage",
             "write_sync_report"]

    def run_steps(self, reused, synced=True):
        calls, saved = [], {n: getattr(r, n) for n in self.STEPS}
        for n in self.STEPS:
            setattr(r, n, lambda *a, _n=n: calls.append(_n) or "audit")
        r.fix_sync = lambda *a: calls.append("fix_sync") or synced
        with tempfile.TemporaryDirectory() as d:
            trk = types.SimpleNamespace(cfg=types.SimpleNamespace(source_sub=str(Path(d) / "zh.srt")))
            try:
                self.assertEqual(r.after_recognition(trk, {"outDir": "x"}, reused), "audit")
            finally:
                for n, f in saved.items():
                    setattr(r, n, f)
            self.marked = r._fixed_marker(trk).is_file()
        return calls

    def test_fresh_recognition_runs_every_fix(self):
        self.assertEqual(self.run_steps(False), ["fill_from_hard_subs", "fix_from_screen", "drop_hallucinations", "fix_sync",
                                                 "drop_hallucinations", "snap_to_scenes", "audit_text_stage",
                                                 "write_sync_report"])
        self.assertTrue(self.marked)

    def test_failed_sync_fix_leaves_no_marker(self):  # The next run must try the fixes again
        self.run_steps(False, synced=False)
        self.assertFalse(self.marked)

    def test_reused_srt_adds_no_lines(self):
        self.assertEqual(self.run_steps(True), ["drop_hallucinations", "snap_to_scenes", "audit_text_stage",
                                                "write_sync_report"])
        self.assertFalse(self.marked)

class SeparateVocals(TempDirCase):
    """Unit 143: chunked separation in our own child. subprocess.run and ffprobe are faked; nothing really runs."""

    def setUp(self):
        super().setUp()
        self.target = self.dir / "work" / "ep01"
        self.target.mkdir(parents=True)
        self.cache = self.dir / "tmp" / "abc"
        self.trk = types.SimpleNamespace(cfg=types.SimpleNamespace(
            target_dir=str(self.target), cache_folder=str(self.cache), name=str(self.dir / "ep01.mp4")))
        self.calls = []

    def sep_cfg(self, on=True):
        return {"options": {"audio": {"separateVocals": on}}}

    def fake_run(self, child="ok"):
        def run(cmd, **kw):
            self.calls.append(cmd)
            if cmd[0] == "ffmpeg":
                Path(cmd[-1]).write_bytes(b"wav")
                return subprocess.CompletedProcess(cmd, 0, "", "")
            if child == "stuck":
                raise subprocess.TimeoutExpired(cmd, kw["timeout"])
            if child == "crash":
                return subprocess.CompletedProcess(cmd, 1, "", "onnx said no")
            Path(cmd[3]).write_bytes(b"v")
            Path(cmd[4]).write_bytes(b"i")
            return subprocess.CompletedProcess(cmd, 0, "", "")
        return run

    def separate(self, length=1500, child="ok", on=True):
        err = io.StringIO()
        with mock_attr(r.subprocess, "run", self.fake_run(child)), mock_attr(r.scene_sync, "duration", lambda f: length), \
                contextlib.redirect_stderr(err):
            r.separate_vocals(self.trk, self.sep_cfg(on), "spleeter")
        return err.getvalue()

    def children(self):
        return [c for c in self.calls if c[0] != "ffmpeg"]

    def test_chunk_bounds(self):
        self.assertEqual(r.sep_chunks(1500), [(0, 600), (600, 1200), (1200, 1500)])
        self.assertEqual(r.sep_chunks(600), [(0, 600)])
        self.assertEqual(len(r.sep_chunks(6963.9)), 12)

    def test_three_chunks_joined_into_the_part_folder(self):
        err = self.separate(1500)
        self.assertEqual(len(self.children()), 3)
        self.assertIn("Separating vocals 3/3", err)
        self.assertTrue((self.target / "vocal.wav").is_file())
        self.assertTrue((self.target / "instrument.wav").is_file())
        self.assertEqual(self.children()[0][-1], "spleeter")
        self.assertFalse((self.cache / "sep").exists())

    def test_separation_off_runs_nothing(self):
        self.separate(on=False)
        self.assertEqual(self.calls, [])

    def test_resume_with_both_tracks_runs_nothing(self):
        (self.target / "vocal.wav").write_bytes(b"v")
        (self.target / "instrument.wav").write_bytes(b"i")
        self.separate()
        self.assertEqual(self.calls, [])

    def test_a_crashed_chunk_fails_with_the_minutes_and_leaves_no_tracks(self):
        with self.assertRaises(RuntimeError) as e:
            self.separate(child="crash")
        self.assertIn("crashed on minutes 0-10 (exit 1): onnx said no", str(e.exception))
        self.assertFalse((self.target / "vocal.wav").exists())
        self.assertFalse((self.cache / "sep").exists())

    def test_a_stuck_chunk_fails_and_leaves_no_tracks(self):
        (self.target / "vocal.wav").write_bytes(b"half a pair from an older run")
        with self.assertRaises(RuntimeError) as e:
            self.separate(child="stuck")
        self.assertIn("stuck on minutes 0-10 (no result after 15 min)", str(e.exception))
        self.assertFalse((self.target / "vocal.wav").exists())
        self.assertFalse((self.cache / "sep").exists())

class SeparateChild(TempDirCase):
    def test_exit_1_with_the_message_when_vocal_bgm_fails(self):
        import separate
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = separate.main(["in.wav", str(self.dir / "v.wav"), str(self.dir / "i.wav"), "spleeter"],
                                 vocal_bgm=lambda **kw: (False, "bad model"))
        self.assertEqual(code, 1)
        self.assertIn("bad model", err.getvalue())

    def test_exit_0_only_when_both_tracks_are_written(self):
        import separate

        def ok(**kw):
            Path(kw["vocal_file"]).write_bytes(b"v")
            Path(kw["instr_file"]).write_bytes(b"i")
            return True, None
        self.assertEqual(separate.main(["in.wav", str(self.dir / "v.wav"), str(self.dir / "i.wav"), "spleeter"],
                                       vocal_bgm=ok), 0)

if __name__ == "__main__":
    unittest.main()

class SpeedCeiling(unittest.TestCase):
    """Unit 123: with steady voice, rate x speed-up never passes MAX_TOTAL_SPEED (1.5x normal speech)."""

    def test_steady_voice_shares_the_ceiling_with_the_rate(self):
        self.assertAlmostEqual(r.speedup_cap("+0%", True), 1.5)
        self.assertAlmostEqual(r.speedup_cap("+20%", True), 1.25)
        self.assertAlmostEqual(r.speedup_cap("+10%", True), 1.5 / 1.1)

    def test_never_below_no_speed_up(self):
        self.assertEqual(r.speedup_cap("+60%", True), 1.0)

    def test_a_slower_voice_still_stops_at_the_old_cap(self):
        self.assertEqual(r.speedup_cap("-50%", True), r.MAX_DUB_SPEEDUP)

    def test_without_steady_voice_nothing_changes(self):
        self.assertEqual(r.speedup_cap("+20%", False), r.MAX_DUB_SPEEDUP)
        self.assertEqual(r.MAX_DUB_SPEEDUP, 2.0)

class AutoFixWhen(unittest.TestCase):
    """Unit 122: the local model makes the rushed-line rewrite free, so it runs with the translation check on too."""

    def test_runs_when(self):
        self.assertTrue(r.auto_fix_wanted("google", review=False))
        self.assertFalse(r.auto_fix_wanted("google", review=True))
        self.assertTrue(r.auto_fix_wanted("local-llm", review=True))
        self.assertTrue(r.auto_fix_wanted("local-llm", review=False))

    def test_never_on_a_kept_translation(self):
        self.assertFalse(r.auto_fix_wanted("local-llm", review=True, reused=True))
        self.assertFalse(r.auto_fix_wanted("google", review=False, reused=True))

class TidyPunctuation(unittest.TestCase):
    def test_swaps_chinese_marks(self):
        self.assertEqual(r.tidy_punctuation("តើអ្នកធ្វើអ្វី？ 、"), "តើអ្នកធ្វើអ្វី?")
        self.assertEqual(r.tidy_punctuation("ចេញទៅ！ឈប់，ឥឡូវ。"), "ចេញទៅ!ឈប់ ឥឡូវ")
        self.assertEqual(r.tidy_punctuation("សួស្តី"), "សួស្តី")

    def test_leaves_chinese_letters_for_the_guard(self):
        self.assertTrue(r.THAI.search(r.tidy_punctuation("នាង甚至បាន")))

class MyVoice(TempDirCase):
    """Unit 135: the owner's own voice, cloned by pyVideoTrans's OmniVoice (my_voice.py)."""

    def setUp(self):
        super().setUp()
        self.voice = self.dir / "voice"
        self.voice.mkdir()
        self.cfg["options"]["voice"]["role"] = "my-voice"

    def add_clip(self, seconds=6.0, text="សួស្តី ខ្ញុំជាអ្នកនិយាយរឿង។"):
        import wave
        with wave.open(str(self.voice / "km.wav"), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(24000)
            w.writeframes(b"\x00\x00" * int(24000 * seconds))
        (self.voice / "km.txt").write_text(text + "\n", encoding="utf-8")

    def check(self, cfg=None):
        return r.validate_config(cfg or self.cfg, voice_dir=self.voice)

    def test_khmer_takes_my_voice_with_a_clip(self):
        self.add_clip()
        self.assertIs(self.check(), self.cfg)

    def test_no_clip_says_where_to_put_it(self):
        with self.assertRaises(r.ConfigError) as cm:
            self.check()
        self.assertIn("options.voice.role: no voice clip yet", str(cm.exception))
        self.assertIn("km.wav", str(cm.exception))
        self.assertIn("sample", str(cm.exception))

    def test_empty_words_or_bad_length_are_refused(self):
        self.add_clip(text="   ")
        with self.assertRaisesRegex(r.ConfigError, "is empty"):
            self.check()
        self.add_clip(seconds=1.0)
        with self.assertRaisesRegex(r.ConfigError, "1.0 s long"):
            self.check()
        self.add_clip(seconds=20.0)
        with self.assertRaisesRegex(r.ConfigError, "20.0 s long"):
            self.check()

    def test_not_a_wav_is_refused_with_the_convert_command(self):
        (self.voice / "km.wav").write_bytes(b"ID3 an mp3, really")
        (self.voice / "km.txt").write_text("words", encoding="utf-8")
        with self.assertRaisesRegex(r.ConfigError, "ffmpeg -i"):
            self.check()

    def test_one_voice_only(self):
        self.add_clip()
        self.cfg["options"]["voice"]["mode"] = "auto"
        self.cfg["options"]["speakers"]["diarize"] = True
        with self.assertRaisesRegex(r.ConfigError, 'must be "single"'):
            self.check()

    def test_english_has_no_cloned_voice(self):
        self.add_clip()
        cfg = copy.deepcopy(self.cfg)
        cfg["target"] = "en"
        cfg["options"]["target"] = {"language": "en"}
        with self.assertRaisesRegex(r.ConfigError, "options.voice.role"):
            self.check(cfg)

    def test_subtitles_only_needs_no_clip(self):
        self.cfg["options"]["voice"]["off"] = True
        self.cfg["stopAfter"] = "trans"
        self.check()
        self.assertFalse(r.uses_my_voice(self.cfg))

    def test_build_args_speaks_with_omnivoice_under_the_hashed_role(self):
        self.add_clip()
        clone = r.my_voice.reference("km", self.voice)
        self.assertTrue(clone["role"].startswith("my-voice-km-"))
        a = r.build_args(self.cfg, clone)
        self.assertEqual(a.tts_type, 3)
        self.assertEqual(a.voice_role, clone["role"])
        self.assertTrue(r.uses_my_voice(self.cfg))
        edge = good_config(str(self.video), str(self.dir / "work"))
        self.assertEqual(r.build_args(edge).tts_type, 0)
        self.assertEqual(r.build_args(edge).voice_role, "km-KH-SreymomNeural")

    def test_a_new_recording_gets_a_new_role(self):
        self.add_clip(text="first words")
        first = r.my_voice.reference("km", self.voice)["role"]
        self.add_clip(text="other words")
        self.assertNotEqual(first, r.my_voice.reference("km", self.voice)["role"])

    def test_engine_gets_clone_lines_and_the_task_keeps_its_queue(self):
        self.add_clip()
        ref = r.my_voice.reference("km", self.voice)
        seen = {}
        stage = types.SimpleNamespace(run_tts=lambda **kw: seen.update(kw))
        r.my_voice.install(stage, ref)
        r.my_voice.install(stage, ref)
        queue = [{"role": ref["role"], "text": "សួស្តី", "filename": "/c/0.wav", "ref_text": "你好"},
                 {"role": "km-KH-PisethNeural", "text": "x", "filename": "/c/1.wav"}]
        stage.run_tts(queue_tts=queue, language="km", tts_type=3)
        sent = seen["queue_tts"]
        self.assertEqual(sent[0]["role"], "clone")
        self.assertEqual(sent[0]["ref_wav"], ref["wav"])
        self.assertEqual(sent[0]["ref_text"], ref["text"])
        self.assertEqual(sent[0]["filename"], "/c/0.wav")
        self.assertEqual(sent[1], queue[1])
        self.assertEqual(queue[0]["role"], ref["role"])
        self.assertEqual(seen["language"], "km")

    def test_missing_message_names_omnivoice(self):
        msg = r.missing_message([{"line": 2, "text": "សួស្តី"}], "/x/km.srt", "km", "OmniVoice")
        self.assertEqual(msg, "OmniVoice: 1 lines missing (see the log above), rerun to retry")

class StageHooks(TempDirCase):
    """Architecture refactor #5: run_stages driven by a fake pyVideoTrans task, to show each hook runs at its stage."""

    THAI_SRT = "1\n00:00:00,000 --> 00:00:01,000\nសួស្តី\n\n2\n00:00:01,000 --> 00:00:02,000\nสวัสดี\n\n"
    KM_SRT = "1\n00:00:00,000 --> 00:00:01,000\nសួស្តី\n\n2\n00:00:01,000 --> 00:00:02,500\nអរគុណ\n\n"

    def setUp(self):
        super().setUp()
        (self.dir / "work").mkdir()
        self.cfg["options"]["recognition"]["sourceLanguage"] = "en"
        self.calls = []
        self.target_sub = self.dir / "work" / "km.srt"

    @staticmethod
    def translator_stub():
        """pyVideoTrans stand-ins: help_srt reads a subtitle file into its lines (so the real Thai check and speaker
        marks run on it); the translator module is only handed to add_km_style, which is faked."""
        from unittest import mock

        def get_subtitle_from_srt(path, is_file=True):
            blocks = [b.splitlines() for b in Path(path).read_text(encoding="utf-8").strip().split("\n\n")]
            return [{"line": int(b[0]), "text": "\n".join(b[2:])} for b in blocks]

        mods = {n: types.ModuleType(n) for n in ("videotrans", "videotrans.util", "videotrans.util.help_srt", "videotrans.translator", "videotrans.translator._base")}
        mods["videotrans.util.help_srt"].get_subtitle_from_srt = get_subtitle_from_srt
        mods["videotrans.util"].help_srt = mods["videotrans.util.help_srt"]
        mods["videotrans.translator"]._base = mods["videotrans.translator._base"]
        return mock.patch.dict(sys.modules, mods)

    def fake_task(self, trans_writes):
        calls, target_sub = self.calls, self.target_sub

        class Task:
            cfg = types.SimpleNamespace(target_sub=str(target_sub), source_sub=str(self.dir / "work" / "en.srt"),
                                        target_wav=str(self.dir / "none.wav"), instrument="", voice_rate="+0%")
            queue_tts = []

            def trans(self):
                calls.append("trans")
                target_sub.write_text(trans_writes, encoding="utf-8")

            def __getattr__(self, name):
                return lambda: calls.append(name)

        return Task()

    def run_stages(self, task, stages=None):
        run = r.Run(self.cfg, types.SimpleNamespace(settings={"uvr_models": "spleeter"}))
        run.trk, run.app_cfg = task, types.SimpleNamespace()
        reports, calls = [], self.calls
        patches = {
            "separate_vocals": lambda *a: calls.append("separate_vocals"),
            "recognize": lambda *a: calls.append("recogn"),
            "after_recognition": lambda *a: None,
            "sync_glossary": lambda **k: False,
            "style_file_for": lambda lang: None,
            "add_km_style": lambda *a: False,
            "auto_fix_wanted": lambda *a: False,
            "tidy_km_punctuation": lambda trk: [],
            "check_translated": lambda *a: calls.append("check_translated"),
            "separation_lost": lambda *a: False,
            "fit_clips": lambda *a: calls.append("fit_clips") or 0,
            "count_missing": lambda q: 0,
            "apply_auto_rate": lambda trk, cfg: calls.append("auto_rate"),
        }
        if stages is not None:
            patches["stages_to_run"] = lambda auto, stop_after=None: stages
        with contextlib.ExitStack() as stack, contextlib.redirect_stderr(io.StringIO()):
            stack.enter_context(self.translator_stub())
            for name, fake in patches.items():
                stack.enter_context(mock_attr(r, name, fake))
            r.run_stages(run, lambda stage, status: reports.append((stage, status)), {})
        return run, reports

    def test_a_clean_part_runs_every_stage_with_its_hooks_in_order(self):
        run, reports = self.run_stages(self.fake_task(self.KM_SRT))
        self.assertEqual([s for s, st in reports if st == "done"], [s for s in r.STAGES if s != "voices"])
        self.assertEqual(self.calls, ["separate_vocals", "prepare", "recogn", "diariz", "trans", "check_translated", "dubbing",
                                      "fit_clips", "align", "recogn2pass", "assembling", "task_done"])
        self.assertIsNone(run.stop_after)

    def test_thai_letters_stop_the_run_after_translate(self):
        run, reports = self.run_stages(self.fake_task(self.THAI_SRT))
        self.assertEqual(reports[-1], ("trans", "done"))
        self.assertEqual((run.stop_after, run.thai), ("trans", [2]))
        self.assertNotIn("dubbing", self.calls)
        self.assertNotIn("check_translated", self.calls)

    def test_thai_letters_never_reach_the_voice(self):
        self.target_sub.write_text(self.THAI_SRT, encoding="utf-8")
        with self.assertRaises(RuntimeError) as cm:
            self.run_stages(self.fake_task(self.THAI_SRT), stages=["dubbing"])
        self.assertIn("Khmer lines [2] have Thai or Chinese letters", str(cm.exception))
        self.assertNotIn("dubbing", self.calls)

    def test_owner_speaker_marks_are_set_before_dubbing(self):
        self.target_sub.write_text(self.KM_SRT, encoding="utf-8")
        (self.dir / "work" / "genders.json").write_text(json.dumps({"2": "female"}), encoding="utf-8")
        task = self.fake_task(self.KM_SRT)
        seen = {}
        app_cfg = types.SimpleNamespace()
        type(task).dubbing = lambda _self: seen.update(roles=dict(app_cfg.line_roles))
        run = r.Run(self.cfg, types.SimpleNamespace(settings={}))
        run.trk, run.app_cfg = task, app_cfg
        with mock_attr(r, "stages_to_run", lambda auto, stop_after=None: ["dubbing"]), mock_attr(r, "fit_clips", lambda *a: 0), \
                self.translator_stub(), contextlib.redirect_stderr(io.StringIO()):
            r.run_stages(run, lambda *a: None, {})
        self.assertEqual(seen["roles"], r.owner_line_roles({"2": "female"}, [1, 2], "km"))
        self.assertTrue(seen["roles"])

    def test_auto_voice_speed_is_picked_before_dubbing(self):
        self.target_sub.write_text(self.KM_SRT, encoding="utf-8")
        self.cfg["options"]["voice"]["rate"] = "auto"
        self.run_stages(self.fake_task(self.KM_SRT), stages=["dubbing"])
        self.assertEqual(self.calls, ["auto_rate", "dubbing", "fit_clips"])

    def test_the_hook_table(self):
        names = {stage: {when: [h.__name__ for h in hooks] for when, hooks in v.items()} for stage, v in r.STAGE_HOOKS.items()}
        self.assertEqual(names["dubbing"]["before"], ["no_thai_voice", "owner_roles", "auto_rate_before_dub", "steady_cap"])
        self.assertEqual(names["trans"] if "trans" in names else {}, {})
        self.assertIs(r.STAGE_ACTIONS["trans"], r.translate_stage)
