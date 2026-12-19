# KhmerDub

**English** · [ភាសាខ្មែរ](README.km.md)

**Turn Chinese dramas into Khmer episodes.** Paste a video link or choose a local file. KhmerDub splits the video into episodes, adds a Khmer voice-over and burns Khmer subtitles into each one.

KhmerDub runs on your Mac or Windows PC. You don’t need a KhmerDub account or a database.

[Set up with AI](#set-it-up-with-an-ai-assistant) · [Manual setup](#getting-started) · [Results](#results) · [☕ Buy me a coffee](#buy-me-a-coffee)

⭐ Like KhmerDub? [Star the repo on GitHub](https://github.com/SrunLyheang/KhmerDub) to help others find it.

## Results

I used KhmerDub to make videos for my channels. Here’s what each platform reported.

| Platform                            |            Views | Other metrics                             |
| ----------------------------------- | ---------------: | ----------------------------------------- |
| [TikTok](docs/media/tiktok.jpg)     | 16.8M post views | 1M likes and 8.8K comments in 60 days     |
| [Facebook](docs/media/facebook.jpg) |       1.2M views | 751K viewers and 289,059 one-minute views |
| [YouTube](docs/media/youtube.jpg)   |      42.9K views | 3.7K hours of watch time                  |

<details>
<summary>See all three analytics screenshots</summary>

<table>
  <tr>
    <td width="48%" valign="top">
      <img src="docs/media/facebook.jpg" alt="Facebook views, engagement and audience breakdown">
    </td>
    <td width="52%" valign="top">
      <img src="docs/media/tiktok.jpg" alt="TikTok post views, profile views, likes and comments from October 19 to December 17">
      <img src="docs/media/youtube.jpg" alt="YouTube views and watch time from November 20 to December 17">
    </td>
  </tr>
</table>

</details>

The dashboards cover different periods. Your results may vary.

## Costs and what's optional

- DeepSeek is the only paid key needed for the default setup. Translation costs a fraction of a cent per episode.
- Zernio is optional. You only need it for scheduled posting.
- Edge TTS, local speech recognition and the included music options are free. Other online providers may charge separately.
- The first run downloads several GB of models.

## How it works

```
YouTube link
  → download (yt-dlp, up to 1080p)
  → cut into episodes at silences (never mid-sentence)
  → for each episode:
      Chinese speech recognition → Khmer translation (DeepSeek)
      → Khmer dubbing (Edge TTS) → mix with background music
      → burn Khmer subtitles
  → finished episodes, one mp4 each
```

Progress for every episode (pending, running with its stage, done, failed with the reason) shows live in a local web page. If a run fails or is interrupted, rerun the same link: finished episodes are skipped and cached stages are reused.

## Features

- **Episode length you choose.** Presets from 3–5 to 20–30 minutes, or a custom range. The default is 10–20 minutes. Cuts land in silence. A scene-change cut is the last resort and is logged as a warning.
- **Khmer dub and subtitles.** FunASR or faster-whisper for recognition. DeepSeek for translation. Edge TTS Khmer voices, with a different voice per speaker (guessed by gender from pitch). Subtitles break only at Khmer word boundaries, with at most two lines.
- **Music.** Keep the original background music, add one track of your own, or let the AI pick a track per scene by mood.
- **Picture effects (all optional).** Flip, 9:16 blur-fill, colour grades, punch-in, vignette, cinema bars, and more.
- **Queue and uploads.** Queue several links or local video files. They run one after another without you.
- **Library.** Finished parts are hard-linked into `~/Downloads/Khmer Episodes/<title>/`.
- **Part editor.** Fix a line's text or timing, split and delete pieces, add text on the picture, then burn the part again.
- **Clips and posting texts.** Cliffhanger teaser clips for TikTok and Facebook. Per-platform post texts written by DeepSeek. Optional scheduled posting to Facebook and TikTok through Zernio.

## Stack

| Layer                       | Technology                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Orchestrator and web server | Node 26 + TypeScript, plain `node:http` with Server-Sent Events                                                     |
| Web page                    | Preact 10, bundled by esbuild                                                                                       |
| Engine                      | [pyVideoTrans](https://github.com/jianchang512/pyvideotrans) v4.15, vendored in `pyvideotrans/` and kept unmodified |
| Episode runner              | Python 3.10 (`app/py/run_episode.py`)                                                                               |
| Media                       | ffmpeg (with libass and harfbuzz), yt-dlp                                                                           |
| Translation                 | DeepSeek (default), free and local alternatives                                                                     |
| Storage                     | Files only, in `jobs/<videoId>/`                                                                                    |

## Set it up with an AI assistant

Open Codex, Claude Code, Cursor or another coding agent with terminal access in an empty folder or your existing project. **Paste this once and let it run.** You can skip the manual setup below.

Installation can take a while. Keep the agent open and approve any system prompts. If you need a [DeepSeek key](https://platform.deepseek.com/api_keys), enter it in the app when it opens. The first movie downloads several GB of models.

```text
Install and launch KhmerDub on this computer. Run the commands for me.
Keep going through long installs and recoverable errors. Only pause for required
permissions, a password I must enter locally, or a blocker you cannot resolve.

1. Detect my OS, CPU, RAM and, on Windows, NVIDIA GPU. Use this project if present.
   Otherwise install Git if needed and clone https://github.com/SrunLyheang/KhmerDub.git
   into a new KhmerDub folder. Never overwrite an existing project.
2. Read README.md and AGENTS.md. Follow the manual setup for my platform, skipping
   the AI prompt and any clone steps. On Windows use docs/windows/README.md, including
   the GPU-specific PyTorch instructions and CUDA check. Use the actual project path.
   Flag hardware below the recommendations, but don't stop for low RAM alone.
3. Install missing prerequisites and refresh PATH as needed. Reuse a working Python
   environment. For a new environment, run only the one-time setup commands for my
   platform. Never edit pyvideotrans/ source files. Inside it always use
   `uv run --no-sync` after setup. Never run a plain `uv run` or resync a working environment.
4. In app/, run `npm ci`, then `npx tsx src/cli.ts doctor`. Read every FAIL even if
   doctor exits with code 1. Fix setup problems and recheck. A missing DeepSeek key
   is expected on first launch. Continue without it. Never request keys in chat,
   print secrets, read keys.json or cookies.txt, or start a paid job.
5. Start `npm run serve` from app/ in the background unless this app is already running.
   Wait for http://127.0.0.1:3000/ to serve the KhmerDub page. Verify the
   page loads and leave the server running. Do not stop unrelated processes.
6. Open the app in my browser. If the key is missing, open
   http://127.0.0.1:3000/#settings/keys and tell me to add my DeepSeek key and press
   Test. Otherwise open http://127.0.0.1:3000/ and tell me how to start my first movie.
   Give me the link and the restart command. Report any unresolved issue honestly.
```

## Requirements

### Hardware

These are recommended starting points for local speech recognition and 1080p video. We haven't benchmarked the minimum hardware.

| Platform | Recommended CPU | Recommended RAM | Graphics |
| --- | --- | --- | --- |
| macOS | Apple M1 or newer | 16 GB unified memory | Built-in Apple GPU |
| Windows 10/11 | 64-bit Intel or AMD, 4 or more cores | 16 GB system RAM | NVIDIA GPU with CUDA |

For long movies or larger local models, aim for **32 GB of RAM**. If memory is tight, try a short clip first and choose the 3–5 minute episode preset.

### Software

- Node 26 or newer
- Python 3.10
- [uv](https://docs.astral.sh/uv/)
- ffmpeg
- yt-dlp
- git
- libsndfile
- a DeepSeek API key

On macOS, run `brew install node ffmpeg uv python@3.10 yt-dlp git libsndfile`. On Windows, see [Windows](#windows).

## Getting started

### 1. Clone and set up the pyVideoTrans environment (once)

On Windows, follow the [Windows setup guide](docs/windows/README.md) instead.

On macOS, run these commands in Terminal. If you already have the project, open its folder and skip the first two lines. The last install builds `pynini` against Homebrew’s OpenFst.

```bash
git clone https://github.com/SrunLyheang/KhmerDub.git
cd KhmerDub
brew install openfst
cd pyvideotrans
uv sync --frozen --no-install-package pynini && \
  CPPFLAGS="-I$(brew --prefix openfst)/include" CXXFLAGS="-std=c++17" LDFLAGS="-L$(brew --prefix openfst)/lib" \
  uv pip install pynini==2.1.7
cd ..
```

After that, inside `pyvideotrans/` always use `uv run --no-sync ...`. A plain `uv run` or `uv sync` tries to rebuild `pynini` and fails. (On Windows see [docs/windows/README.md](docs/windows/README.md).)

### 2. Start the app

```bash
cd app
npm ci
npm run serve
```

Open <http://127.0.0.1:3000>. The page listens on `127.0.0.1` only. Stop it with Ctrl-C. A running job is interrupted and can be resumed.

**API keys.** Add your [DeepSeek key](https://platform.deepseek.com/api_keys) in Settings → Keys. You can also set `DEEPSEEK_API_KEY` before starting the server. A key saved in the page takes priority. A Zernio key is only needed for scheduled posting. Keys are saved to `app/keys.json`, which is git-ignored: never commit it.

**Your logo.** Upload a PNG in Settings → Logo to put it in a corner of every part and on the covers. It is saved as `app/logo.png` (git-ignored).

#### Site logins for downloads

Set `MT_COOKIES_BROWSER` (`chrome`, `safari`, `firefox`, `edge`, `opera`, ...) so yt-dlp reads that browser's logins for YouTube, Bilibili and Douyin, or put a Netscape cookies file at `app/cookies.txt` (git-ignored, wins over the browser). With neither, public videos still download. Login-only ones fail with a hint.

### 3. Check your setup

Open a second terminal in `app/` and run

```bash
npx tsx src/cli.ts doctor
```

Fix every `FAIL` line in order and run doctor again. Doctor checks that a DeepSeek key is present. Use Test in Settings → Keys to verify a saved key. Once all checks pass, paste a YouTube link into the page, pick an episode length and voice, and press Start.

**First run.** Models download on first use (several GB into `pyvideotrans/models/`). Don't start a second run while one is downloading.

## Windows

The Windows setup is meant for a PC that runs translation overnight and posts around the clock.

Install the tools in PowerShell:

```powershell
winget install --id Git.Git
winget install --id OpenJS.NodeJS
winget install --id Python.Python.3.10
winget install --id astral-sh.uv
winget install --id yt-dlp.yt-dlp
```

Then install your NVIDIA driver, and set up the CUDA build of PyTorch in the `pyvideotrans` environment. Start the app with `npm run serve` from `app\`, the same as on the Mac.

What is different on Windows:

- **GPU encoding.** ffmpeg uses `h264_nvenc` and falls back to libx264 if it fails. Use **ffmpeg 8.1**: newer builds need NVIDIA driver 610+, which some older cards never get.
- **Speech recognition and dubbing** use CUDA when `torch.cuda.is_available()`.
- **Subtitle-strip detection** uses Windows OCR (`app/tools/find-text.ps1`) in place of Apple Vision. Install the Chinese OCR language pack.
- **Unattended running.** `npx tsx src/cli.ts serve --resume-queue` restarts the queue after a reboot (run it from Task Scheduler).
- **Paths.** The library is `~/Videos/Khmer Episodes`. Deleted files go to a `Trash\` folder inside the project.
- **Mac-only.** Desktop notifications.

The full step-by-step guide, including the PyTorch install and a checklist, is in [docs/windows/README.md](docs/windows/README.md).

## Commands

Run from `app/`:

```bash
npm run serve                                  # build the page and start the server
npm run build                                  # build the page into dist/web/
npm run dev                                    # rebuild on save and start the server
npm run check                                  # type check + tests
npx tsx src/cli.ts doctor                      # check your setup
npx tsx src/cli.ts run "<youtube url>"         # process a whole video from the terminal
npx tsx src/cli.ts run-job <videoId>           # resume a job
npx tsx src/cli.ts show <videoId>              # show a job's progress
```

## Project layout

| Path            | What it holds                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `app/src/`      | The orchestrator, in feature folders: core, source, plan, render, media, translate, music, library, posting, server |
| `app/web/`      | The web page (Preact + TypeScript)                                                                                  |
| `app/py/`       | The Python runner, the only Python we write                                                                         |
| `pyvideotrans/` | The engine (read-only for us)                                                                                       |
| `tools/`        | Standalone checks and reports (subtitle templates, sync and quality reports)                                        |
| `docs/windows/` | Windows setup guide                                                                                                 |
| `jobs/`         | Runtime data, one folder per video (git-ignored)                                                                    |

Working on the code (or pointing an AI agent at it): read [AGENTS.md](AGENTS.md). What the runner depends on inside pyVideoTrans (and why it is pinned to v4.15) is in [CUSTOMIZATIONS.md](CUSTOMIZATIONS.md).

## Scope

In scope: Chinese to Khmer (English as a second target), films with spoken dialogue, local use by one person.

Out of scope: accounts, hosting and multi-user access. It also doesn't remove burned-in Chinese text with OCR, and it doesn't check source-footage licensing.

### Disclaimer

This tool ships with no content. You must have the rights to every video you download, translate or post. You're responsible for following each site's terms and copyright law. The authors aren't responsible for how you use the tool.

## Troubleshooting

- **Downloads suddenly fail, “Unsupported URL” or “Unable to extract”.** Sites change often. Update yt-dlp first. Run `brew upgrade yt-dlp` on macOS, `winget upgrade yt-dlp.yt-dlp` on Windows or `yt-dlp -U` for the standalone binary.
- **“Sign in to confirm you're not a bot”, “login required” or Douyin or Bilibili fails.** Log in to the site in your browser first. Set `MT_COOKIES_BROWSER` to that browser or export your cookies to `app/cookies.txt`. See [Site logins for downloads](#site-logins-for-downloads).
- **Windows says “could not copy Chrome cookie database”.** Close the browser or use `app/cookies.txt` instead.
- **Still failing?** Run `yt-dlp -v "<url>"` by itself. If that fails too, check [yt-dlp's GitHub issues](https://github.com/yt-dlp/yt-dlp/issues). Report the problem there instead of here.

## Known limits

- Only tested on Apple Silicon Macs and one Windows PC with an NVIDIA card. Intel Macs and Linux are untested.
- On Windows the page still says "Finder" and "this Mac" in a few places; the buttons open Explorer.
- Doctor checks the default DeepSeek setup. If you choose another translator, features such as AI captions still need DeepSeek.

## Buy me a coffee

If KhmerDub saved you time, you can buy me a coffee. Scan the KHQR code with your banking app. Thanks for your support!

<a href="docs/media/donate.jpg"><img src="docs/media/donate.jpg" width="280" alt="Scan this KHQR code to buy me a coffee"></a>

## License

GPL-3.0, see [LICENSE](LICENSE). The bundled engine in `pyvideotrans/` is GPL-3.0 too (`pyvideotrans/LICENSE`).

## Credits

Built on [pyVideoTrans](https://github.com/jianchang512/pyvideotrans) by jianchang512. Khmer subtitle font: [Kantumruy Pro](https://fonts.google.com/specimen/Kantumruy+Pro) (SIL Open Font License).
