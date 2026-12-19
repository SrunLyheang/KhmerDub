"""Unit 135: dub in the owner's own cloned voice with pyVideoTrans's built-in OmniVoice engine (Khmer only for now).

The owner puts one short clip of their voice and its exact words in app/voice/ (git-ignored):
  app/voice/km.wav  3-15 s, mono 16-bit WAV, one speaker, no music
  app/voice/km.txt  exactly what is said in the clip

Why the queue is changed instead of a setting: pyVideoTrans runs OmniVoice in a separate process
(tts/_omnivoice.py -> process/omnivoice_tts.py, spawn pool). That process reads reference voices
(`f5tts_role`) from params.json, which our code never reads or writes (architecture invariant 14). The
only thing that crosses into it is the dubbing queue, written to a JSON file. For a line whose role is
"clone", omnivoice_tts.py takes the reference clip and its words from the line itself (it['ref_wav'],
it['ref_text']). So each line of ours is handed over as a "clone" line that points at the owner's clip.
That copy goes to the engine only: the task's own queue keeps our role name. In memory only; no file in
pyvideotrans/ changes (CUSTOMIZATIONS.md).

The role name carries a hash of the clip and its words, and pyVideoTrans's clip cache key includes the role
(task/_stage_dubbing.py `_key`). So a new recording never reuses lines made with the old one.
"""
import hashlib
import wave
from pathlib import Path

ROLE = "my-voice"
TTS_TYPE = 3
TARGETS = ("km",)
VOICE_DIR = (Path(__file__).resolve().parent / ".." / "voice").resolve()
SAMPLE_DIR = VOICE_DIR / "sample"
MIN_S, MAX_S = 3.0, 15.0

class VoiceSetupError(ValueError):
    pass

def roles(target):
    """The extra voice choices for a target: ("my-voice",) for Khmer, nothing for the others."""
    return (ROLE,) if target in TARGETS else ()

def setup_hint(target):
    return (f"put a 3-15 s clip of your voice at {VOICE_DIR / (target + '.wav')} and its exact words in "
            f"{VOICE_DIR / (target + '.txt')} (to try it first with the made-up sample voice: copy both files from "
            f"{SAMPLE_DIR})")

def clip_seconds(path):
    """Length of a PCM WAV. Raises VoiceSetupError for anything the wave module cannot read (mp3, m4a, float WAV)."""
    try:
        with wave.open(str(path), "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, EOFError) as e:
        raise VoiceSetupError(f"{path} is not a plain WAV ({e}): convert it with "
                              f"ffmpeg -i <your file> -ac 1 -ar 24000 -sample_fmt s16 {path}") from e

def reference(target, voice_dir=VOICE_DIR):
    """{"wav", "text", "role"} for the owner's clip. Raises VoiceSetupError with what to do when it is not usable."""
    if target not in TARGETS:
        raise VoiceSetupError(f"your own voice is only set up for Khmer, not {target}")
    voice_dir = Path(voice_dir)
    wav, txt = voice_dir / f"{target}.wav", voice_dir / f"{target}.txt"
    if not wav.is_file() or not txt.is_file():
        raise VoiceSetupError(f"no voice clip yet: {setup_hint(target)}")
    text = " ".join(txt.read_text(encoding="utf-8").split())
    if not text:
        raise VoiceSetupError(f"{txt} is empty: write exactly what is said in {wav.name}")
    seconds = clip_seconds(wav)
    if not MIN_S <= seconds <= MAX_S:
        raise VoiceSetupError(f"{wav} is {seconds:.1f} s long: it must be {MIN_S:.0f}-{MAX_S:.0f} s "
                              f"(trim it with ffmpeg -ss <start> -to <end>)")
    tag = hashlib.md5(wav.read_bytes() + text.encode("utf-8")).hexdigest()[:8]
    return {"wav": str(wav), "text": text, "role": f"{ROLE}-{target}-{tag}"}

def with_reference(queue_tts, ref):
    """A copy of the queue where every line spoken in our role becomes an OmniVoice "clone" line pointing at the
    owner's clip. Other lines are copied unchanged. The filenames stay, so the clips land where the task looks."""
    out = []
    for it in queue_tts or []:
        it = dict(it)
        if it.get("role") == ref["role"]:
            it.update(role="clone", ref_wav=ref["wav"], ref_text=ref["text"])
        out.append(it)
    return out

def install(stage_dubbing, ref):
    """Wraps videotrans.task._stage_dubbing.run_tts (imported there as `run as run_tts`) so the engine gets
    with_reference(queue). Installing twice wraps once."""
    original = getattr(stage_dubbing.run_tts, "_my_voice_original", stage_dubbing.run_tts)

    def run_tts(*, queue_tts=None, **kw):
        return original(queue_tts=with_reference(queue_tts, ref), **kw)

    run_tts._my_voice_original = original
    stage_dubbing.run_tts = run_tts
