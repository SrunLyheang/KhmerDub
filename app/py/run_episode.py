"""Run the pyVideoTrans pipeline (a dub in the target language, Khmer or English) on ONE video and report progress as JSON lines.

Launch from the pyVideoTrans environment:
    cd pyvideotrans && uv run --no-sync python ../app/py/run_episode.py <config.json>

stdout carries ONLY JSON lines, one object per line:
    {"stage": "recogn", "status": "start"}  /  {"stage": "recogn", "status": "done"}
    last line: {"ok": true, "output": "...", "target_srt": "...", "missing_clips": 0}
            or {"ok": false, "error": "..."}
            or {"ok": false, "error": "language: ...", "heard": "zh-cn"}  (checkLanguage: the audio is not the language picked)
Exit code 0 only when "ok" is true. Everything else (pyVideoTrans prints, tracebacks) goes to stderr.

This file imports pyVideoTrans and repeats the stage calls of `vtv_fun` (pyvideotrans/cli.py). It edits nothing
in pyvideotrans/. The pyVideoTrans names it depends on are listed in CUSTOMIZATIONS.md.
"""
import asyncio
import contextlib
import copy
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
from argparse import Namespace
from pathlib import Path

import auto_fix
import auto_rate
import catch_up
import edge_speed
import my_voice
import overlap
import voice_polish
import hardsubs
import scene_sync
import speaker_gender
import speech_vad
import sync_audit

PYVT_DIR = (Path(__file__).resolve().parent / ".." / ".." / "pyvideotrans").resolve()
GLOSSARY_SRC = (Path(__file__).resolve().parent / ".." / "glossary.txt").resolve()
GLOSSARY_DST = PYVT_DIR / "videotrans" / "glossary.txt"

# --- Options -> pyVideoTrans, in one place -------------------------------------------------------------- ids from
# videotrans/recognition/_constants.py. Windows-only and local-server engines are left out.
RECOGN_TYPE = {
    "funasr": 3, "faster-whisper": 0, "openai-whisper": 1, "qwen-asr": 2, "firered": 5,
    "gemini-asr": 17, "openai-asr": 12, "bailian-asr": 13, "elevenlabs-asr": 22, "siliconflow-asr": 29,
}
MODEL_NAME = {
    "funasr": "Fun-ASR-Nano-2512", "faster-whisper": "large-v3-turbo", "openai-whisper": "large-v3-turbo",
    "qwen-asr": "1.7B", "firered": "", "gemini-asr": "gemini-3.5-transcribe", "openai-asr": "gpt-4o-transcribe",
    "bailian-asr": "qwen3-asr-flash", "elevenlabs-asr": "scribe_v2", "siliconflow-asr": "Qwen/Qwen3-ASR-1.7B",
}
_WHISPER = ("large-v3-turbo", "tiny", "base", "small", "medium", "large-v2", "large-v3")
ENGINE_MODELS = {
    "funasr": ("Fun-ASR-Nano-2512", "Fun-ASR-MLT-Nano-2512", "paraformer-zh", "SenseVoiceSmall"),
    "faster-whisper": _WHISPER, "openai-whisper": _WHISPER, "qwen-asr": ("1.7B", "0.6B"),
}
FIXED = {
    "task": "vtv",
    "tts_type": 0,
    "subtitle_type": 0,
    "clear_cache": False,  # Never: a rerun reuses finished stages and cached TTS clips
}
# Keys live in pyVideoTrans's params.json (its GUI) or arrive from our page (inject_keys); we never read the file. Ids
# from videotrans/translator/_constants.py. local-llm uses the address and model set in the pyVideoTrans GUI.
TRANSLATE_TYPE = {
    "deepseek": 5, "google": 0, "microsoft": 1, "m2m100": 2, "chatgpt": 4, "gemini": 6,
    "zhipuai": 7, "local-llm": 9, "openrouter": 10, "siliconflow": 11,
}
ENGINES = tuple(RECOGN_TYPE)
LANGUAGES = ("auto", "zh-cn", "zh-tw", "yue", "en", "ja", "ko", "fr", "de", "es", "pt", "pt-br", "it", "ru", "hu", "pl",
             "nl", "sv", "uk", "cs", "el", "nb", "ro", "bg", "fi", "vi", "th", "id", "ms", "fil", "km", "lo", "my", "hi",
             "ur", "bn", "ar", "tr", "fa", "kk", "uz", "he")
# Our env var -> the params key(s) pyVideoTrans reads (ID_NAME_DICT key_name in recognition/ and translator/).
KEY_PARAMS = {
    "MT_DEEPSEEK_KEY": ("deepseek_key",), "MT_CHATGPT_KEY": ("chatgpt_key",), "MT_GEMINI_KEY": ("gemini_key",),
    "MT_OPENROUTER_KEY": ("openrouter_key",), "MT_SILICONFLOW_KEY": ("siliconflow_key",),
    "MT_ZHIPUAI_KEY": ("zhipuai_key",), "MT_OPENAI_ASR_KEY": ("openairecognapi_key",),
    "MT_BAILIAN_KEY": ("bailian_key",), "MT_ELEVENLABS_KEY": ("elevenlabstts_key",),
}
# The target language (config "target", options.target.language) and its Edge voices, first = the default. Keep in
# step with app/src/render/options.ts VOICE_ROLES and speaker_gender.VOICES.
ROLES = {"km": ("km-KH-SreymomNeural", "km-KH-PisethNeural"), "en": ("en-US-AvaNeural", "en-US-AndrewNeural")}
TARGETS = tuple(ROLES)
LANGUAGE_NAME = {"km": "Khmer", "en": "English"}
VOICE_MODES = ("single", "auto")
STAGES = ["prepare", "recogn", "diariz", "trans", "voices", "dubbing", "check_clips", "align", "recogn2pass", "assembling", "task_done"]
STOP_AFTER = ("trans", "recogn")
EDGE_CONCURRENCY = 4
EDGE_ATTEMPTS = 3
EDGE_RETRY_DELAY_S = 5
EDGE_SAVE_TIMEOUT_S = 30
# A line whose pitch Edge refuses is made at the job's own pitch. "No audio was received" is Edge refusing the
# text+pitch pair (it failed every try of every round), so the next try is at once at the normal pitch; other errors
# (timeouts, network) get PITCH_TRIES tries at the line's pitch first.
PITCH_TRIES = 2
EDGE_REFUSED = "No audio was received"

class ConfigError(ValueError):
    pass

class MissingClipsError(RuntimeError):
    pass

WHISPER_CODES = {"zh-cn": ("zh",), "zh-tw": ("zh",), "yue": ("yue", "zh"), "pt-br": ("pt",), "fil": ("tl",), "nb": ("no", "nn")}
OUR_CODE = {"zh": "zh-cn", "tl": "fil", "no": "nb", "nn": "nb"}
LANGUAGE_LISTEN_S = 300
LANGUAGE_SURE = 0.7  # Ponytail: one threshold for every language; tune it if a real film stops by mistake

class LanguageMismatchError(RuntimeError):
    def __init__(self, heard, picked, sure):
        super().__init__(f"the audio sounds like {heard} ({round(sure * 100)} % sure), but the spoken language is set to "
                         f"{picked}. Go ahead anyway, or Render again with the right language")
        self.heard = heard

def language_mismatch(picked, heard, sure):
    """Our code for what Whisper heard when it is sure and that is not the language picked, else None."""
    if picked == "auto" or sure < LANGUAGE_SURE or heard in WHISPER_CODES.get(picked, (picked,)):
        return None
    return OUR_CODE.get(heard, heard)

def check_language(video, picked):
    """Raises LanguageMismatchError. Skipped (a note on stderr) when the tiny model is not downloaded: never downloads."""
    if picked == "auto":
        return
    from faster_whisper import WhisperModel, decode_audio
    try:
        model = WhisperModel("tiny", device="cpu", compute_type="int8", download_root=str(PYVT_DIR / "models"),
                             local_files_only=True)
    except Exception as e:  # Noqa: BLE001 - a missing model must not block the run
        print(f"language check skipped: {e}", file=sys.stderr)
        return
    heard, sure, _ = model.detect_language(decode_audio(video)[:16000 * LANGUAGE_LISTEN_S], vad_filter=True, language_detection_segments=3)
    print(f"language check: heard {heard} ({sure:.2f}), picked {picked}", file=sys.stderr)
    ours = language_mismatch(picked, heard, sure)
    if ours:
        raise LanguageMismatchError(ours, picked, sure)

# --- Config validation (same rules as app/src/render/options.ts) -----------------------------------------------
def _section(value, path, keys):
    if not isinstance(value, dict):
        raise ConfigError(f"{path}: must be an object")
    for k in value:
        if k not in keys:
            raise ConfigError(f"{path}.{k}: unknown option")
    for k in keys:
        if k not in value:
            raise ConfigError(f"{path}.{k}: missing")
    return value

def _one_of(value, path, allowed):
    if value not in allowed:
        raise ConfigError(f"{path}: must be one of {', '.join(allowed)}")

def _bool(value, path):
    if not isinstance(value, bool):
        raise ConfigError(f"{path}: must be true or false")

def _matching(value, path, pattern, example):
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise ConfigError(f"{path}: must look like {example}")

def validate_config(cfg, voice_dir=my_voice.VOICE_DIR):
    """Raises ConfigError naming the bad field. Returns cfg unchanged when it is fine.
    voice_dir: where the owner's own voice clip is looked for (unit 135, my_voice.py)."""
    if not isinstance(cfg, dict):
        raise ConfigError("config: must be a JSON object")
    for key in ("video", "outDir", "target", "options"):
        if key not in cfg:
            raise ConfigError(f"{key}: missing")
    video = cfg["video"]
    if not isinstance(video, str) or not os.path.isabs(video):
        raise ConfigError("video: must be an absolute path")
    if not Path(video).is_file():
        raise ConfigError(f"video: file not found: {video}")
    if not isinstance(cfg["outDir"], str) or not os.path.isabs(cfg["outDir"]):
        raise ConfigError("outDir: must be an absolute path")
    _one_of(cfg["target"], "target", TARGETS)
    target = cfg["target"]

    with_target = isinstance(cfg["options"], dict) and "target" in cfg["options"]
    o = _section(
        cfg["options"], "options",
        ["recognition", "translation", "voice", "audio", "speakers", "subtitles", "episodes"] + (["target"] if with_target else [])
    )
    if with_target:
        tgt = _section(o["target"], "options.target", ["language"])
        _one_of(tgt["language"], "options.target.language", TARGETS)
    if target != (o["target"]["language"] if with_target else "km"):
        raise ConfigError("target: must be the language in options.target (km when options.target is absent)")
    extra = [k for k in ("splitAtCuts", "fixFromScreen") if isinstance(o["recognition"], dict) and k in o["recognition"]]
    r = _section(o["recognition"], "options.recognition", ["engine", "sourceLanguage", "model", "llmCorrection"] + extra)
    for k in extra:
        if r[k] is not True:
            raise ConfigError(f"options.recognition.{k}: must be true, or left out")
    _one_of(r["engine"], "options.recognition.engine", ENGINES)
    _one_of(r["model"], "options.recognition.model", ENGINE_MODELS.get(r["engine"], (MODEL_NAME[r["engine"]],)))
    _bool(r["llmCorrection"], "options.recognition.llmCorrection")
    _one_of(r["sourceLanguage"], "options.recognition.sourceLanguage", LANGUAGES)
    if target == "en" and r["sourceLanguage"] == "en":
        raise ConfigError("target: the video is already in English, there is nothing to translate")
    t = _section(o["translation"], "options.translation", ["engine", "review"])
    _one_of(t["engine"], "options.translation.engine", tuple(TRANSLATE_TYPE))
    _bool(t["review"], "options.translation.review")
    if cfg.get("stopAfter") is not None:
        _one_of(cfg["stopAfter"], "stopAfter", STOP_AFTER)
    if cfg.get("checkDir") is not None and (not isinstance(cfg["checkDir"], str) or not os.path.isabs(cfg["checkDir"])):
        raise ConfigError("checkDir: must be an absolute path")
    off = isinstance(o["voice"], dict) and "off" in o["voice"]
    v = _section(o["voice"], "options.voice", ["mode", "role", "rate", "volume", "pitch"] + (["off"] if off else []))
    if off and v["off"] is not True:
        raise ConfigError("options.voice.off: must be true, or left out")
    if off and cfg.get("stopAfter") is None:
        raise ConfigError("stopAfter: Subtitles only (options.voice.off) makes no voice, so it must stop after Translate")
    _one_of(v["mode"], "options.voice.mode", VOICE_MODES)
    _one_of(v["role"], "options.voice.role", ROLES[target] + my_voice.roles(target))
    _matching(v["rate"], "options.voice.rate", r"auto|[+-]\d+%", '"+10%" or "auto"')
    _matching(v["volume"], "options.voice.volume", r"[+-]\d+%", '"+0%"')
    _matching(v["pitch"], "options.voice.pitch", r"[+-]\d+Hz", '"+0Hz"')
    loud = isinstance(o["audio"], dict) and "loudness" in o["audio"]
    music = isinstance(o["audio"], dict) and "music" in o["audio"]
    extra = [k for k in ("timing", "cutPauses", "speedPauses", "hqSeparation") if isinstance(o["audio"], dict) and k in o["audio"]]
    a = _section(o["audio"], "options.audio",
                 ["separateVocals", "ttsSpeedup", "slowVideo", "backgroundVolume"] + (["loudness"] if loud else []) + (["music"] if music else []) + extra)
    if "timing" in extra and a["timing"] != "overlap":
        raise ConfigError('options.audio.timing: must be "overlap", or left out')
    if "cutPauses" in extra and a["cutPauses"] is not True:
        raise ConfigError("options.audio.cutPauses: must be true, or left out")
    if "speedPauses" in extra and a["speedPauses"] is not True:
        raise ConfigError("options.audio.speedPauses: must be true, or left out")
    if "hqSeparation" in extra and a["hqSeparation"] is not True:
        raise ConfigError("options.audio.hqSeparation: must be true, or left out")
    if "timing" in extra and a["slowVideo"] is True:
        raise ConfigError("options.audio.timing: steady voice places each line on its own time, so turn off slow video")
    if music and not isinstance(a["music"], dict):
        raise ConfigError("options.audio.music: must be an object")  # Node checks the file and volume; the runner never mixes it
    if loud and a["loudness"] is not True:
        raise ConfigError("options.audio.loudness: must be true, or left out")
    if off and (music or loud):
        raise ConfigError(f"options.audio.{'music' if music else 'loudness'}: Subtitles only keeps the film's own sound")
    for k in ("separateVocals", "ttsSpeedup", "slowVideo"):
        _bool(a[k], f"options.audio.{k}")
    bg = a["backgroundVolume"]
    if isinstance(bg, bool) or not isinstance(bg, (int, float)) or not 0.1 <= bg <= 4:
        raise ConfigError("options.audio.backgroundVolume: must be between 0.1 and 4")
    s = _section(o["speakers"], "options.speakers", ["diarize", "count"])
    _bool(s["diarize"], "options.speakers.diarize")
    if not isinstance(s["count"], int) or isinstance(s["count"], bool) or s["count"] < 0:
        raise ConfigError("options.speakers.count: must be 0 (automatic) or a positive whole number")
    for name in ("subtitles", "episodes"):
        if not isinstance(o[name], dict):
            raise ConfigError(f"options.{name}: must be an object")
    if v["mode"] == "auto" and not s["diarize"]:
        raise ConfigError('options.speakers.diarize: must be true when voice.mode is "auto"')
    if v["mode"] == "single" and s["diarize"]:
        raise ConfigError('options.speakers.diarize: must be false when voice.mode is "single"')
    if v["role"] == my_voice.ROLE:
        if v["mode"] != "single":
            raise ConfigError('options.voice.mode: your own voice is one voice, so it must be "single"')
        if not off:
            try:
                my_voice.reference(target, voice_dir)
            except my_voice.VoiceSetupError as e:
                raise ConfigError(f"options.voice.role: {e}") from e
    return cfg

def uses_my_voice(cfg):
    """Unit 135: the dub is made in the owner's cloned voice (pyVideoTrans's OmniVoice), not an Edge voice."""
    v = cfg["options"]["voice"]
    return v["role"] == my_voice.ROLE and not v.get("off")

def build_args(cfg, clone=None):
    """The Namespace cli.py's parser would produce, so cli.build_common_params / build_vtv_params can be reused.
    clone (unit 135): my_voice.reference(...) when the dub is in the owner's voice: OmniVoice speaks every line, under
    a role name that carries the clip's hash (my_voice.py)."""
    o = cfg["options"]
    engine = o["recognition"]["engine"]
    return Namespace(
        name=cfg["video"],
        output_dir=cfg["outDir"],
        recogn_type=RECOGN_TYPE[engine],
        translate_type=TRANSLATE_TYPE[o["translation"]["engine"]],
        model_name=o["recognition"]["model"],
        detect_language="auto",
        source_language_code=o["recognition"]["sourceLanguage"],
        target_language_code=cfg["target"],
        cuda=True,  # Asked for, not forced; cli.py keeps it only when torch.cuda.is_available (the PC's GTX 1070, never the Mac)
        remove_noise=False,
        enable_diariz=o["speakers"]["diarize"],
        nums_diariz=o["speakers"]["count"],
        rephrase=1 if o["recognition"]["llmCorrection"] else 0,
        fix_punc=False,
        voice_role=clone["role"] if clone else o["voice"]["role"],
        voice_rate="+0%" if o["voice"]["rate"] == "auto" else o["voice"]["rate"],
        volume=o["voice"]["volume"],
        pitch=o["voice"]["pitch"],
        voice_autorate=o["audio"]["ttsSpeedup"],
        align_sub_audio=False,
        is_separate=o["audio"]["separateVocals"],
        recogn2pass=False,
        **{**FIXED, **({"tts_type": my_voice.TTS_TYPE} if clone else {})},
    )

def extra_params(cfg):
    """TaskCfgVTT fields that cli.build_vtv_params does not pass.
    backgroundVolume: how loud the separated music is mixed under the dub (pyVideoTrans's own default is 0.8).
    On the 60 s test clip the music track averages -34 dB against -17 dB for the source, so at 0.8 it cannot be
    heard; the default 2.5 is about +8 dB, and the limiter in pyVideoTrans's mix stops clipping.
    Unit 142 ("bed mode": separation on, slow video off): embed_bgm False keeps the background out of the dub, so
    km.m4a is the voice alone; Node lays the background back, dipped under the voices. With slow video the picture is
    slowed piece by piece and the background with it, so pyVideoTrans keeps its flat mix there."""
    a = cfg["options"]["audio"]
    return {
        "video_autorate": a["slowVideo"],
        "backaudio_volume": a["backgroundVolume"],
        **({"embed_bgm": False} if a["separateVocals"] and not a["slowVideo"] else {}),
    }

def sync_glossary(src=GLOSSARY_SRC, dst=GLOSSARY_DST, target="km"):
    """Copies our glossary to pyVideoTrans only when the content differs. Returns True when it copied.
    Unit 21: our glossary is Chinese -> Khmer, so for any other target pyVideoTrans gets an empty one (it would force
    Khmer words into the English text, and a file left over from a Khmer run is still read)."""
    if target != "km":
        if not dst.is_file() or not dst.read_text(encoding="utf-8").strip():
            return False
        dst.write_text("", encoding="utf-8")
        return True
    if not src.is_file():
        return False
    text = src.read_text(encoding="utf-8")
    if dst.is_file() and dst.read_text(encoding="utf-8") == text:
        return False
    dst.write_text(text, encoding="utf-8")
    return True

KM_STYLE = (Path(__file__).resolve().parent / ".." / "km-style.txt").resolve()
KM_STYLE_ZH = KM_STYLE.with_name("km-style-zh.txt")

def style_file_for(source_language):
    """km-style.txt is written for English sources (brother/sister, miss, cheat on...); km-style-zh.txt for Chinese.
    Same choice as styleFileFor() in src/core/config.ts. Auto counts as Chinese: that is what this app mostly gets."""
    return KM_STYLE_ZH if source_language in ("zh-cn", "zh-tw", "yue", "auto") else KM_STYLE

def add_km_style(base, style_file=KM_STYLE):
    """Adds our Khmer style rules to every AI translation prompt, in this process only: pyVideoTrans's own
    language_prompts/km.txt is an upstream file we may not edit. `base` is videotrans.translator._base.
    The style hash goes into the translation cache key, so editing km-style.txt retranslates instead of
    reusing old cached lines. See CUSTOMIZATIONS.md."""
    if not style_file.is_file():
        return False
    style = style_file.read_text(encoding="utf-8").strip()
    tag = hashlib.md5(style.encode("utf-8")).hexdigest()[:8]
    get_prompt, get_key = base.get_prompt, base.BaseTrans._get_key
    base.get_prompt = lambda *a, **kw: get_prompt(*a, **kw).replace("{lang_prompt}", "{lang_prompt}\n" + style, 1)
    base.BaseTrans._get_key = lambda self, it: f"{get_key(self, it)}-{tag}"
    return True

DEEPSEEK_HINT ="DeepSeek translation failed: check the key and balance in the pyVideoTrans GUI, or pick Google"
LOCAL_LLM_HINT = "Local model translation failed: check that the Ollama app is open and the model is downloaded, or pick Google"
AI_TRANSLATORS = ("deepseek", "chatgpt", "gemini", "zhipuai", "local-llm", "openrouter", "siliconflow")

def translation_error(engine, exc):
    """A plain message for an AI translator's key, balance or connection failure (pyVideoTrans raises StopTask for
    those, translator/_openaicompat.py); None for anything else. Only the first line of the original is kept."""
    if engine not in AI_TRANSLATORS or type(exc).__name__ != "StopTask":
        return None
    hint = DEEPSEEK_HINT if engine == "deepseek" else LOCAL_LLM_HINT if engine == "local-llm" else (
        f"{engine} translation failed: check its key (Change options → Translator) and balance, or pick Google")
    first = str(exc).strip().splitlines()[0] if str(exc).strip() else ""
    return f"{hint} ({first})" if first else hint

def _valid_file(path):
    if not path:
        return False
    p = Path(path)
    return p.is_file() and p.stat().st_size > 0

CHECK_TRACKS = (
    ("instrument", "check-bg.m4a", ["-c:a", "aac", "-b:a", "128k"]),
    ("vocal", "check-zh.m4a", ["-ac", "1", "-c:a", "aac", "-b:a", "64k"]),
)

def keep_check_tracks(trk, out_dir):
    """Encodes the separated tracks into out_dir as check-bg.m4a / check-zh.m4a. Never fails the part: a missing track
    (separation off) writes nothing, a failed encode is said on stderr. Written to <name>.part.m4a and renamed, so a
    stopped run never leaves half a file; an older file of the same name is removed when its track is gone now.
    No out_dir (a config from before unit 119): nothing is kept."""
    if not out_dir:
        return
    try:
        Path(out_dir).mkdir(parents=True, exist_ok=True)
    except OSError as e:
        print(f"check tracks skipped: {e}", file=sys.stderr)
        return
    for attr, name, args in CHECK_TRACKS:
        src = getattr(trk.cfg, attr, None)
        out = Path(out_dir) / name
        part = out.with_name(out.stem + ".part.m4a")
        try:
            if not _valid_file(src):
                out.unlink(missing_ok=True)
                continue
            p = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-vn", "-map", "0:a:0", *args, str(part)],
                               capture_output=True, text=True, errors="replace")  # Replace: a cp1252 console never raises
            if p.returncode == 0 and _valid_file(part):
                os.replace(part, out)
            else:
                print(f"check track {name} skipped (ffmpeg exit {p.returncode}): {p.stderr.strip()[-300:]}", file=sys.stderr)
        except Exception as e:  # Never fails the part: the check works without its sound lanes
            print(f"check track {name} skipped: {e}", file=sys.stderr)
        finally:
            with contextlib.suppress(OSError):
                part.unlink(missing_ok=True)

def _missing_items(queue_tts):
    return [item for item in queue_tts if re.search(r"\w", str(item.get("text", ""))) and not _valid_file(item.get("filename"))]

def count_missing(queue_tts):
    """Lines that have text but no usable clip. pyVideoTrans only fails when EVERY clip fails (Edge TTS can
    silently drop some when throttled), so we count them ourselves."""
    return len(_missing_items(queue_tts))

KHMER_CHAR = re.compile(r"[ក-៿]")

LATIN_CHAR = re.compile(r"[A-Za-z]")
TARGET_LETTERS = {"km": KHMER_CHAR, "en": LATIN_CHAR}

def missing_message(queue_tts, target_srt, target="km", engine="Edge TTS"):
    """Why clips are missing. A line with no letters of the target language was never translated and the voice
    refuses it on every retry, so say which lines and where to fix them. Otherwise it is most likely Edge TTS
    throttling; for another engine (unit 135: OmniVoice) the reason is in the log."""
    missing = _missing_items(queue_tts)
    name = LANGUAGE_NAME[target]
    why = "probably throttled" if engine == "Edge TTS" else "see the log above"
    untranslated = [it for it in missing if not TARGET_LETTERS[target].search(str(it["text"]))]
    if not untranslated:
        return f"{engine}: {len(missing)} lines missing ({why}), rerun to retry"
    lines = ", ".join(f'{it.get("line")} ("{str(it["text"]).strip()[:12]}…")' for it in untranslated)
    others = len(missing) - len(untranslated)
    extra = f" ({others} more missing, {why})" if others else ""
    return (f"{len(untranslated)} lines are not in {name}, so {engine} cannot read them: line {lines}{extra}. "
            f"Fix or empty them in {target_srt}, then rerun")

# --- Whisper hallucinations ------------------------------------------------------------------------------- On music
# or near-silence Whisper can loop and print one token over and over ("宅宅宅宅…"). Translation passes it through
# untouched and every rerun reuses the cached SRT, so the episode fails at check_clips forever. Longer phrases loop
# too ("Mr. Sterling, Mr. Sterling, …"), so a 5-30 character phrase 4+ times also counts. ponytail: per line only; a
# phrase said 2-3 times per line across many lines still slips through.
REPEAT_LOOP = re.compile(r"(.{1,4}?)\1{7,}|(.{5,30}?)\2{3,}")

def hallucinated_indexes(texts):
    return [i for i, t in enumerate(texts) if REPEAT_LOOP.search(re.sub(r"\s+", "", str(t)))]

def keep_except(items, drop):
    return [it for i, it in enumerate(items) if i not in drop]

def empty_lines(source_texts, target_texts):
    """1-based line numbers whose source has words but whose translation is empty."""
    return [i + 1 for i, (s, t) in enumerate(zip(source_texts, target_texts))
            if re.search(r"\w", str(s)) and not str(t).strip()]

# Thai, and Chinese/Japanese/Korean letters (not punctuation): Google sometimes returns a line untranslated, and Edge
# then failed on it only at check_clips, after the whole dub. Keep in step with app/src/translate/review.ts THAI.
THAI = re.compile(r"[\u0900-\u109F぀-ヿ㐀-鿿豈-﫿가-힯]")

def thai_lines(texts):
    """1-based line numbers whose Khmer text has Thai or Chinese letters. The owner's rule: never Thai in a translation (the AI
    translator sometimes slips a Thai word into a Khmer line; the scripts share words and look alike)."""
    return [i + 1 for i, t in enumerate(texts) if THAI.search(str(t))]

# Chinese punctuation the translator sometimes leaves in a Khmer line swap it, do not stop for it). THAI counts
# letters only, so without this a stray "、" was burned in.
CJK_PUNCT = str.maketrans({"？": "?", "！": "!", "：": ":", "，": " ", "、": " ", "；": " ", "。": ""})

def tidy_punctuation(text):
    return re.sub(r"\s+", " ", str(text).translate(CJK_PUNCT)).strip()

def tidy_km_punctuation(trk):
    """Rewrites <target>.srt with Chinese punctuation swapped (tidy_punctuation); returns the 1-based lines changed."""
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    tgt = get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)
    changed = []
    for n, it in enumerate(tgt, 1):
        new = tidy_punctuation(it["text"])
        if new != it["text"]:
            it["text"] = new
            changed.append(n)
    if changed:
        Path(trk.cfg.target_sub).write_text(get_srt_from_list(tgt), encoding="utf-8")
    return changed

def km_thai_lines(trk):
    from videotrans.util.help_srt import get_subtitle_from_srt

    return thai_lines([it["text"] for it in get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)])

def auto_fix_wanted(engine, review, reused=False):
    """Unit 122: DeepSeek's rewrite costs money, so it runs only with the translation check off (the owner fixes lines
    by hand otherwise). With the local model it is free, so it runs before the check too and the owner reviews the
    rewritten lines. `reused`: <target>.srt existed before Translate (the approved or resumed run), so pyVideoTrans kept
    it and the owner's lines are never rewritten."""
    return not reused and (engine == "local-llm" or not review)

def auto_fix_translation(trk, style_file, engine="deepseek"):
    """Translation check OFF: DeepSeek rewrites the Khmer lines that are empty, have Thai/Chinese letters, or are spoken at
    1.8x the part's usual pace (auto_fix.py). No key, or a failed call, leaves the file as it was; the checks after this
    (Thai stops for the owner, empty lines are translated again) still run."""
    from videotrans.configure import config
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    local = engine == "local-llm"  # The local model, free, no key
    key = None if local else config.params.get("deepseek_key")
    if not local and not key:
        print("auto fix skipped: no DeepSeek key", file=sys.stderr)
        return
    ask = auto_fix.local_ask(config.params.get("localllm_api", ""), config.params.get("localllm_model", "")) if local else None
    who = "the local model" if local else "DeepSeek"
    src = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
    tgt = get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)
    if len(src) != len(tgt):
        return
    cues = [(it["start_time"], it["end_time"], it["text"]) for it in src]
    bad = auto_fix.problems(cues, [it["text"] for it in tgt])
    if not bad:
        return
    print(f"auto fix: {who} rewrites {len(bad)} lines: {[i + 1 for i in sorted(bad)]}", file=sys.stderr)
    read = lambda f: Path(f).read_text(encoding="utf-8") if Path(f).is_file() else ""
    try:
        fixed = auto_fix.fix_lines(key, cues, [it["text"] for it in tgt], bad, read(GLOSSARY_SRC), read(style_file),
                                   **({"ask": ask} if ask else {}))
    except RuntimeError as e:  # A plain reason from ai_genders.post, never the key
        print(f"WARNING auto fix failed: {e}", file=sys.stderr)
        return
    for i, text in fixed.items():
        tgt[i]["text"] = text
    Path(trk.cfg.target_sub).write_text(get_srt_from_list(tgt), encoding="utf-8")
    print(f"auto fix: {len(fixed)} of {len(bad)} lines rewritten", file=sys.stderr)

def fill_empty(src, tgt, empty, translate):
    """Translate only the 1-based lines `empty` again (translate: source items -> target items, same order) and put
    each usable answer into tgt. Thai or Chinese letters are never usable. Returns the lines still empty."""
    redo = translate([copy.copy(src[n - 1]) for n in empty])  # Copy, not dict: SrtItem has no keys
    for n, it in zip(empty, redo):
        text = str(it.get("text", "")).strip()
        if text and not THAI.search(text):
            tgt[n - 1]["text"] = text
    return empty_lines([it["text"] for it in src], [it["text"] for it in tgt])

def check_translated(trk, target="km"):
    """A translator that returns an empty line would make that subtitle (and its voice) vanish. The AI translator
    drops lines when it merges near-duplicates (a 2 h film: 1750 of 1770 back), so those lines alone are translated
    once more. Lines still empty fail the run; the good ones are kept, so Resume retries only the empty ones."""
    from videotrans.translator import run as run_trans
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    src = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
    tgt = get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)
    empty = empty_lines([it["text"] for it in src], [it["text"] for it in tgt])
    if not empty:
        return
    print(f"{len(empty)} lines came back empty from the translator: translating lines {empty} again", file=sys.stderr)

    def translate(items):
        return trk.check_target_sub(items, run_trans(
            translate_type=trk.cfg.translate_type, text_list=[copy.copy(it) for it in items], uuid=trk.uuid,
            source_code=trk.cfg.source_language_code, target_code=trk.cfg.target_language_code, is_cuda=trk.cfg.is_cuda))

    try:
        empty = fill_empty(src, tgt, empty, translate)
    except Exception as e:  # Noqa: BLE001 - the empty lines below are the error the user acts on
        print(f"WARNING translating the empty lines again failed: {e}", file=sys.stderr)
    Path(trk.cfg.target_sub).write_text(get_srt_from_list(tgt), encoding="utf-8")
    if empty:
        raise RuntimeError(f"{len(empty)} {LANGUAGE_NAME[target]} lines came back empty from the translator twice (lines {empty}); "
                           "Resume translates only those lines again. If it keeps happening, turn on the translation "
                           "check and fill them in")

def drop_hallucinations(trk):
    """Right after recognition: remove looped lines from the source SRT and the same lines from everything
    already built on it (cached Khmer SRT, speaker.json, the in-memory list diarization reads). A cached file with
    another line count belongs to an earlier recognition (e.g. another source language, which writes another
    <lang>.srt), so it is deleted and its stage redoes it."""
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    src = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
    drop = set(hallucinated_indexes([it["text"] for it in src]))
    if len(drop) == len(src):
        raise RuntimeError("every recognized line is a repeated-character loop (Whisper hallucination), "
                           "nothing to translate")
    if drop:
        Path(trk.cfg.source_sub).write_text(get_srt_from_list(keep_except(src, drop)), encoding="utf-8")
        trk.source_srt_list = keep_except(src, drop)
        print(f"dropped {len(drop)} hallucinated lines: {sorted(i + 1 for i in drop)}", file=sys.stderr)
    if _valid_file(trk.cfg.target_sub):
        tgt = get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)
        if len(tgt) != len(src):
            Path(trk.cfg.target_sub).unlink()
            print(f"stale {trk.cfg.target_sub} ({len(tgt)} lines, source has {len(src)}): retranslating", file=sys.stderr)
        else:
            if drop:
                tgt = keep_except(tgt, drop)
            retime_like(tgt, get_subtitle_from_srt(trk.cfg.source_sub, is_file=True))
            Path(trk.cfg.target_sub).write_text(get_srt_from_list(tgt), encoding="utf-8")
    speaker_file = Path(trk.cfg.cache_folder) / "speaker.json"
    if speaker_file.is_file():
        speakers = json.loads(speaker_file.read_text(encoding="utf-8"))
        if len(speakers) != len(src):
            speaker_file.unlink()
            print(f"stale speaker.json ({len(speakers)} labels, source has {len(src)}): rediarizing", file=sys.stderr)
        elif drop:
            speaker_file.write_text(json.dumps(keep_except(speakers, drop)), encoding="utf-8")

def retime_like(items, src):
    """Give pyVideoTrans SRT items the start and end of the source items at the same index (same length lists)."""
    for it, s in zip(items, src):
        for k in ("start_time", "end_time", "startraw", "endraw"):
            it[k] = s[k]
        it["time"] = f"{it['startraw']} --> {it['endraw']}"

def move_starts(items, moves_ms):
    """Set new start times (ms) on pyVideoTrans SRT items. get_srt_from_list writes startraw, so all three
    forms of the start are kept in step."""
    from videotrans.util.help_srt import ms_to_time_string

    for i, ms in moves_ms.items():
        it = items[i]
        it["start_time"] = ms
        it["startraw"] = ms_to_time_string(ms=ms)
        it["time"] = f"{it['startraw']} --> {it['endraw']}"

def snap_to_scenes(trk, cfg):
    """Unit 44, right after drop_hallucinations: a line whose voice begins only after a scene cut starts at the
    voice instead, in the source SRT, the in-memory list and a cached km.srt (dubbing reads its times from km.srt,
    _stage_dubbing.py:43). Starts only move later, so a rerun finds nothing left to move."""
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    audio = trk.cfg.vocal if _valid_file(trk.cfg.vocal) else trk.cfg.source_wav
    if not _valid_file(audio):
        raise RuntimeError(f"scene starts: no audio to find the voice in ({audio})")
    src = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
    cuts = scene_sync.scene_cuts(cfg["video"], Path(cfg["outDir"]) / "scene_cuts.json")
    moves = scene_sync.snap_starts([(it["start_time"] / 1000, it["end_time"] / 1000) for it in src],
                                   scene_sync.speech(audio), cuts)
    if not moves:
        return
    moves_ms = {i: int(round(s * 1000)) for i, s in moves.items()}
    move_starts(src, moves_ms)
    Path(trk.cfg.source_sub).write_text(get_srt_from_list(src), encoding="utf-8")
    trk.source_srt_list = src
    if _valid_file(trk.cfg.target_sub):
        tgt = get_subtitle_from_srt(trk.cfg.target_sub, is_file=True)
        if len(tgt) == len(src):
            move_starts(tgt, moves_ms)
            Path(trk.cfg.target_sub).write_text(get_srt_from_list(tgt), encoding="utf-8")
    print(f"scene starts: moved {len(moves)} lines: {sorted(i + 1 for i in moves)}", file=sys.stderr)

def separation_lost(requested, instrument_file):
    """pyVideoTrans only logs a failed vocal separation (_stage_prepare.py) and carries on without the background
    music. We asked for it, so a missing instrument track is an error, not a silent downgrade."""
    return bool(requested) and not _valid_file(instrument_file)

# --- Vocal separation -------------------------------------------------------------------------- pyVideoTrans
# separates in a multiprocessing.Pool; when the worker died (a 116-min part, one 1.2 GB wav) the pool replaced it and
# _new_process waited forever. We separate first, in chunks, each in its own child (separate.py) with a timeout, and
# write <target_dir>/vocal.wav + instrument.wav: prepare copies those in and skips its own separation
# (_stage_prepare.py l.39-55), then builds source_wav from the vocals (l.66). ponytail: plain joins between chunks;
# add a short overlap + crossfade if a seam is ever heard.
SEP_CHUNK_S = 600
SEP_CHUNK_TIMEOUT_S = 900
SEPARATE_PY = Path(__file__).resolve().parent / "separate.py"

def sep_chunks(length):
    """[(start, end)] seconds, SEP_CHUNK_S each, the last one shorter; no 0-length tail."""
    out, start = [], 0.0
    while length - start > 0.01:
        out.append((start, min(start + SEP_CHUNK_S, length)))
        start += SEP_CHUNK_S
    return out

def _mins(a, b):
    return f"{int(a // 60)}-{int(-(-b // 60))}"

def separate_vocals(trk, cfg, uvr_models):
    """Writes <target_dir>/vocal.wav and instrument.wav. Nothing when separation is off or both are there (resume).
    Raises RuntimeError on a crashed, stuck or failed chunk, leaving neither file behind."""
    if not cfg["options"]["audio"]["separateVocals"]:
        return
    target = Path(trk.cfg.target_dir).resolve()
    finals = [target / "vocal.wav", target / "instrument.wav"]
    if all(_valid_file(f) for f in finals):
        return
    work = Path(trk.cfg.cache_folder).resolve() / "sep"
    try:
        work.mkdir(parents=True, exist_ok=True)
        chunks = sep_chunks(scene_sync.duration(trk.cfg.name))
        lists = {"vocal": [], "instrument": []}
        for i, (a, b) in enumerate(chunks):
            print(f"Separating vocals {i + 1}/{len(chunks)}", file=sys.stderr, flush=True)
            raw, voc, ins = (work / f"{i:03d}-{n}.wav" for n in ("raw", "vocal", "instrument"))
            p = subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i",
                                str(trk.cfg.name), "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", str(raw)],
                               capture_output=True, text=True, errors="replace")
            if p.returncode != 0 or not _valid_file(raw):
                raise RuntimeError(f"vocal separation: ffmpeg failed on minutes {_mins(a, b)}: {p.stderr.strip()[-300:]}")
            try:
                p = subprocess.run([sys.executable, str(SEPARATE_PY), str(raw), str(voc), str(ins), uvr_models],
                                   timeout=SEP_CHUNK_TIMEOUT_S, capture_output=True, text=True, errors="replace")
            except subprocess.TimeoutExpired:
                raise RuntimeError(f"vocal separation stuck on minutes {_mins(a, b)} "
                                   f"(no result after {SEP_CHUNK_TIMEOUT_S // 60} min)") from None
            if p.returncode != 0 or not (_valid_file(voc) and _valid_file(ins)):
                raise RuntimeError(f"vocal separation crashed on minutes {_mins(a, b)} (exit {p.returncode}): "
                                   f"{p.stderr.strip()[-300:]}")
            raw.unlink(missing_ok=True)
            lists["vocal"].append(voc)
            lists["instrument"].append(ins)
        for (name, files), final in zip(lists.items(), finals):
            listing = work / f"{name}.txt"
            listing.write_text("".join(f"file '{f.as_posix()}'\n" for f in files), encoding="utf-8")
            part = final.with_name(final.stem + ".part.wav")
            p = subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(listing),
                                "-c", "copy", str(part)], capture_output=True, text=True, errors="replace")
            if p.returncode != 0 or not _valid_file(part):
                part.unlink(missing_ok=True)
                raise RuntimeError(f"vocal separation: could not join the chunks: {p.stderr.strip()[-300:]}")
            os.replace(part, final)
    except BaseException:
        for f in finals:
            f.unlink(missing_ok=True)
            f.with_name(f.stem + ".part.wav").unlink(missing_ok=True)
        raise
    finally:
        shutil.rmtree(work, ignore_errors=True)

def voices_stage(trk, cfg, app_cfg):
    """Decide a voice per speaker, set app_cfg.line_roles (read by dubbing), write outDir/speakers.json.
    Returns {'<line no>': pitch} for the lines that need a pitch other than the base pitch."""
    from videotrans.util.help_srt import get_subtitle_from_srt

    subs = get_subtitle_from_srt(trk.cfg.target_sub)
    lines = [s["line"] for s in subs]
    # One label for every line unless a speaker.json from an older run is still there (its labels count only when
    # voice prints cannot run; pitch still splits men and women then).
    speaker_file = Path(trk.cfg.cache_folder) / "speaker.json"
    old = json.loads(speaker_file.read_text(encoding="utf-8")) if speaker_file.is_file() else []
    labels = old if len(old) == len(lines) else ["spk0"] * len(lines)
    cues = [{"start": s["start_time"], "end": s["end_time"]} for s in subs]
    audio = trk.cfg.vocal if _valid_file(trk.cfg.vocal) else trk.cfg.source_wav
    voice = cfg["options"]["voice"]
    count = cfg["options"]["speakers"]["count"]
    try:
        clustered = speaker_gender.cluster_labels(speaker_gender.line_embeddings(audio, cues), count=count)
        if all(l is None for l in clustered):
            print("WARNING voices: no usable voice prints; one speaker label, pitch decides the voice", file=sys.stderr)
        else:
            print(f"voices: {len(set(clustered))} characters from voice prints" + (f" (asked for {count})" if count else ""), file=sys.stderr)
            labels = clustered
    except Exception as e:  # Noqa: BLE001 - a missing model or library must not lose the part, but it must be seen
        print(f"WARNING voices: voice prints failed ({e}); one speaker label, pitch decides the voice", file=sys.stderr)
    try:
        table = speaker_gender.speaker_table(audio, cues, labels)
        labels = speaker_gender.merge_fragments(labels, table)
        print(f"voices: {sum('mergedInto' in t for t in table.values())} of {len(table)} speakers merged into a main speaker",
              file=sys.stderr)
        plan = speaker_gender.assign_voices(table, voice["role"], voice["pitch"], cfg["target"])
        labels, moved = speaker_gender.fix_line_labels(labels, speaker_gender.line_f0_ranges(audio, cues), table)
        if moved:
            print(f"voices: {len(moved)} lines moved to the other gender by their own pitch: {[lines[i] for i in moved]}",
                  file=sys.stderr)
        marks_file = Path(cfg["outDir"]) / "genders.json"
        if marks_file.is_file():
            marks = json.loads(marks_file.read_text(encoding="utf-8"))
            labels = speaker_gender.apply_owner_genders(labels, marks, table, plan, voice["pitch"], cfg["target"])
            print(f"voices: {len(marks)} lines set by the owner: {marks}", file=sys.stderr)
        app_cfg.line_roles = speaker_gender.build_line_roles(labels, lines, plan)
        pitches = speaker_gender.build_line_pitches(labels, lines, plan)
        counts = speaker_gender.gender_counts(labels, plan, cfg["target"])
    except ValueError as e:
        raise RuntimeError(str(e))
    (Path(cfg["outDir"]) / "voices-report.json").write_text(json.dumps(counts), encoding="utf-8")
    print(f"voices: {counts['male']} lines with the man's voice, {counts['female']} with the woman's, of {counts['lines']}",
          file=sys.stderr)
    out = {label: {**table[label], **plan[label]} for label in table}
    (Path(cfg["outDir"]) / "speakers.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    for label, t in out.items():
        into = f" (merged into {t['mergedInto']})" if "mergedInto" in t else ""
        print(f"{label}: {t['lines']} lines, F0 {t['medianF0']} Hz, {t['gender']}{into} -> {t['voice']} {t['pitch']}", file=sys.stderr)
    return {line: p for line, p in pitches.items() if p != voice["pitch"]}

def owner_line_roles(marks, lines, target="km"):
    """Owner 2026-12-01: one-voice mode with lines marked man or woman on the check page (genders.json,
    {'<line>': 'male'|'female'}, 1-based by position). Returns app_cfg.line_roles for those lines only: dubbing gives
    every other line the movie's one voice (_stage_dubbing.py:61)."""
    return {str(lines[int(n) - 1]): speaker_gender.VOICES[target][g] for n, g in marks.items()
            if g in ("male", "female") and 0 < int(n) <= len(lines)}

MAX_GLUE_GAP_MS = 700
def steady(cfg):
    """Unit 99: options.audio.timing "overlap" (each line on its own time, lines may overlap a little)."""
    return cfg["options"]["audio"].get("timing") == "overlap"

MAX_DUB_SPEEDUP = 2.0
MAX_TOTAL_SPEED = 1.5  # With steady voice, voice rate x speed-up never passes this

def speedup_cap(rate, steady_voice):
    """Unit 123: the TTS speed-up cap. Steady voice lets a long line overlap or wait instead of drifting, so the voice
    may share one ceiling with the rate: +20 % leaves at most 1.25x, +0 % 1.5x, never under 1x (no speed-up) and never
    over MAX_DUB_SPEEDUP. Without steady voice it stays MAX_DUB_SPEEDUP (a long line would push every later one late)."""
    if not steady_voice:
        return MAX_DUB_SPEEDUP
    pct = int(str(rate).rstrip("%"))
    return min(MAX_DUB_SPEEDUP, max(1.0, MAX_TOTAL_SPEED / (1 + pct / 100)))

async def _speak_at_pitch(sem, item, voice, pitch, rate, volume, cache_dir, convert, normal_pitch=None):
    """Make one clip with Edge at this pitch/rate and put it where dubbing put the normal one. When it still fails
    after the retries, the clip dubbing made stays (same voice, default pitch/rate). Edge refuses some text+pitch
    pairs every time ("No audio was received", e.g. Sreymom at -10Hz on one line, +0Hz fine), so deleting the clip
    failed the episode at check_clips on every rerun. A clip dubbing could not make is still caught there.
    normal_pitch (owner, 2026-11-28): after Edge's refusal (or PITCH_TRIES other failures) the next try is at the job's
    own pitch (see EDGE_REFUSED). Since unit 139
    dubbing skips pitched lines, so a refused pitch left no clip at all and failed the part ("No audio was received"
    on 4 lines of tiktok-7691905038368689428-r4, every round)."""
    from edge_tts import Communicate

    target = Path(item["filename"])
    key = lambda p: cache_dir / (speaker_gender.clip_cache_key(item["text"], voice, rate, volume, p) + ".wav")
    if _valid_file(key(pitch)):
        shutil.copyfile(key(pitch), target)
        return
    async with sem:
        refused = False
        for attempt in range(EDGE_ATTEMPTS):
            p = normal_pitch if normal_pitch and normal_pitch != pitch and (refused or attempt >= PITCH_TRIES) else pitch
            cached = key(p)
            mp3, part = str(target) + ".pitch.mp3", target.with_name(target.stem + ".part.wav")
            try:
                comm = Communicate(item["text"], voice=voice, rate=rate, volume=volume, pitch=p, connect_timeout=5)
                await asyncio.wait_for(comm.save(mp3), timeout=EDGE_SAVE_TIMEOUT_S)
                if not convert(mp3, str(part)) or not _valid_file(part):
                    raise RuntimeError("wav conversion failed")
                shutil.copyfile(part, cached)
                os.replace(part, target)  # Last, so a half file is never read
                if p != pitch:
                    print(f"pitch clip line {item['line']}: Edge refused {pitch} {rate}, made at {p}", file=sys.stderr)
                return
            except Exception as e:  # Noqa: BLE001 - network and conversion errors alike are retried
                print(f"pitch clip line {item['line']} attempt {attempt + 1} at {p}: {e}", file=sys.stderr)
                refused = refused or EDGE_REFUSED in str(e)
                await asyncio.sleep(EDGE_RETRY_DELAY_S)
            finally:
                for f in (mp3, part):
                    Path(f).unlink(missing_ok=True)
    print(f"pitch clip line {item['line']}: Edge refused {pitch} {rate}"
          f"{'' if _valid_file(target) else ', no clip'}", file=sys.stderr)

def regenerate_pitched(queue_tts, line_pitches, line_roles, voice_opts, cache_dir):
    """Edge pitch is global in pyVideoTrans, so lines of speakers with their own pitch are made again here,
    over the clips dubbing wrote (same path, so align and the missing-clip check need no change)."""
    from videotrans.configure.base import BaseCon

    cache_dir.mkdir(parents=True, exist_ok=True)
    items = [it for it in queue_tts if str(it["line"]) in line_pitches and str(it.get("text", "")).strip()]

    async def run_all():
        sem = asyncio.Semaphore(EDGE_CONCURRENCY)
        await asyncio.gather(*(
            _speak_at_pitch(sem, it, line_roles[str(it["line"])], line_pitches[str(it["line"])],
                            voice_opts["rate"], voice_opts["volume"], cache_dir, BaseCon.convert_to_wav,
                            voice_opts.get("pitch"))
            for it in items))

    asyncio.run(run_all())
    return len(items)

FIT_MIN_RATIO = 0.85
FIT_MIN_WINDOW_MS = 1000
FIT_SLOWEST_PCT = -10
FIT_MIN_STEP_PCT = 5

def fit_rate(dub_ms, window_ms, base_pct):
    """Edge rate (percent) that stretches a clip of dub_ms to about window_ms, or None when it already fills the
    window (or the window is too short to matter). base_pct is the rate the clip was made at."""
    if window_ms < FIT_MIN_WINDOW_MS or dub_ms >= window_ms * FIT_MIN_RATIO:
        return None
    pct = max(round(((1 + base_pct / 100) * dub_ms / window_ms - 1) * 100), FIT_SLOWEST_PCT)
    return pct if pct <= base_pct - FIT_MIN_STEP_PCT else None

def fit_clips(queue_tts, line_pitches, line_roles, voice_opts, cache_dir):
    """Makes the too-short clips again at their fitted rate, same voice and pitch, over the same file."""
    from pydub import AudioSegment
    from videotrans.configure.base import BaseCon

    base = int(voice_opts["rate"].rstrip("%"))
    cache_dir.mkdir(parents=True, exist_ok=True)
    jobs = []
    for it in queue_tts:
        if not str(it.get("text", "")).strip() or not _valid_file(it.get("filename")):
            continue
        pct = fit_rate(len(AudioSegment.from_file(it["filename"])), it["end_time"] - it["start_time"], base)
        if pct is not None:
            line = str(it["line"])
            jobs.append((it, line_roles.get(line, voice_opts["role"]), line_pitches.get(line, voice_opts["pitch"]),
                         f"{pct:+d}%"))

    async def run_all():
        sem = asyncio.Semaphore(EDGE_CONCURRENCY)
        await asyncio.gather(*(_speak_at_pitch(sem, it, voice, pitch, rate, voice_opts["volume"], cache_dir,
                                               BaseCon.convert_to_wav, voice_opts.get("pitch")) for it, voice, pitch, rate in jobs))

    asyncio.run(run_all())
    return len(jobs)

# Edge's Khmer voices refuse ~30-50% of requests in bursts lasting minutes ("No audio was received", the same text is
# fine a few minutes later). 3 rounds 30 s apart (~1.5 min) still failed parts that a rerun then made in full, so the
# pause doubles each round up to REMAKE_PAUSE_MAX_S: 30+60+120+120+120 s, about 7.5 min at most, only for missing
# lines.
REMAKE_ROUNDS = 6
REMAKE_PAUSE_S = 30
REMAKE_PAUSE_MAX_S = 120

def remake_missing(queue_tts, line_pitches, line_roles, voice_opts, cache_dir, rounds=REMAKE_ROUNDS,
                   pause_s=REMAKE_PAUSE_S):
    """Edge sometimes drops a line when throttled and pyVideoTrans does not retry it. Makes the missing clips again
    (same voice, rate and pitch as dubbing), in up to `rounds` rounds with a pause between, before check_clips fails
    the run. Returns how many were tried in the first round."""
    from videotrans.configure.base import BaseCon

    cache_dir.mkdir(parents=True, exist_ok=True)
    first = None
    for n in range(rounds):
        items = _missing_items(queue_tts)
        first = len(items) if first is None else first
        if not items:
            break
        if n:
            wait = min(pause_s * 2 ** (n - 1), REMAKE_PAUSE_MAX_S)
            print(f"{len(items)} clips still missing, round {n + 1} of {rounds} in {wait} s", file=sys.stderr)
            time.sleep(wait)

        async def run_all():
            sem = asyncio.Semaphore(EDGE_CONCURRENCY)
            await asyncio.gather(*(
                _speak_at_pitch(sem, it, line_roles.get(str(it["line"]), voice_opts["role"]),
                                line_pitches.get(str(it["line"]), voice_opts["pitch"]),
                                voice_opts["rate"], voice_opts["volume"], cache_dir, BaseCon.convert_to_wav,
                                voice_opts.get("pitch"))
                for it in items))

        asyncio.run(run_all())
    return first or 0

def fill_from_hard_subs(trk, cfg):
    """Right after recognition: subtitles burned into the picture, in stretches where recognition found no line, become
    lines (a phone call whose caller cannot be heard has its words only on screen). Returns how many were added.
    Advisory like the audit: macOS only (Apple Vision), and any failure prints a warning and adds nothing."""
    import copy

    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt, ms_to_time_string

    if not shutil.which("swift"):
        print("WARNING burned-in subtitles skipped: swift (Apple Vision) is not available", file=sys.stderr)
        return 0
    try:
        src = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
        lines = [(it["start_time"] / 1000, it["end_time"] / 1000) for it in src]
        total = scene_sync.duration(cfg["video"])
        windows = hardsubs.gaps(lines, total)
        frames = hardsubs.read_frames(cfg["video"], windows) if windows else []
        added = hardsubs.new_lines(lines, hardsubs.cues_from_frames(frames, cfg["options"]["recognition"]["sourceLanguage"]), total)
        if not added:
            return 0
        items = list(src)
        for s, e, text in added:
            it = copy.copy(src[0])
            it["text"], it["start_time"], it["end_time"] = text, int(round(s * 1000)), int(round(e * 1000))
            it["startraw"], it["endraw"] = ms_to_time_string(ms=it["start_time"]), ms_to_time_string(ms=it["end_time"])
            it["time"], it["filename"] = f"{it['startraw']} --> {it['endraw']}", ""
            items.append(it)
        items.sort(key=lambda it: it["start_time"])
        for n, it in enumerate(items, 1):
            it["line"] = n
        Path(trk.cfg.source_sub).write_text(get_srt_from_list(items), encoding="utf-8")
        trk.source_srt_list = items
        known = HARD_SUBS_FILE(cfg)
        known.write_text(json.dumps(sorted(set(json.loads(known.read_text(encoding="utf-8")) if known.is_file() else []) | {a[2] for a in added}), ensure_ascii=False), encoding="utf-8")
        print(f"burned-in subtitles: {len(added)} lines added where recognition heard none: "
              f"{[round(s, 1) for s, _, _ in added]}", file=sys.stderr)
        return len(added)
    except Exception as e:  # Noqa: BLE001 - a missing extra line must not lose the part, but it must be seen
        print(f"WARNING burned-in subtitles skipped: {e}", file=sys.stderr)
        return 0

def fix_from_screen(trk, cfg):
    """Unit 134, right after fill_from_hard_subs: misheard words in a line are swapped for the words the subtitle burned
    into the picture shows at the same place (Whisper heard "slapped her heart", the screen says "hard"). Only swaps of
    a few words; times, line count and the heard punctuation stay. Returns how many lines changed. Advisory like
    fill_from_hard_subs: macOS only, failures warn."""
    if not cfg["options"]["recognition"].get("fixFromScreen"):
        return 0
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    if not shutil.which("swift"):
        print("WARNING screen text fix skipped: swift (Apple Vision) is not available", file=sys.stderr)
        return 0
    try:
        language = cfg["options"]["recognition"]["sourceLanguage"]
        items = list(get_subtitle_from_srt(trk.cfg.source_sub, is_file=True))
        lines = [(it["start_time"] / 1000, it["end_time"] / 1000, it["text"]) for it in items]
        windows = hardsubs.line_windows([(s, e) for s, e, _ in lines])
        frames = hardsubs.read_frames(cfg["video"], windows, step=hardsubs.FIX_STEP) if windows else []
        cues = hardsubs.cues_from_frames(frames, language, step=hardsubs.FIX_STEP)
        fixes = hardsubs.screen_fixes(lines, cues, language, hardsubs.load_dictionary())
        if not fixes:
            return 0
        report = []
        for i, shown, fixed, match in fixes:
            report.append({"line": items[i]["line"], "start": lines[i][0], "heard": lines[i][2], "shown": shown,
                           "fixed": fixed, "match": match})
            items[i]["text"] = fixed
        Path(trk.cfg.source_sub).write_text(get_srt_from_list(items), encoding="utf-8")
        trk.source_srt_list = items
        (Path(cfg["outDir"]) / "screen-fixes.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"screen text: {len(fixes)} heard lines fixed: {[r['line'] for r in report]}", file=sys.stderr)
        return len(fixes)
    except Exception as e:  # Noqa: BLE001 - a misheard word must not lose the part, but it must be seen
        print(f"WARNING screen text fix skipped: {e}", file=sys.stderr)
        return 0

def _line_like(proto, s, e, text):
    """A copy of a pyVideoTrans SRT item with new text and times (seconds), and no dub clip yet."""
    import copy

    from videotrans.util.help_srt import ms_to_time_string

    it = copy.copy(proto)
    it["text"], it["start_time"], it["end_time"] = text, int(round(s * 1000)), int(round(e * 1000))
    it["startraw"], it["endraw"] = ms_to_time_string(ms=it["start_time"]), ms_to_time_string(ms=it["end_time"])
    it["time"], it["filename"] = f"{it['startraw']} --> {it['endraw']}", ""
    return it

def missed_speech_model(recognition):
    """Unit 113: the local faster-whisper model fix_sync hears missed speech with. The part's own model when it is a
    faster-whisper one; for any other engine (FunASR, the default, named its model "Fun-ASR-Nano-2512", which is no
    Whisper model, so the additions were always skipped) the faster-whisper default, already in pyvideotrans/models."""
    return recognition["model"] if recognition["engine"] == "faster-whisper" else MODEL_NAME["faster-whisper"]

def transcribe_windows(wav, windows, language, model_name):
    """([(start, end, text)], [windows with no words]) from running Whisper on each (start, end) window alone, the same
    local faster-whisper model recognition used. Only confident segments count: the 3 gaps in the first real part held
    "oh" and crying, which Whisper gives back as low-confidence text ("You") if asked. Times are clamped to the window.
    Needs numpy, scipy and faster-whisper (the pyVideoTrans environment)."""
    import numpy as np
    from faster_whisper import WhisperModel
    from scipy.io import wavfile

    folders = sorted(speech_vad.MODEL.parents[1].glob(f"models--*faster-whisper-{model_name}/snapshots/*"))
    if not folders:
        raise RuntimeError(f"no local faster-whisper model '{model_name}' in {speech_vad.MODEL.parents[1]}")
    rate, data = wavfile.read(wav)
    if data.ndim > 1:
        data = data.mean(axis=1)
    audio = data.astype(np.float32) / (32768.0 if data.dtype == np.int16 else 1.0)
    # Ponytail: CPU int8 like the Mac run; no GPU path here, add one if this ever runs on NVIDIA.
    model = WhisperModel(str(folders[0]), device="cpu", compute_type="int8")
    out, wordless, lang = [], [], None if language == "auto" else language.split("-")[0]
    for a, b in windows:
        i, t0 = int(max(a - 0.2, 0) * rate), max(a - 0.2, 0)
        segs, _ = model.transcribe(audio[i:int((b + 0.2) * rate)], language=lang, condition_on_previous_text=False)
        last, found = a, False
        for sg in segs:
            s, e = max(t0 + sg.start, last), min(t0 + sg.end, b)
            if sg.text.strip() and e - s >= 0.3 and sg.avg_logprob >= -0.8 and sg.no_speech_prob < 0.5:
                out.append((s, e, sg.text.strip()))
                last, found = e, True
        if not found:
            wordless.append((a, b))
    return out, wordless

def fix_sync(trk, cfg):
    """Right after recognition (and fill_from_hard_subs), before translation: acts on what audit_text finds in the
    source lines. A line that starts after its speech begins starts where the speech does; speech under no line is
    transcribed on its own and added; a line with a pause of a second or more inside is cut there, its text in
    proportion to the speech on each side. Overflowing dub clips are a translation-length problem, not handled here.
    Advisory like the audit: any failure prints a warning and changes nothing. A changed line count makes
    drop_hallucinations delete a stale km.srt and speaker.json, so they are redone. Returns False when a fix did not go
    through, so the caller leaves the done marker unwritten and the next run tries again."""
    from videotrans.util.help_srt import get_srt_from_list, get_subtitle_from_srt

    try:
        items = get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)
        lines = [(it["start_time"] / 1000, it["end_time"] / 1000) for it in items]
        probs, fps = speech_vad.speech_probs(trk.cfg.source_wav)
        speech = [(s / 1000, e / 1000) for s, e in speech_vad.segments_from_probs(probs, fps)]
        per, missing = sync_audit.audit_text(lines, speech)
        moves = sync_audit.earlier_starts(lines, per)
        move_starts(items, {i: int(round(s * 1000)) for i, s in moves.items()})
        rec = cfg["options"]["recognition"]
        missing = sync_audit.drop_checked(missing, json.loads(WORDLESS_FILE(cfg).read_text(encoding="utf-8")) if WORDLESS_FILE(cfg).is_file() else [])
        added, wordless, ok = [], [], True
        if missing:
            try:
                added, wordless = transcribe_windows(trk.cfg.source_wav, missing, rec["sourceLanguage"], missed_speech_model(rec))
            except Exception as e:
                print(f"WARNING sync fixes: missing-speech additions skipped ({e}); late starts and pauses still fixed", file=sys.stderr)
                ok = False
        if wordless:
            known = WORDLESS_FILE(cfg)
            known.write_text(json.dumps((json.loads(known.read_text(encoding="utf-8")) if known.is_file() else []) + wordless), encoding="utf-8")
        items = sorted(items + [_line_like(items[0], s, e, t) for s, e, t in added], key=lambda it: it["start_time"])
        out, cut = [], []
        for it in items:
            spans, weights = sync_audit.pause_pieces((it["start_time"] / 1000, it["end_time"] / 1000), speech)
            texts = sync_audit.split_text(it["text"], weights)
            if len(spans) > 1 and len(texts) == len(spans):
                out += [_line_like(it, s, e, t) for (s, e), t in zip(spans, texts)]
                cut.append(round(it["start_time"] / 1000, 1))
            else:
                out.append(it)
        if not (moves or added or cut):
            return ok
        for n, it in enumerate(out, 1):
            it["line"] = n
        Path(trk.cfg.source_sub).write_text(get_srt_from_list(out), encoding="utf-8")
        trk.source_srt_list = out
        print(f"sync fixes: {len(moves)} starts moved earlier, {len(added)} lines added from speech recognition missed, "
              f"{len(cut)} lines cut at a pause (at {cut})", file=sys.stderr)
        return ok
    except Exception as e:  # Noqa: BLE001 - a missing fix must not lose the part, but it must be seen
        print(f"WARNING sync fixes skipped: {e}", file=sys.stderr)
        return False

# --- Sync audit advisory, never stops a part ---------------------------------------------
def _line_seconds(path):
    from videotrans.util.help_srt import get_subtitle_from_srt

    return [(s["start_time"] / 1000, s["end_time"] / 1000) for s in get_subtitle_from_srt(path, is_file=True)]

def HARD_SUBS_FILE(cfg):
    """Texts of the lines read from the picture (unit 74), kept so a rerun knows they have no speech by design."""
    return Path(cfg["outDir"]) / "hard-subs.json"

def WORDLESS_FILE(cfg):
    """[start, end] windows where speech was heard but Whisper found no words (fix_sync), so the audit leaves them out."""
    return Path(cfg["outDir"]) / "wordless.json"

def _fixed_marker(trk):
    """Next to the source SRT, so it lives and goes with it: the recognition fixes (fill_from_hard_subs, fix_sync) ran."""
    return Path(trk.cfg.source_sub).with_suffix(".fixed")

def after_recognition(trk, cfg, reused):
    """Unit 108: the fixes right after recognition; returns the text audit. A reused source SRT (a rerun, e.g. Continue
    after the translation check) was already fixed by the run that made it: reading burned-in subtitles or re-hearing
    missing speech again adds lines, and the changed count makes drop_hallucinations delete the reviewed km.srt and
    speaker.json. So those two steps run only on a fresh recognition. drop_hallucinations still runs (it copies the
    real times back into a cached km.srt), and snap_to_scenes finds nothing left to move."""
    if not reused:
        fill_from_hard_subs(trk, cfg)
        fix_from_screen(trk, cfg)
    drop_hallucinations(trk)
    if not reused:
        synced = fix_sync(trk, cfg)
        drop_hallucinations(trk)
        if synced:
            _fixed_marker(trk).write_text("done", encoding="utf-8")
    snap_to_scenes(trk, cfg)
    audit = audit_text_stage(trk, cfg)
    write_sync_report(cfg["outDir"], audit, AUDIT_AFTER_RECOGNITION)
    return audit

def audit_text_stage(trk, cfg):
    """Right after recognition: lines against the speech the detector hears in the same audio. None when it cannot run."""
    from videotrans.util.help_srt import get_subtitle_from_srt

    try:
        lines = _line_seconds(trk.cfg.source_sub)
        probs, fps = speech_vad.speech_probs(trk.cfg.source_wav)
        speech = [(s / 1000, e / 1000) for s, e in speech_vad.segments_from_probs(probs, fps)]
        per, missing = sync_audit.audit_text(lines, speech)
        wordless = WORDLESS_FILE(cfg)
        missing = sync_audit.drop_checked(missing, json.loads(wordless.read_text(encoding="utf-8")) if wordless.is_file() else [])
        known = HARD_SUBS_FILE(cfg)
        from_picture = set(json.loads(known.read_text(encoding="utf-8"))) if known.is_file() else set()
        for p, it in zip(per, get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)):
            if it["text"] in from_picture and "noSpeech" in p["flags"]:
                p["flags"].remove("noSpeech")
        return {"lines": lines, "text": per, "missing": missing, "mix": None}
    except Exception as e:  # Noqa: BLE001 - the audit only reports; a failure must not lose the part
        print(f"WARNING sync audit (text) skipped: {e}", file=sys.stderr)
        return None

def audit_mix_stage(trk, audit):
    """Right after align: each dub clip against its window and its slot in the video."""
    from pydub import AudioSegment

    try:
        queue = trk.queue_tts
        if len(queue) != len(audit["lines"]) or any("source_duration" not in it for it in queue):
            raise RuntimeError("the dub clips do not match the lines, or no slots were made (no speed-up or slow video)")
        clips = []
        for it, (s, e) in zip(queue, audit["lines"]):
            f = it.get("filename")
            silent = not _valid_file(f) or AudioSegment.from_file(f).dBFS < -50
            clips.append({"window": e - s, "clip": (it["end_time"] - it["start_time"]) / 1000, "start": it["start_time"] / 1000,
                          "slot": it["source_duration"] / 1000, "silent": silent, "raw": it.get("dubb_time", 0) / 1000})
        audit["mix"] = sync_audit.audit_mix(clips)
    except Exception as e:
        print(f"WARNING sync audit (mix) skipped: {e}", file=sys.stderr)

AUDIT_AFTER_RECOGNITION = "after recognition, source lines only"
AUDIT_AFTER_ALIGN = "after align, with the voice clips"

def write_sync_report(out_dir, audit, stage):
    path = Path(out_dir) / "sync-report.json"
    if not audit:
        path.unlink(missing_ok=True)  # An older run's report must not describe this one
        return
    rep = sync_audit.report(audit["lines"], audit["text"], audit["missing"], audit["mix"])
    rep["summary"] = sync_audit.summary(rep)
    path.write_text(json.dumps(rep, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"sync audit ({stage}): {rep['summary'] or 'no flags'}", file=sys.stderr)

# Faster-whisper resets its prompt every 30 s window (condition_on_previous_text is off), so on fast dialogue it drops
# punctuation and pyVideoTrans can only cut lines by length, mid-sentence. Hotwords go into every window's prompt: a
# punctuated sample keeps it punctuating (2 min English clip: run-on lowercase after 1:15 -> one sentence per line).
# ponytail: English only (tested); a sample in another language could bias the transcript, add one per language if
# needed.
PUNCT_SAMPLE = {"en": "Yes, sir. Why? I'm fine, thanks! Mr. Sterling, it's signed."}

def punctuation_hotwords(recognition, current):
    """The hotwords to use: the user's own if set, else a punctuated sample for faster-whisper on a known language."""
    if current or recognition["engine"] != "faster-whisper":
        return current
    return PUNCT_SAMPLE.get(recognition["sourceLanguage"], current)

def recognize(trk, settings, engine, platform=None):
    """Unit 137: FunASR runs on the Mac GPU (mps) for recognition only. The worker reads device_name when the task is
    submitted (configure/base.py:249), so it is set just before and put back right after: faster-whisper (recogn2pass)
    and the cam++ speaker check have no mps. A hard failure on mps is logged and the part is recognised on the CPU."""
    if engine != "funasr" or (platform or sys.platform) != "darwin":
        return trk.recogn()
    before = settings.get("device_name")
    settings["device_name"] = "mps"
    try:
        return trk.recogn()
    except Exception as e:  # Noqa: BLE001 - one more go on the CPU; a second failure is raised as usual
        print(f"FunASR on mps failed, recognising on the CPU instead: {e}", file=sys.stderr)
        settings["device_name"] = before
        return trk.recogn()
    finally:
        settings["device_name"] = before

def inject_keys(params, environ=os.environ):
    """Units 32/37: keys saved on our page (app/keys.json) arrive in MT_*_KEY (KEY_PARAMS) and go into
    pyVideoTrans's settings in memory only. params.json is never written: on our path nothing calls params.save() or
    getset_params(update) (only the GUI does). Each variable is removed so later child processes do not inherit it.
    A key not saved here stays as set in pyVideoTrans's own GUI. Returns whether any key was injected; never prints one."""
    injected = False
    for var, names in KEY_PARAMS.items():
        key = environ.pop(var, None)
        if key:
            for n in names:
                params[n] = key
            injected = True
    return injected

# The local translator (Ollama). Address and model come from app/src/core/config.ts settings.localLlm, not secrets.
LOCAL_LLM_ENV = {"MT_LOCALLLM_API": "localllm_api", "MT_LOCALLLM_MODEL": "localllm_model"}

def inject_local_llm(params, environ=os.environ):
    """The local model's address and model from our config into pyVideoTrans's params, in memory only, like
    inject_keys. Ollama needs no key, but the OpenAI client refuses an empty one, so a dummy goes in when the GUI has none.
    Unset variables leave the GUI's values. Returns whether anything was set."""
    got = {name: environ.pop(var, None) for var, name in LOCAL_LLM_ENV.items()}
    got = {k: v for k, v in got.items() if v}
    for k, v in got.items():
        params[k] = v
    if got and not params.get("localllm_key"):
        params["localllm_key"] = "ollama"
    return bool(got)

def use_local_llm(settings, concert, local_id):
    """With the local translator, LLM Correction (pyVideoTrans rephrase, task/_base.py _llmpost) uses the same local
    model instead of DeepSeek. llm_ai_type is a position in LLM_CONCERT_DICT (`concert`), not a translator id."""
    settings["llm_ai_type"] = next(i for i, it in enumerate(concert) if it["id"] == local_id)

def needs_local_llm(cfg):
    """True when this run translates with the local model (a transcribe-only run never reaches it)."""
    return cfg["options"]["translation"]["engine"] == "local-llm" and cfg.get("stopAfter") != "recogn"

def _fetch_json(url, timeout=5):
    import urllib.request
    with urllib.request.urlopen(url, timeout=timeout) as resp:  # Noqa: S310 - the user's own local address
        return json.loads(resp.read().decode("utf-8"))

def check_local_llm(url, model, fetch=_fetch_json):
    """Before anything slow: the local server answers and has the model, else a plain message (a missing Ollama used
    to show up only after a 20-minute recognition). Ollama's OpenAI API lists models at {url}/models; a model named
    without a tag is the ':latest' one."""
    base = url.rstrip("/")
    try:
        listed = {m.get("id") for m in (fetch(base + "/models") or {}).get("data", [])}
    except Exception as e:  # Noqa: BLE001 - any failure to reach it means the same thing to the user
        raise RuntimeError(f"Ollama isn't running at {base}: open the Ollama app (or run `ollama serve`), or pick "
                           f"Google ({str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__})") from e
    if model not in listed and (":" in model or f"{model}:latest" not in listed):
        raise RuntimeError(f"The model {model} isn't downloaded: run `ollama pull {model}` once, then start again")

def apply_auto_rate(trk, cfg):
    """Unit 102: one voice speed for the movie, from the Khmer lines against their slots (auto_rate.py). Sets the
    rate pyVideoTrans's dubbing reads and the one the pitch and fit passes read. The first part to dub picks from the
    Khmer lines of every part translated so far (all of them when the translation check is on) and keeps the pick in
    work/auto_rate.txt; later parts reuse it, so the whole movie gets one speed."""
    from videotrans.util.help_srt import get_subtitle_from_srt

    work = Path(cfg["outDir"]).parent
    kept = work / "auto_rate.txt"
    if kept.exists():
        pct = int(kept.read_text(encoding="utf-8"))
        print(f"auto voice speed: +{pct}% (kept for the movie)", file=sys.stderr)
    else:
        own = Path(trk.cfg.target_sub).resolve()
        lines, offset = [], 0
        for srt in sorted({own, *(p.resolve() for p in work.glob(f"*/{own.name}"))}):
            part = [(offset + it["start_time"], offset + it["end_time"], it["text"]) for it in get_subtitle_from_srt(str(srt), is_file=True)]
            lines += part
            offset = part[-1][1] if part else offset
        pct = auto_rate.pick_rate(lines)
        tmp = kept.with_suffix(".tmp")
        tmp.write_text(str(pct), encoding="utf-8")
        os.replace(tmp, kept)  # A half-written file must never be read as the movie's speed
        print(f"auto voice speed: +{pct}% ({auto_rate.over_share(lines, 0):.0%} of lines run over at +0%, "
              f"{auto_rate.over_share(lines, pct):.0%} at +{pct}%)", file=sys.stderr)
    trk.cfg.voice_rate = cfg["options"]["voice"]["rate"] = f"+{pct}%"
    return pct

def stages_to_run(auto, stop_after=None):
    """The stages in order: "voices" only in auto voice mode, nothing after `stop_after`."""
    names = [s for s in STAGES if auto or s != "voices"]
    return names[: names.index(stop_after) + 1] if stop_after else names

def record_scratch_folder(note, folder):
    recorded = note.read_text(encoding="utf-8") if note.exists() else ""
    folder = str(folder)
    if folder in recorded.splitlines():
        return
    with note.open("a", encoding="utf-8") as f:
        if recorded and not recorded.endswith("\n"):
            f.write("\n")
        f.write(f"{folder}\n")

def remove_scratch(folder, pid=None):
    """Unit 111: pyVideoTrans removes its scratch (tmp/<pid>: novoice.mp4, wavs, 12 GB on a 2 h movie) only after a
    finished run, so a translation-check stop, a failure or a Stop left it for cache.ts's day-old sweep. Nothing reuses it
    (a new pid every run), so the runner removes it on every exit. Only a folder named after this process is touched."""
    if not folder or Path(folder).name != str(os.getpid() if pid is None else pid) or not Path(folder).is_dir():
        return False
    shutil.rmtree(folder, ignore_errors=True)  # Windows: a file a worker still holds stays for the day-old sweep
    return True

class Run:
    """What the stages of one run share: the pyVideoTrans task (trk), the config, and what earlier stages found.
    run_pipeline fills trk, app_cfg and clone once the engine is patched; tests fill them with fakes."""

    def __init__(self, cfg, config):
        self.cfg = cfg
        self.config = config
        self.target = cfg["target"]
        self.auto = cfg["options"]["voice"]["mode"] == "auto" and not cfg["options"]["voice"].get("off")
        self.stop_after = cfg.get("stopAfter")
        self.trk = None
        self.app_cfg = None
        self.clone = None
        self.line_pitches = {}
        self.missing = 0
        self.audit = None
        self.thai = []
        self.reused = False

def no_thai_voice(run):
    trk, target = run.trk, run.target
    if target == "km":  # The voice is never made from a line with Thai or Chinese letters, whatever path led here
        bad = km_thai_lines(trk)
        if bad:
            raise RuntimeError(f"Khmer lines {bad} have Thai or Chinese letters: write them in Khmer in the translation "
                               "check, then resume")

def owner_roles(run):
    cfg, trk, app_cfg, target = run.cfg, run.trk, run.app_cfg, run.target
    if not run.auto and not run.clone and (Path(cfg["outDir"]) / "genders.json").is_file():
        from videotrans.util.help_srt import get_subtitle_from_srt
        marks = json.loads((Path(cfg["outDir"]) / "genders.json").read_text(encoding="utf-8"))
        app_cfg.line_roles = owner_line_roles(marks, [s["line"] for s in get_subtitle_from_srt(trk.cfg.target_sub)], target)
        print(f"voices: {len(app_cfg.line_roles)} lines set by the owner (one voice): {marks}", file=sys.stderr)

def auto_rate_before_dub(run):
    if run.cfg["options"]["voice"]["rate"] == "auto":
        apply_auto_rate(run.trk, run.cfg)

def steady_cap(run):
    cfg = run.cfg
    if steady(cfg):
        rate = "+0%" if cfg["options"]["voice"]["rate"] == "auto" else cfg["options"]["voice"]["rate"]
        run.config.settings["max_audio_speed_rate"] = cap = speedup_cap(rate, True)
        print(f"voice speed ceiling: rate {rate}, speed-up at most {cap:.2f}x (total {MAX_TOTAL_SPEED}x)", file=sys.stderr)

def check_clips_stage(run, name):
    trk, app_cfg, cfg, clone = run.trk, run.app_cfg, run.cfg, run.clone
    run.missing = count_missing(trk.queue_tts)
    if run.missing and not clone:
        n = remake_missing(trk.queue_tts, run.line_pitches, getattr(app_cfg, "line_roles", {}) or {},
                           cfg["options"]["voice"], Path(cfg["outDir"]) / "pitch_cache")
        print(f"remade missing clips: {n} lines", file=sys.stderr)
        run.missing = count_missing(trk.queue_tts)
    if run.missing:
        raise MissingClipsError(missing_message(trk.queue_tts, trk.cfg.target_sub, run.target,
                                                "OmniVoice" if clone else "Edge TTS"))

def voices_run(run, name):
    run.line_pitches = voices_stage(run.trk, run.cfg, run.app_cfg)

def translate_stage(run, name):
    trk, cfg, target = run.trk, run.cfg, run.target
    if sync_glossary(target=target):
        print(f"glossary {'copied to' if target == 'km' else 'emptied at'} {GLOSSARY_DST}", file=sys.stderr)
    from videotrans.translator import _base as trans_base
    style_file = style_file_for(cfg["options"]["recognition"]["sourceLanguage"])
    if target == "km" and add_km_style(trans_base, style_file):
        print(f"Khmer style rules added from {style_file}", file=sys.stderr)
    reused_trans = _valid_file(trk.cfg.target_sub)
    try:
        trk.trans()
    except Exception as e:  # Noqa: BLE001 - re-raised, with a plain message for DeepSeek key/balance problems
        msg = translation_error(cfg["options"]["translation"]["engine"], e)
        if msg:
            raise RuntimeError(msg) from e
        raise
    engine = cfg["options"]["translation"]["engine"]
    if target == "km" and auto_fix_wanted(engine, cfg["options"]["translation"]["review"], reused_trans):
        auto_fix_translation(trk, style_file, engine)
    if target == "km" and not reused_trans and (tidied := tidy_km_punctuation(trk)):
        print(f"Chinese punctuation swapped in Khmer lines {tidied}", file=sys.stderr)
    run.thai = km_thai_lines(trk) if target == "km" else []
    if run.thai:
        print(f"Khmer lines {run.thai} have Thai or Chinese letters: stopping for the translation check", file=sys.stderr)
    elif not cfg["options"]["translation"]["review"]:
        check_translated(trk, target)

def engine_stage(run, name):
    trk, cfg = run.trk, run.cfg
    if name == "prepare":
        separate_vocals(trk, cfg, run.config.settings["uvr_models"])
    run.reused = name == "recogn" and _valid_file(trk.cfg.source_sub) and (
        _fixed_marker(trk).is_file() or _valid_file(trk.cfg.target_sub))
    if name == "recogn":
        recognize(trk, run.config.settings, cfg["options"]["recognition"]["engine"])
    else:
        getattr(trk, name)()

def after_recogn(run):
    trk, cfg = run.trk, run.cfg
    run.audit = after_recognition(trk, cfg, run.reused)
    if cfg["options"]["recognition"]["sourceLanguage"] in ("zh-cn", "zh-tw"):
        from videotrans.util.help_srt import get_subtitle_from_srt
        trk.cfg.source_language_code = auto_fix.chinese_variant(
            [it["text"] for it in get_subtitle_from_srt(trk.cfg.source_sub, is_file=True)])

def audit_align(run):
    if run.audit:
        audit_mix_stage(run.trk, run.audit)
        write_sync_report(run.cfg["outDir"], run.audit, AUDIT_AFTER_ALIGN)

def keep_voice_only(run):
    try:
        shutil.copy2(run.trk.cfg.target_wav, Path(run.cfg["outDir"]) / "voice-only.wav")
    except OSError as e:
        print(f"voice-only copy skipped: {e}", file=sys.stderr)

def pitch_variants(run):
    if run.line_pitches:
        n = regenerate_pitched(run.trk.queue_tts, run.line_pitches, run.app_cfg.line_roles, run.cfg["options"]["voice"],
                               Path(run.cfg["outDir"]) / "pitch_cache")
        print(f"pitch variants: {n} lines", file=sys.stderr)

def fit_to_window(run):
    cfg = run.cfg
    if not steady(cfg) and not run.clone:
        n = fit_clips(run.trk.queue_tts, run.line_pitches, getattr(run.app_cfg, "line_roles", {}) or {}, cfg["options"]["voice"],
                      Path(cfg["outDir"]) / "pitch_cache")
        print(f"fitted to their window: {n} lines", file=sys.stderr)

def separation_check(run):
    if separation_lost(run.cfg["options"]["audio"]["separateVocals"], run.trk.cfg.instrument):
        raise RuntimeError("vocal separation failed, so the background music would be lost (see the log above)")

STAGE_HOOKS = {
    "recogn": {"after": [after_recogn]},
    "dubbing": {"before": [no_thai_voice, owner_roles, auto_rate_before_dub, steady_cap], "after": [pitch_variants, fit_to_window]},
    "align": {"after": [audit_align, keep_voice_only]},
    "prepare": {"after": [separation_check]},
}
STAGE_ACTIONS = {"check_clips": check_clips_stage, "voices": voices_run, "trans": translate_stage}

def run_stages(run, report, state):
    """The stages in order, each with its hooks (STAGE_HOOKS) around its action. Stops after Translate when a Khmer
    line has Thai or Chinese letters (run.stop_after becomes "trans"). Driven by a fake task in the tests."""
    for name in stages_to_run(run.auto, run.stop_after):
        state["stage"] = name
        report(name, "start")
        hooks = STAGE_HOOKS.get(name, {})
        for hook in hooks.get("before", ()):
            hook(run)
        STAGE_ACTIONS.get(name, engine_stage)(run, name)
        for hook in hooks.get("after", ()):
            hook(run)
        report(name, "done")
        if name == "trans" and run.thai:
            run.stop_after = "trans"
            break

def run_pipeline(cfg, report, state):
    """Needs the pyVideoTrans environment. `report(stage, status)` prints a JSON line, `state['stage']` tracks the
    stage so an exception can say where it happened."""
    if cfg.get("checkLanguage") is True:
        state["stage"] = "language"
        report("language", "start")
        check_language(cfg["video"], cfg["options"]["recognition"]["sourceLanguage"])
        report("language", "done")
    from videotrans.configure import config

    config.init_run()
    state["scratch"] = config.TEMP_DIR
    inject_keys(config.params)
    inject_local_llm(config.params)
    if needs_local_llm(cfg):
        state["stage"] = "translator"
        check_local_llm(config.params.get("localllm_api", ""), config.params.get("localllm_model", ""))
        from videotrans.translator import _constants as trans_constants
        use_local_llm(config.settings, trans_constants.LLM_CONCERT_DICT, trans_constants.LOCALLLM_INDEX)
    # AI translation sees the whole transcript, so a sentence split across lines or batches is translated whole. In
    # memory only, like the keys (CUSTOMIZATIONS.md).
    config.settings["aitrans_context"] = True
    config.settings["min_speech_duration_ms"] = 1500
    config.settings["uvr_models"] = "UVR-MDX-NET-Inst_HQ_4" if cfg["options"]["audio"].get("hqSeparation") else "spleeter"
    config.settings["max_audio_speed_rate"] = MAX_DUB_SPEEDUP
    # A clip still longer than its slot after that cap made every later line late to the end of the part (pyVideoTrans
    # never takes the time back). catch_up gives a late line less silence after it, so the dub is back on its place at
    # the first gap. In memory only (CUSTOMIZATIONS.md).
    from videotrans.task import _rate
    catch_up.install(_rate)
    # Steady voice: each clip (sped up first when TTS speedup is on) plays on its own line, overlapping the one before
    # by at most overlap.MAX_OVERLAP_MS (instead of pyVideoTrans laying them end to end). In memory only
    # (CUSTOMIZATIONS.md).
    if steady(cfg):
        overlap.install(_rate)
    voice_polish.install(_rate)
    from videotrans.process import vad
    cuts = scene_sync.scene_cuts(cfg["video"], Path(cfg["outDir"]) / "scene_cuts.json") if cfg["options"]["recognition"].get("splitAtCuts") else []
    speech_vad.install(vad, cuts, MAX_GLUE_GAP_MS)
    config.settings["hotwords"] = punctuation_hotwords(cfg["options"]["recognition"], config.settings.get("hotwords"))
    from videotrans.configure.config import ROOT_DIR, app_cfg

    print(f"ROOT_DIR={ROOT_DIR}", file=sys.stderr)  # Must be the pyvideotrans folder
    import cli  # Pyvideotrans/cli.py: we reuse its parameter builders instead of copying its parameter list
    from videotrans.task.taskcfg import TaskCfgVTT
    from videotrans.task.trans_create import TransCreate
    from videotrans.util.gpus import getset_gpu

    app_cfg.exit_soft = False
    app_cfg.exec_mode = "cli"
    app_cfg.current_status = "ing"
    getset_gpu()

    clone = my_voice.reference(cfg["target"]) if uses_my_voice(cfg) else None
    run = Run(cfg, config)
    if clone:
        from videotrans.task import _stage_dubbing
        my_voice.install(_stage_dubbing, clone)
        print(f"my voice: OmniVoice clones {clone['wav']} (role {clone['role']})", file=sys.stderr)
    else:
        from videotrans.task import _stage_dubbing
        from videotrans.tts import _edgetts
        edge_speed.install(_edgetts, _stage_dubbing, lambda: run.line_pitches)
    args = build_args(cfg, clone)
    params = {**cli.build_common_params(args, output_dir=args.output_dir), **cli.build_vtv_params(args)}
    params.update(extra_params(cfg))
    trk = TransCreate(cfg=TaskCfgVTT(**params))
    # Pyvideotrans keeps its big scratch files (wav, novoice.mp4) in pyvideotrans/tmp/<pid>/<id>, outside the job
    # folder, and a stopped run never cleans them. Note where it is so Delete movie can take it along.
    record_scratch_folder(Path(cfg["outDir"]) / "scratch.txt", trk.cfg.cache_folder)

    run.trk, run.app_cfg, run.clone = trk, app_cfg, clone
    trk.do_diarize = False
    run_stages(run, report, state)
    stop_after, missing = run.stop_after, run.missing

    if stop_after == "recogn":
        source_srt = str(trk.cfg.source_sub)
        if not _valid_file(source_srt):
            raise RuntimeError(f"no transcript was written: {source_srt}")
        keep_check_tracks(trk, cfg.get("checkDir"))
        return {"review": True, "target_srt": source_srt, "source_srt": source_srt}
    if stop_after:
        target_srt = str(trk.cfg.target_sub)
        if not _valid_file(target_srt):
            raise RuntimeError(f"no translation was written: {target_srt}")
        keep_check_tracks(trk, cfg.get("checkDir"))
        return {"review": True, "target_srt": target_srt, "source_srt": str(trk.cfg.source_sub)}

    output, target_srt = str(trk.cfg.targetdir_mp4), str(trk.cfg.target_sub)
    if not _valid_file(output):
        raise RuntimeError(f"no output video was written: {output}")
    return {"output": output, "target_srt": target_srt, "missing_clips": missing}

def main(argv):
    real_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr

    def emit(obj):
        real_out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        real_out.flush()

    # An op mps lacks runs on the CPU instead of failing. Set before pyVideoTrans starts its worker pool
    # (process/signelobj.py, spawn): a process only sees the environment it started with. No effect without mps.
    if sys.platform == "darwin":
        os.environ["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"
    state = {"stage": "config"}
    try:
        if len(argv) != 2:
            raise ConfigError("usage: run_episode.py <config.json>")
        config_path = Path(argv[1]).resolve()
        try:
            cfg = validate_config(json.loads(config_path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError) as e:
            raise ConfigError(f"cannot read {config_path}: {e}")
        os.chdir(PYVT_DIR)
        sys.path.insert(0, str(PYVT_DIR))
        result = run_pipeline(cfg, lambda stage, status: emit({"stage": stage, "status": status}), state)
        emit({"ok": True, **result})
        return 0
    except ConfigError as e:
        emit({"ok": False, "error": str(e)})
    except MissingClipsError as e:
        emit({"ok": False, "error": str(e)})
    except LanguageMismatchError as e:
        emit({"ok": False, "error": f"language: {e}", "heard": e.heard})
    except KeyboardInterrupt:
        emit({"ok": False, "error": "interrupted"})
        return 130
    except Exception as e:  # Noqa: BLE001 - every failure must end as one JSON line plus exit code 1
        traceback.print_exc()
        emit({"ok": False, "error": f"{state['stage']}: {e}"})
    finally:
        remove_scratch(state.get("scratch"))
    return 1

if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    try:
        multiprocessing.set_start_method("spawn", force=True)
    except RuntimeError:
        pass
    sys.exit(main(sys.argv))
