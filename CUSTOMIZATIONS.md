# Customizations

What this app depends on inside pyVideoTrans, and what it changes around it.

## pyVideoTrans: unmodified, pinned to v4.15

- Upstream: https://github.com/jianchang512/pyvideotrans, v4.15, commit `f9f35d102a2bd7393285eee1e3eaaa69744dab11`.
- Vendored into `pyvideotrans/` with **no code changes**. If one is ever needed, log it here (file, section, why).
- GPL-3.0 (`pyvideotrans/LICENSE`); this repo is GPL-3.0 as a result.
- Not in git: `.venv/`, `models/`, `logs/`, `tmp/`, `videotrans/cfg.json`, `params.json` (can hold API keys), `ass.json`.
  A fresh clone rebuilds the environment (see `README.md`) and downloads models on first use.

**Do not update pyVideoTrans without re-testing.** The runner (`app/py/run_episode.py`) is not the official CLI: it
repeats the CLI's stage calls and patches internals in memory. To upgrade: update on a branch, run a 60 s clip in
both voice modes, and re-check every dependency below.

## What the runner relies on

**Pipeline**
- `cli.py`: `build_common_params`, `build_vtv_params` (the runner adds `video_autorate`, which the latter drops), and the
  `cli.main` preamble (`config.init_run()`, `app_cfg.exec_mode = 'cli'`, `gpus.getset_gpu()`).
- `TransCreate(cfg=TaskCfgVTT(**params))` and its stages in order:
  `prepare, recogn, diariz, trans, dubbing, align, recogn2pass, assembling, task_done`.
- Output names from `target_language_code`: `<out>/<code>.srt`, `<code>.m4a`; `trk.cfg` paths `target_sub`,
  `source_sub`, `vocal`, `instrument`, `source_wav`.
- `trk.queue_tts` items (`filename`, `text`, `line`, `role`, `start_time`, `end_time`, `source_duration`).
- `help_srt.get_subtitle_from_srt` / `get_srt_from_list` and item assignment on `SrtItem`.
- `trk.do_diarize = True` writes `speaker.json` (one `"spkN"` per source line).
- `TaskCfgVTT.embed_bgm = False` leaves `<code>.m4a` as the voice alone; the app mixes the film's own background
  (`vocal.wav` / `instrument.wav`, copied to the work folder after separation).
- With CUDA available (Windows), `cuda=True` is kept by `build_*_params`; on the Mac it is dropped.

**Models**
- Recognition: FunASR `Fun-ASR-Nano-2512`; on macOS FunASR runs on `mps` only during `recogn`, with CPU fallback.
- Vocal separation: `UVR-MDX-NET-Inst_HQ_4` (downloaded on first use).
- Speech detection: `models/onnx/seg_model.onnx`; a missing file stops the run with a plain message.
- Speaker voice prints: the 3D-Speaker ERes2Net ONNX model pyVideoTrans already downloads.

## In-memory changes (no file in `pyvideotrans/` is edited)

All of these apply only inside the runner's own process.

**Settings and keys**
- API keys (`deepseek_key`, `chatgpt_key`, `gemini_key`, ...) and the local LLM address/model go into `params` in
  memory; only the GUI calls `params.save()`, so they never reach `params.json`.
- `settings` overrides: `aitrans_context = True` (whole transcript as context), `min_speech_duration_ms = 1500`,
  `uvr_models = UVR-MDX-NET-Inst_HQ_4`, `max_audio_speed_rate` (capped dub speed-up), punctuation `hotwords` for
  English faster-whisper, `llm_ai_type` for the local translator.
- Engine ids and model names are copied into `RECOGN_TYPE` / `MODEL_NAME` / `TRANSLATE_TYPE`; re-check after updates.

**Translation**
- `app/glossary.txt` is copied to `videotrans/glossary.txt`, which pyVideoTrans adds to every AI translator prompt.
- `translator._base.get_prompt` is wrapped to append `app/km-style.txt` (or `km-style-zh.txt` for Chinese sources);
  `BaseTrans._get_key` gets a hash of that text so the translation cache refreshes when it changes.
- A bad key / no balance (`StopTask` from `_openaicompat.py`) becomes a plain message.

**Timing and sync**
- `vad.get_speech_timestamp(_silero)` are replaced (`speech_vad.install`) by a detector on `seg_model.onnx` that does
  not glue short lines across long pauses or scene cuts.
- `SpeedRate._concat_audio_aligned` is replaced (`catch_up`) so one long clip no longer makes every later line late.
- Steady voice mode replaces `SpeedRate._run_no_rate_change_mode` and `_concat_audio_aligned` (`overlap`) so each clip
  starts on its own line, overlapping the previous one briefly.

**Voice**
- `voice_polish`: rubberband in `--fine` (R3) mode for speed changes, then an EQ + compressor on the finished voice.
- `edge_speed`: Edge clips are converted while others download; failures are logged without text or URLs.
- My voice: OmniVoice (`tts_type 3`) with `app/voice/km.wav` / `km.txt` as the clone reference (model ~3 GB, CC-BY-NC).
- Pitch variants and slow-clip fixes are remade with `edge_tts.Communicate` over the engine's clip files.

## Settings files (git-ignored, set in the pyVideoTrans GUI)

| File | Setting | Note |
| --- | --- | --- |
| `videotrans/cfg.json` | `edgetts_max_concurrent_tasks` | Left at 10 (pyVideoTrans rewrites hand edits) |
| `videotrans/cfg.json` | `cuda_com_type` | Mac: `default` (int8 is slower on Apple Silicon). Older NVIDIA cards: `int8` |
| `.venv` (older NVIDIA cards) | `torch` / `torchaudio` 2.7.1 | cu126 build installed by hand, see `docs/windows/README.md` |

Subtitle styling in pyVideoTrans (`ass.json`, `cjk_len`) is unused: the app burns subtitles itself.

## Outside pyVideoTrans

- The app burns Khmer with ffmpeg's `ass` filter and `shaping=complex`; ffmpeg must have it
  (`ffmpeg -hide_banner -h filter=ass | grep shaping`).
- On Windows the runner sets `PYTHONUTF8=1`; pynini comes as a ready wheel there (no openfst build).
