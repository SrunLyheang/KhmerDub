import { existsSync } from 'node:fs';
import path from 'node:path';
import { assCanShape } from '../render/subtitles.js';
import { PYVT_DIR } from './config.js';
import { savedKey } from './keys.js';
import { run } from './proc.js';

export interface Check {
  name: string;
  check: () => Promise<string>;
}

export async function runChecks(checks: readonly Check[], log: (line: string) => void = console.log): Promise<number> {
  let problems = 0;
  for (const { name, check } of checks) {
    try {
      log(`ok    ${name}: ${await check()}`);
    } catch (error) {
      problems++;
      log(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (problems) {
    log(`${problems} problem(s). Fix them in order, then run doctor again.`);
    return 1;
  }
  log('All good. Start with: npm run serve');
  return 0;
}

async function firstLine(cmd: string, args: string[], fix: string, cwd?: string): Promise<string> {
  let first: string | undefined;
  const result = await run(cmd, args, { cwd, onStdoutLine: line => { first ??= line; } }).catch(() => {
    throw new Error(`not found. ${fix}`);
  });
  if (result.code !== 0) throw new Error(`${result.stderrTail.at(-1) || 'not found'}. ${fix}`);
  return first ?? '';
}

export function doctorSetup(platform: NodeJS.Platform = process.platform) {
  const windows = platform === 'win32';
  return {
    ffmpeg: windows ? 'Put ffmpeg 8.1 on PATH' : 'Run brew install ffmpeg',
    ytdlp: windows ? 'Run winget install yt-dlp.yt-dlp' : 'Run brew install yt-dlp',
    python: windows ? 'Scripts/python.exe' : 'bin/python',
  };
}

const setup = doctorSetup();

export const CHECKS: Check[] = [
  {
    name: 'Node',
    check: async () => {
      const version = process.versions.node;
      if (parseInt(version, 10) < 26) throw new Error('Node 26 or newer is needed');
      return version;
    },
  },
  { name: 'ffmpeg', check: () => firstLine('ffmpeg', ['-hide_banner', '-version'], setup.ffmpeg) },
  {
    name: 'ffmpeg Khmer shaping',
    check: async () => {
      if (!await assCanShape()) throw new Error('Install ffmpeg with libass + harfbuzz. Otherwise Khmer would draw wrong.');
      return 'complex shaping available';
    },
  },
  { name: 'ffprobe', check: () => firstLine('ffprobe', ['-hide_banner', '-version'], 'Install ffmpeg. ffprobe comes with it.') },
  { name: 'yt-dlp', check: () => firstLine('yt-dlp', ['--version'], setup.ytdlp) },
  { name: 'uv', check: () => firstLine('uv', ['--version'], 'Install uv from https://docs.astral.sh/uv/') },
  {
    name: 'pyVideoTrans environment',
    check: async () => {
      const fix = 'Redo README "Getting started" step 1.';
      if (!existsSync(path.join(PYVT_DIR, '.venv', setup.python))) throw new Error(`Missing pyvideotrans/.venv/${setup.python}. ${fix}`);
      // Syncing here would try to rebuild pynini on macOS.
      return firstLine('uv', ['run', '--no-sync', 'python', '-c',
        'import sys, torch, videotrans; print("Python", sys.version.split()[0], "torch", torch.__version__)',
      ], fix, PYVT_DIR);
    },
  },
  {
    name: 'DeepSeek key',
    check: async () => {
      if (!savedKey('deepseek')) throw new Error('Add it in Settings → Keys or set DEEPSEEK_API_KEY.');
      return 'configured';
    },
  },
];
