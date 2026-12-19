# Finds text in still frames with Windows' built-in OCR (Windows.Media.Ocr), the Windows twin of find-text.swift. Run
# by app/src/media/findtext.ts on Windows: powershell -NoProfile -ExecutionPolicy Bypass -File app\tools\find-text.ps1
# <frame.jpg>. Prints one JSON line per image, the same shape as find-text.swift: {"file", "boxes": [{"text", "x",
# "y", "w", "h", "conf"}]}, boxes as fractions of the image, y measured from the top. Windows OCR gives no confidence,
# so conf is 1. Needs Windows PowerShell 5.1 (built into Windows 10/11; PowerShell 7 cannot load the Windows OCR
# classes). Exit 3 with NO_CHINESE_OCR on stderr: the Chinese OCR language is not installed. Installing it needs an
# admin PowerShell (the user runs it, see docs/windows/README.md): Add-WindowsCapability -Online -Name
# "Language.OCR~~~zh-CN~0.0.1.0"
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Files)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
  Select-Object -First 1
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}

function EngineFor([string[]]$tags) {
  foreach ($tag in $tags) {
    $lang = New-Object Windows.Globalization.Language $tag
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) { return [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }
  }
  return $null
}
$chinese = EngineFor @('zh-Hans-CN', 'zh-CN', 'zh-Hans', 'zh-Hant-TW', 'zh-TW', 'zh-Hant')
if ($null -eq $chinese) {
  [Console]::Error.WriteLine('NO_CHINESE_OCR: the Chinese OCR language is not installed on this PC')
  exit 3
}
$engines = @($chinese)
$english = EngineFor @('en-US', 'en-GB', 'en')
if ($null -ne $english) { $engines += $english }

$cjkGap = '(?<=\p{IsCJKUnifiedIdeographs})\s+(?=\p{IsCJKUnifiedIdeographs})' # Windows OCR spaces out Chinese characters
$r4 = { param($v) [math]::Round([double]$v, 4) }

foreach ($file in $Files) {
  try {
    $full = (Resolve-Path -LiteralPath $file).Path
    $storage = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
    $stream = Await ($storage.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $W = [double]$bitmap.PixelWidth
      $H = [double]$bitmap.PixelHeight
      $boxes = New-Object System.Collections.ArrayList
      foreach ($engine in $engines) {
        $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        foreach ($line in $result.Lines) {
          if ($line.Words.Count -eq 0) { continue }
          $left = [double]::MaxValue; $top = [double]::MaxValue; $right = 0.0; $bottom = 0.0
          foreach ($word in $line.Words) {
            $r = $word.BoundingRect
            $left = [math]::Min($left, $r.X); $top = [math]::Min($top, $r.Y)
            $right = [math]::Max($right, $r.X + $r.Width); $bottom = [math]::Max($bottom, $r.Y + $r.Height)
          }
          $null = $boxes.Add([ordered]@{
            text = ($line.Text -replace $cjkGap, '')
            x    = & $r4 ($left / $W)
            y    = & $r4 ($top / $H)
            w    = & $r4 (($right - $left) / $W)
            h    = & $r4 (($bottom - $top) / $H)
            conf = 1
          })
        }
      }
    } finally {
      $stream.Dispose()
    }
  } catch {
    [Console]::Error.WriteLine("${file}: $($_.Exception.Message)")
    exit 1
  }
  $frame = [ordered]@{ file = $file; boxes = @($boxes) }
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $frame -Compress -Depth 4))
}
