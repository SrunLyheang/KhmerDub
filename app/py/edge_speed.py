"""Unit 139: faster Edge TTS dubbing. In memory only; no file in pyvideotrans/ changes (CUSTOMIZATIONS.md).

1. Convert while downloading. pyVideoTrans's Edge pass (tts/_edgetts.py) downloads every mp3 first, then converts them
   to wav one at a time (`ThreadPoolExecutor(max_workers=min(1, ...))`, l.241). Here each line is converted with the
   same `convert_to_wav` right after its mp3 is saved, while the other downloads run. The engine's own loop then finds
   the wav and skips the line (it converts only lines whose wav is missing). Step 0: 4.4 s saved per 100 lines.
2. Log every Edge error. The retry loop inside `_create_audio_with_retry` (l.65-119) catches each error itself and
   logs only the last one, so `Communicate.save` is wrapped to print the error's type (and HTTP status) before the
   engine sees it. Never the line's text, never a key.
3. Pitched lines once. Lines with their own pitch are made again by run_episode.regenerate_pitched after dubbing, so
   they are left out of the engine's queue. The pitch pass still runs after run_tts returns, so the engine never
   caches pitched audio under its base-pitch key (task/_stage_dubbing.py l.116-118).
"""
import asyncio
import contextlib
import os
import sys

def _say(msg):
    print(msg, file=sys.stderr)

def error_kind(e):
    """'NoAudioReceived', 'WSServerHandshakeError 403', 'timeout': what failed, without the text or the URL."""
    if isinstance(e, (asyncio.CancelledError, asyncio.TimeoutError)):
        return "timeout"
    status = getattr(e, "status", None)
    return f"{type(e).__name__} {status}" if status else type(e).__name__

def logging_communicate(base):
    """A Communicate whose save() prints the error type of each failed attempt, then raises it unchanged."""
    class Communicate(base):
        async def save(self, *args, **kwargs):
            try:
                return await super().save(*args, **kwargs)
            except BaseException as e:  # Noqa: BLE001 - re-raised, the engine's retry loop decides
                _say(f"edge error: {error_kind(e)}")
                raise
    Communicate._edge_speed_base = base
    return Communicate

def convert_after_save(original, vail_file, stopped):
    """Wraps EdgeTTS._create_audio_with_retry: when the line has an mp3 but no wav, convert it now in the default
    executor. A failed conversion leaves the mp3 and removes a half wav, so the engine's own loop tries again."""
    async def _create_audio_with_retry(self, item, *args, **kwargs):
        await original(self, item, *args, **kwargs)
        wav, mp3 = item["filename"], item["filename"] + ".mp3"
        if stopped(self) or vail_file(wav) or not vail_file(mp3):
            return
        try:
            ok = await asyncio.get_running_loop().run_in_executor(None, self.convert_to_wav, mp3, wav)
        except Exception as e:  # Noqa: BLE001 - the engine's serial loop is the fallback
            ok = False
            _say(f"edge wav conversion line {item.get('line')}: {e}; left for the engine")
        if ok is False:
            with contextlib.suppress(OSError):
                os.remove(wav)
    _create_audio_with_retry._edge_speed_original = original
    return _create_audio_with_retry

def without_pitched(queue_tts, line_pitches):
    """The queue minus the lines regenerate_pitched makes again (same test it uses: a pitch for the line, and text)."""
    return [it for it in queue_tts or []
            if not (str(it.get("line")) in line_pitches and str(it.get("text", "")).strip())]

def skip_pitched(original, get_pitches):
    """Wraps _stage_dubbing.run_tts. get_pitches() is read at call time: the voices stage sets it just before dubbing.
    An empty queue skips the engine (it raises "Dubbing failed" when nothing was made)."""
    def run_tts(*, queue_tts=None, **kw):
        queue = without_pitched(queue_tts, get_pitches() or {})
        if len(queue) < len(queue_tts or []):
            _say(f"edge: {len(queue_tts) - len(queue)} pitched lines left to the pitch pass")
        if not queue and queue_tts:
            return None
        return original(queue_tts=queue, **kw)
    run_tts._edge_speed_original = original
    return run_tts

def install(edgetts, stage_dubbing, get_pitches):
    """edgetts = videotrans.tts._edgetts, stage_dubbing = videotrans.task._stage_dubbing. Edge path only (not with the
    owner's cloned voice). Installing twice wraps once. A missing engine name prints a warning and changes nothing."""
    cls = getattr(edgetts, "EdgeTTS", None)
    needed = (getattr(cls, "_create_audio_with_retry", None), getattr(edgetts, "Communicate", None),
              getattr(edgetts, "vail_file", None), getattr(stage_dubbing, "run_tts", None))
    if not all(needed):
        _say("WARNING edge_speed not installed: pyVideoTrans's Edge TTS code changed (see CUSTOMIZATIONS.md)")
        return False
    ctl = getattr(edgetts, "_control_obj", None)

    def stopped(self):
        ev = getattr(ctl, "_stop_event", None)
        return self._exit() or bool(ev and ev.is_set())

    create = getattr(cls._create_audio_with_retry, "_edge_speed_original", cls._create_audio_with_retry)
    cls._create_audio_with_retry = convert_after_save(create, edgetts.vail_file, stopped)
    base = getattr(edgetts.Communicate, "_edge_speed_base", edgetts.Communicate)
    edgetts.Communicate = logging_communicate(base)
    run = getattr(stage_dubbing.run_tts, "_edge_speed_original", stage_dubbing.run_tts)
    stage_dubbing.run_tts = skip_pitched(run, get_pitches)
    return True
