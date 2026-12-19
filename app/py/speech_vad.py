"""Unit 73 Part A: find speech with pyannote's segmentation model instead of Silero.

On a 12 min many-speaker slice Silero caught 87 % of the words Whisper hears and this model 98 % (specs/73, app/tools/vad-bench).
The model is pyVideoTrans's own diarization model (models/onnx/seg_model.onnx), so nothing new is downloaded.
`install` swaps it in for pyVideoTrans's two VADs in memory (CUSTOMIZATIONS.md). The pure parts (segments_from_probs,
split_long) need no libraries; speech_probs needs numpy, scipy and onnxruntime (the pyVideoTrans environment).
"""
from pathlib import Path

import scene_sync

MODEL = Path(__file__).resolve().parents[2] / "pyvideotrans" / "models" / "onnx" / "seg_model.onnx"
THRESHOLD = 0.3
CLOSE_GAP_S = 0.3
MIN_SEG_S = 0.1
SPLIT_BAND = 0.3
WINDOW_S = 10
SAMPLE_RATE = 16000

def require_model():
    """Makes sure MODEL exists, downloading it from pyVideoTrans's own diarization model list (the same source
    diarize.py uses) on a fresh checkout. Needs pyvideotrans on sys.path, which run_episode.main sets."""
    if MODEL.is_file():
        return
    import urllib.request

    errors, part = [], MODEL.with_name(MODEL.name + ".part")
    try:
        from videotrans.configure.constants import BUILTINT_URL_HF, BUILTINT_URL_MS

        urls = [u for u in BUILTINT_URL_HF + BUILTINT_URL_MS if u.split("/")[-1].split("?")[0] == MODEL.name]
        MODEL.parent.mkdir(parents=True, exist_ok=True)
    except Exception as e:  # Noqa: BLE001 - pyvideotrans not importable
        urls, errors = [], [str(e)]
    for url in urls:  # Hugging Face first, then ModelScope: one blocked host must not stop the run
        try:
            urllib.request.urlretrieve(url, part)
            part.rename(MODEL)  # Rename last so a half file is never used
            return
        except Exception as e:  # Noqa: BLE001 - offline, blocked or a bad answer: try the next source
            part.unlink(missing_ok=True)
            errors.append(f"{url.split('/')[2]}: {e}")
    raise RuntimeError(f"the speech detector model is missing and could not be downloaded ({'; '.join(errors) or 'no source listed'}): "
                       f"copy seg_model.onnx into {MODEL.parent}/ before starting the pipeline")

def speech_probs(wav_path):
    """([P(speech) per frame], frames per second) for a 16 kHz wav."""
    import numpy as np
    import onnxruntime as ort
    from scipy.io import wavfile

    require_model()
    rate, data = wavfile.read(wav_path)
    if rate != SAMPLE_RATE:
        raise RuntimeError(f"the speech detector needs 16 kHz audio, got {rate} Hz: {wav_path}")
    if data.ndim > 1:
        data = data.mean(axis=1)
    audio = data.astype(np.float32) / (32768.0 if data.dtype == np.int16 else 1.0)
    sess = ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])
    name, win = sess.get_inputs()[0].name, WINDOW_S * SAMPLE_RATE
    probs, per_window = [], 0
    for i in range(0, len(audio), win):
        chunk = np.pad(audio[i:i + win], (0, max(0, win - len(audio[i:i + win]))))
        out = sess.run(None, {name: chunk[None, None, :]})[0][0]
        p = np.exp(out)
        probs.extend((1 - p[:, 0] / p.sum(axis=1)).tolist())
        per_window = len(out)
    fps = per_window / WINDOW_S
    return probs[:int(len(audio) / SAMPLE_RATE * fps) + 1], fps

def segments_from_probs(probs, fps, threshold=THRESHOLD):
    """[[start_ms, end_ms]] where P(speech) > threshold; pauses under CLOSE_GAP_S closed, blips under MIN_SEG_S dropped."""
    runs, start = [], None
    for i, p in enumerate(probs):
        if p > threshold and start is None:
            start = i / fps
        elif p <= threshold and start is not None:
            runs.append([start, i / fps])
            start = None
    if start is not None:
        runs.append([start, len(probs) / fps])
    closed = []
    for s, e in runs:
        if closed and s - closed[-1][1] < CLOSE_GAP_S:
            closed[-1][1] = e
        else:
            closed.append([s, e])
    return [[int(round(s * 1000)), int(round(e * 1000))] for s, e in closed if e - s >= MIN_SEG_S]

def split_long(segs, probs, fps, max_ms):
    """Cut every segment over max_ms at its quietest frame inside the middle of it, until all fit."""
    out, todo = [], [list(s) for s in reversed(segs)]
    while todo:
        s, e = todo.pop()
        if e - s <= max_ms:
            out.append([s, e])
            continue
        lo, hi = int((s + SPLIT_BAND * (e - s)) / 1000 * fps), int((e - SPLIT_BAND * (e - s)) / 1000 * fps)
        window = probs[lo:hi + 1] or [0]
        cut = int(round((lo + window.index(min(window))) / fps * 1000))
        cut = min(max(cut, s + 1), e - 1)
        todo.extend([[cut, e], [s, cut]])
    return out

def install(vad_module, cuts, max_gap_ms=None):
    """Replaces videotrans.process.vad's get_speech_timestamp and get_speech_timestamp_silero, in memory. recognition/
    _base.py imports them at call time and passes input_wav, min_speech_duration_ms and max_speech_duration_ms. Every
    segment is cut to max_speech_duration_ms, then scene_sync.merge_short does pyVideoTrans's last pass (a short segment
    joins the one before) except across a scene cut or a pause over max_gap_ms. A second call does not wrap twice."""
    require_model()

    def detect(**kw):
        probs, fps = speech_probs(kw["input_wav"])
        max_ms = kw.get("max_speech_duration_ms", 5000)
        segs = split_long(segments_from_probs(probs, fps), probs, fps, max_ms)
        return scene_sync.merge_short(segs, kw.get("min_speech_duration_ms", 3000), max_ms, cuts, max_gap_ms)

    for name in ("get_speech_timestamp", "get_speech_timestamp_silero"):
        setattr(vad_module, name, detect)
