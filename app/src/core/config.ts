import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const JOBS_DIR = path.join(ROOT, 'jobs');
export const PYVT_DIR = path.join(ROOT, 'pyvideotrans');
export const FONTS_DIR = path.join(ROOT, 'fonts');
// Finished episodes per movie, as hard links. Mac: ~/Downloads/Khmer Episodes easier to find than ~/Movies; same disk
// as the project, so links stay links). Windows keeps Videos.
export const libraryDirFor = (platform: NodeJS.Platform, home = os.homedir()) => path.join(home, platform === 'win32' ? 'Videos' : 'Downloads', 'Khmer Episodes');
export const LIBRARY_DIR = libraryDirFor(process.platform);
// Where Delete and the scratch sweep move things (never removed). The Mac's Trash; Windows' Recycle Bin is not a
// folder a file can be moved into, so there it is Trash\ in the project, on the same disk as jobs\, emptied by hand.
export const trashDirFor = (platform: NodeJS.Platform, home = os.homedir()) => (platform === 'win32' ? path.join(ROOT, 'Trash') : path.join(home, '.Trash'));
export const TRASH_DIR = trashDirFor(process.platform);
// What opens a folder for the user: Finder on the Mac, Explorer on Windows.
export const openCommand = (platform: NodeJS.Platform) => (platform === 'win32' ? 'explorer' : 'open');
// Optional Netscape cookies file. When present, yt-dlp reads it instead of the browser: no locked cookie database
// while the browser is open (Windows). Export it once with docs/windows/README.md "Cookies".
export const COOKIES_FILE = path.join(ROOT, 'app', 'cookies.txt');
export const SETTINGS_FILE = path.join(ROOT, 'app', 'settings.json');
export const PRESETS_FILE = path.join(ROOT, 'app', 'presets.json');
export const UI_SETTINGS_FILE = path.join(ROOT, 'app', 'settings-ui.json');
export const GLOSSARY_FILE = path.join(ROOT, 'app', 'glossary.txt');
export const KM_STYLE_FILE = path.join(ROOT, 'app', 'km-style.txt');
export const KM_STYLE_ZH_FILE = path.join(ROOT, 'app', 'km-style-zh.txt');
export const styleFileFor = (sourceLanguage: string) => (['zh-cn', 'zh-tw', 'yue', 'auto'].includes(sourceLanguage) ? KM_STYLE_ZH_FILE : KM_STYLE_FILE);
export const MUSIC_DIR = path.join(ROOT, 'app', 'music');
export const LOGO_FILE = path.join(ROOT, 'app', 'logo.png');

export const settings = {
  // Browser yt-dlp reads site logins from (opera, chrome, safari, firefox, edge,): env MT_COOKIES_BROWSER. Empty = no
  // browser cookies (public videos still download). app/cookies.txt, when present, wins over both.
  cookiesBrowser: process.env.MT_COOKIES_BROWSER?.trim() ?? '',
  maxHeight: 1080,
  cutQuality: 80, // H264_videotoolbox -q:v for episode cuts; higher than burn because the burn re-encodes it (20 s test: q65 ≈ 2.4 Mbps, q75 ≈ 4.2, q85 ≈ 9)
  burnQuality: 75,
  findTextMaxMin: 30, // On Windows, subtitle-strip detection is skipped for longer videos (the user places the strip)
  // The translator "local-llm" = Ollama's OpenAI API on this Mac. The model is a first guess until the user's A/B
  // (gemma3:12b / qwen3:14b / gemma3:27b); `ollama pull <model>` once. Not secrets, so not in keys.json.
  localLlm: { url: 'http://localhost:11434/v1', model: 'gemma3:12b' },
};

export const localLlmEnv = (local: { url: string; model: string } = settings.localLlm): Record<string, string> => ({
  MT_LOCALLLM_API: local.url,
  MT_LOCALLLM_MODEL: local.model,
});
