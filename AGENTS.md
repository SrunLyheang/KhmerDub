# AGENTS.md

Everything a coding agent needs to work on this repo. Humans: start with [README.md](README.md).

## What this is

KhmerDub is a local, single-user tool that turns a video link (YouTube, Bilibili, Douyin, TikTok, ...) or a local file of a Chinese
drama into Khmer episodes: Khmer voice-over plus burned-in Khmer subtitles. A Node + TypeScript server drives a
Python runner, which drives the vendored engine [pyVideoTrans](https://github.com/jianchang512/pyvideotrans) v4.15.
No accounts, no database, no hosting. State is files under `jobs/`.

```
link/file -> download (yt-dlp) -> plan episode cuts at silences -> cut (ffmpeg)
  -> per episode: Python runner -> pyVideoTrans stages (recognise, translate, dub, align)
  -> Node burns Khmer subtitles (ffmpeg ass filter) -> out/epNN/epNN.mp4 -> library folder
```

## Layout

| Path                    | What it holds                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `app/src/cli.ts`        | Entry point for every command (`serve`, `run`, `run-job`, `show`, ...)                       |
| `app/src/core/`         | Config and paths, atomic writes, the one-job lock, child processes, `progress.json`, keys   |
| `app/src/source/`       | Getting video in: yt-dlp, supported sites, uploads, local import, saved links               |
| `app/src/plan/`         | Episode planning: silence-based cuts, story cuts, cutting                                    |
| `app/src/render/`       | Per-episode pipeline: orchestrator, runner bridge, options, subtitles (ASS), part editor     |
| `app/src/media/`        | ffmpeg/ffprobe helpers: encoder choice, crop and text detection, loudness, silence           |
| `app/src/translate/`    | DeepSeek calls, translation check, re-translate one line, voice clip                         |
| `app/src/music/`        | Background music: user tracks, moods, AI music plan, free-music download                     |
| `app/src/library/`      | Finished parts: library folder, copies, trims, Shorts, clips, covers                         |
| `app/src/posting/`      | Posting through Zernio, schedule, captions, analytics, the AI advisor and agent              |
| `app/src/server/`       | HTTP server (`node:http` + SSE), movie lifecycle, queue, notifications, web contract         |
| `app/src/testing/`      | Test helpers (fake programs, test parts). `app/src/fixtures/` holds test data                |
| `app/web/`              | The page: Preact + TypeScript, bundled by esbuild into `app/dist/web/`                       |
| `app/py/`               | The Python runner `run_episode.py` and its helpers, with `test_*.py`                         |
| `app/tools/`            | OCR helpers (`find-text.swift` on macOS, `find-text.ps1` on Windows), sync findings report   |
| `tools/`                | Standalone checks: subtitle templates against HarfBuzz references, quality and sync reports  |
| `pyvideotrans/`         | The engine. Read-only. See `CUSTOMIZATIONS.md` for what we depend on inside it               |
| `fonts/`                | Fonts used by the page and burn                                                              |
| `jobs/`                 | Runtime data, one folder per video (git-ignored)                                             |

Web page layout (`app/web/src/`): `api/` (all requests), `state/` (stores), `logic/` (pure rules, tested),
`ui/` (shared components), `views/` (screens), `styles/` (tokens and CSS).

Tests sit next to the code they test (`x.ts` + `x.test.ts`).

## Setup

macOS (Apple Silicon) is the main platform; Windows 10/11 with an NVIDIA GPU is supported
([docs/windows/README.md](docs/windows/README.md)). Needs Node 26, Python 3.10, uv, ffmpeg with libass + harfbuzz,
yt-dlp, libsndfile. pyVideoTrans environment setup is in the README.

When importing this folder into a new Git repository, run
`git add -f -- pyvideotrans/videotrans/styles/no-remove.mp4` from the project root after `git add .`.
The engine's nested ignore rules exclude this hardware encoder test clip. Never force-add the entire engine folder.

## Commands

From `app/`:

```bash
npm run serve        # build the page, start the server on http://127.0.0.1:3000
npm run build        # build the page into app/dist/web/
npm run dev          # rebuild the page on save
npm run typecheck    # tsc for the server and the page
npm test             # node:test over src/, web/src/ and ../tools/*.test.mjs
npm run check        # typecheck + test: run before you finish
npx tsx src/cli.ts doctor           # check your setup
npx tsx src/cli.ts run "<url>"      # whole video from the terminal
npx tsx src/cli.ts run-job <videoId>
npx tsx src/cli.ts show <videoId>
```

Python runner tests, from `app/py/`, with the engine's environment:

```bash
../../pyvideotrans/.venv/bin/python -m unittest discover -p 'test_*.py'
```

## Hard rules

1. **Never modify `pyvideotrans/`.** If a change seems needed, work around it in `app/py/run_episode.py` and record
   the dependency in `CUSTOMIZATIONS.md`.
2. **Inside `pyvideotrans/` always `uv run --no-sync`.** Plain `uv run` / `uv sync` rebuilds `pynini` and fails on
   macOS (and reinstalls the wrong PyTorch build on older NVIDIA cards).
3. **One pyVideoTrans job at a time.** New work is queued (`jobs/queue.json`). Never start a second run while a model
   is downloading.
4. **Keys are never printed, logged or committed.** They live in `app/keys.json` (git-ignored, mode 0600) or the
   env vars `DEEPSEEK_API_KEY`, `ZERNIO_API_KEY`, `ZERNIO_API_KEY_2`. Our code never reads pyVideoTrans's
   `params.json` or `cfg.json`. `app/cookies.txt` holds site logins: git-ignored, never shared.
5. **Server listens on `127.0.0.1` only** and refuses wrong Host headers and cross-site requests.
6. **HTTP handlers never run the pipeline.** They start it as a separate process, stream progress, or read state.
7. **`progress.json` is written atomically** (temp file, then rename) after every status change. Nothing under
   `jobs/` is deleted automatically; Delete moves to the Trash.
8. **Runner stdout is JSON lines only.** Everything else goes to stderr. Exit 0 only after `{"ok":true,...}`.
9. **Child processes:** `spawn` with an argument array. Never `exec`, never a shell string. URLs are one argument.
10. **Khmer text:** never cut by character count. Line breaks use `Intl.Segmenter('km')`; max 2 lines per cue.
    Burn only through `assFilter()` in `render/subtitles.ts` (ffmpeg `ass` with `shaping=complex`), never
    `subtitles=`, which draws Khmer wrong.
11. **No Thai letters in Khmer output.** Guards in the runner, the translation check and the burn stop a part that has
    them. Do not weaken them.
12. **Windows differences are gated** on `process.platform === 'win32'` (or a `platform` parameter defaulting to it),
    with a test pinning the macOS behaviour.

## Code conventions

- TypeScript strict with `noUncheckedIndexedAccess`. No `any`; `unknown` plus validation at the edges.
- Relative imports end in `.js` (NodeNext). Statuses are string-literal unions.
- Pure logic (planning, SRT/ASS building, parsing) is separate from code that spawns processes or touches files, so
  it is testable alone. Files marked pure have no Node imports because the page imports them too
  (`render/optionRules.ts`, `source/sources.ts`, `posting/platforms.ts`, `posting/captionText.ts`).
- ffmpeg arguments are built by hand as arrays. No wrapper libraries; add no dependency for what a few lines do.
- Errors carry the stage and the reason. Never swallow one.
- Page: Preact function components and hooks; requests only through `api/client.ts`; colours only from
  `styles/tokens.css`; no `innerHTML`. `api/types.ts` changes only to match the server, and
  `server/web-contract.ts` must compile.
- Comments explain why (a limit, a platform quirk, an engine quirk), not what. A `ponytail:` comment marks a
  deliberate shortcut and names its ceiling.
- Python only in `app/py/`.

## Configuration

| What                    | Where                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| Paths, quality, limits  | `app/src/core/config.ts` (`settings`)                                                     |
| Browser for site logins | env `MT_COOKIES_BROWSER` (`chrome`, `safari`, ...) or `app/cookies.txt`                    |
| Glossary                | `app/glossary.txt` (`Chinese=Khmer` per line); add a line when a term is mistranslated    |
| Translation style       | `app/km-style.txt`, `app/km-style-zh.txt`                                                 |
| Subtitle presets        | `app/presets.json`, templates in `render/templates.ts`                                    |
| Engine dependencies     | `CUSTOMIZATIONS.md`                                                                       |

## Before you finish a change

1. `npm run check` in `app/` (and the Python tests if you touched `app/py/`).
2. A change to burning or subtitles: check a vertical (9:16) and a landscape frame.
3. A Windows-only change: a test that pins the macOS behaviour.
4. Update `README.md` / this file if commands, layout or rules changed.
