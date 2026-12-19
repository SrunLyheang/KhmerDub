# Running KhmerDub on Windows

Windows 10/11 with an NVIDIA GPU works well as a machine that translates overnight. The Mac stays the main platform:
every Windows difference in the code only switches on when it runs on Windows.

Commands below are for **PowerShell** unless they say otherwise. "Admin PowerShell" = right-click PowerShell → Run as
administrator.

## 1. Install the tools

```powershell
winget install --id Git.Git
winget install --id OpenJS.NodeJS          # Node 26
winget install --id Python.Python.3.10
winget install --id astral-sh.uv
winget install --id yt-dlp.yt-dlp           # also brings its own (nightly) ffmpeg; see below
```

If a name is not found, `winget search <name>` shows the current id. Also install the latest NVIDIA **Studio** or
**Game Ready** driver from nvidia.com. Close and reopen PowerShell so the new programs are on the PATH.

**Older NVIDIA cards (GTX 10xx / Pascal and older): use ffmpeg 8.1, not newer.** ffmpeg 9.x and the nightlies (the one
yt-dlp's winget package installs, and `Gyan.FFmpeg`) need NVIDIA driver 610+. Pascal cards stop at the 580 driver
series, so with those builds every GPU encode falls back to libx264 on the CPU (the server log says
`nvenc encode failed ... Required: 13.1 Found: 13.0`) and a burn takes about twice as long. Newer cards can skip this.
To install the BtbN 8.1 build and put it first on the user PATH:

```powershell
$dst = "$env:LOCALAPPDATA\ffmpeg-nvenc\bin"
curl.exe -L -o "$env:TEMP\ff81.zip" https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-gpl-8.1.zip
Expand-Archive "$env:TEMP\ff81.zip" "$env:TEMP\ff81" -Force
New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item "$env:TEMP\ff81\*\bin\*" $dst -Force
[Environment]::SetEnvironmentVariable('Path', "$dst;" + [Environment]::GetEnvironmentVariable('Path','User'), 'User')
```

Reopen PowerShell; `(Get-Command ffmpeg).Source` must be that folder. Check the card's encoder works (exit 0, no
`Driver does not support` line):

```powershell
ffmpeg -hide_banner -v error -f lavfi -i testsrc=size=1080x1920 -t 2 -pix_fmt yuv420p -c:v h264_nvenc -f null -
```

Check ffmpeg can shape Khmer. It must print a line with `shaping`:

```powershell
ffmpeg -hide_banner -h filter=ass | Select-String shaping
```

## 2. Get the project onto an SSD

Use a short path on an SSD, not inside OneDrive (examples below use `C:\KhmerDub`).

```powershell
git config --global core.longpaths true
git clone -c core.autocrlf=false https://github.com/SrunLyheang/KhmerDub.git C:\KhmerDub
```

`core.autocrlf=false` keeps every file byte-for-byte.

## 3. pyVideoTrans environment with the right PyTorch

pyVideoTrans's own settings install PyTorch's CUDA 12.8 build on Windows. That build has no code for Pascal cards
(sm_61). On those cards, make the environment without PyTorch, then install the CUDA 12.6 build by hand:

```powershell
cd C:\KhmerDub\pyvideotrans
uv sync --frozen --no-install-package torch --no-install-package torchaudio
uv pip install torch==2.7.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu126
```

On a newer card a plain `uv sync --frozen` once is fine. On Windows pynini comes as a ready wheel, so the Mac's openfst
workaround is not needed.

From now on **always `uv run --no-sync`** in `pyvideotrans\`. A plain `uv run` or `uv sync` would reinstall the 12.8
build.

Check the card works (expect `True`, your GPU's name, and `16777216.0` on the last line):

```powershell
uv run --no-sync python -c "import torch; print(torch.__version__, torch.cuda.is_available(), torch.cuda.get_device_name(0)); print(torch.cuda.get_arch_list()); a = torch.ones(256, 256, device='cuda'); print((a @ a).sum().item())"
```

The arch list may show `sm_60` rather than `sm_61`. That is fine: code built for 6.0 runs on a 6.1 card. The
multiplication on the last line is the real proof. If it fails with "no kernel image is available", use the CUDA 11.8
build instead (`.../whl/cu118`).

The runner asks pyVideoTrans for CUDA, and pyVideoTrans uses it only when the line above says `True`.

**faster-whisper precision on older cards.** Open the GUI (`uv run --no-sync sp.py`) → settings → advanced →
`cuda_com_type`: set **int8** (float32 if int8 gives an error). float16 is slow on Pascal cards.

## 4. The app

```powershell
cd C:\KhmerDub\app
npm ci
npm test
```

Two tests are Mac/Linux only (a shell-script ffmpeg, a real signal) and show as skipped on Windows.

Start it with `npm run serve`, then open http://127.0.0.1:3000.

**Keys:** type your DeepSeek key (and optional Zernio key) in the page (Settings → Keys). They stay on this PC.

In a second PowerShell window, run `npx tsx src/cli.ts doctor` from `C:\KhmerDub\app`. Fix each `FAIL` and run it again.

**First run:** one short test link. Let the models (Fun-ASR-Nano, UVR) finish downloading before you add anything
else (never start a second run while a model downloads). While recognition runs, `nvidia-smi` in another window
should show a `python` process using the card.

## 5. Chinese text recognition for the subtitle strip

The strip finder uses Windows' own OCR. It needs the Chinese OCR language, installed once in an **admin PowerShell**:

```powershell
Add-WindowsCapability -Online -Name "Language.OCR~~~zh-CN~0.0.1.0"
```

Without it, "Find the strip" says so and you place the strip by hand. On Windows the finder also gives up after 60 s,
and skips videos longer than 30 minutes (`findTextMaxMin` in `app/src/core/config.ts`): place the strip by hand there too.

## 6. Running unattended

From `app\`, `npm run build` once, then `npx tsx src/cli.ts serve --resume-queue` starts the server and, after a
restart, continues the job that was running from its last finished part, then the rest of the queue. Run that from
Task Scheduler at boot if you want the PC to work on its own, and set the power plan so it does not sleep while plugged
in.

**Before the first unattended night:** render one short part with Look & sound → Keep the background music on, while
you watch. It downloads the vocal separation model (`UVR-MDX-NET-Inst_HQ_4.onnx`) once; a failed download fails the
part, which would stop an overnight queue. Separation runs on the CPU on Windows and is slower than on the Mac.

**Scheduled posts:** a post already handed to Zernio goes out on time even while the PC is off (Zernio holds posts up
to 7 days ahead). A post still waiting on the PC whose time passed while it was off is **not** posted late: it shows as
failed, "Its time passed before it could be sent (was the app closed?). Pick a new time."

## Things that work differently on Windows

- **Stop** ends the whole job at once (`taskkill /T`), so the GPU is free within seconds. The part stays resumable.
- **Notifications** are Mac-only. Settings says so; check Home instead.
- **Delete** moves things to `Trash\` inside the project (the Recycle Bin is not a folder the app can move into).
  Empty it by hand to get the space back.
- **The library** is `Videos\Khmer Episodes` in your user folder (the Mac: `Downloads/Khmer Episodes`).
- **Page wording** still says "Show in Finder" and "this Mac". The buttons work (they open Explorer).
- **Encoding** uses the GPU (`h264_nvenc`). If an nvenc encode fails, that file is made again with libx264, and if
  that works the server uses libx264 until it is restarted.

## Browser cookies for downloads

yt-dlp reads site logins from the browser named in the `MT_COOKIES_BROWSER` environment variable (`chrome`, `edge`,
`firefox`, `opera`, ...; none when unset). On Windows, Chromium browsers lock their cookie file while
open, so a download can fail with "Could not copy Chrome cookie database". The fix is a cookies file: when
`app\cookies.txt` exists, yt-dlp reads it instead of the browser.

**Make it once (and again when downloads start asking you to sign in):**

1. In your browser, log in to YouTube, Bilibili and Douyin.
2. Quit the browser completely (also from the tray icon near the clock).
3. In PowerShell (replace `opera` with your browser):

   ```powershell
   yt-dlp --cookies-from-browser opera --cookies C:\KhmerDub\app\cookies.txt --skip-download --print title https://youtu.be/7gRzMhutSHE
   ```

   It prints the video's title and writes `app\cookies.txt`.

The file holds your logins for every site in that browser: it stays out of git (`.gitignore`); never share it. Delete
it to go back to reading the browser directly.
