import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildAss, parseSrt, splitIntoCues } from '../app/src/render/subtitles.ts';
import { ffFilterPath } from '../app/src/media/ffpath.ts'; // Fontsdir inside -vf: a Windows path (C:\.) must be escaped

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.join(TOOLS, '..', 'fonts');

export const DEFAULT_CUES = [
  [0.5, 2.5, 'សួស្តី! តើអ្នកសុខសប្បាយជាទេ?'],
  [3.0, 5.4, 'ខ្ញុំបានរង់ចាំអ្នកយូរណាស់ហើយ។ ខ្ញុំបានរង់ចាំអ្នកយូរណាស់ហើយ។'],
  [6.5, 9.0, 'យើងទៅផ្ទះវិញ។'],
];

const srtTime = (s) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 3.6e6)).padStart(2, '0')}:${String(Math.floor(ms / 6e4) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1e3) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };

function ff(args, cwd) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

export function makePart(root, { W = 360, H = 640, voice = 0.3, music = 0.05, cues = DEFAULT_CUES, dur = 10, cut = 5, burn = true } = {}) {
  const dir = path.join(root, 'out', 'ep01');
  mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(root, 'work', 'ep01'), { recursive: true });
  const srt = cues.map(([a, b, t], i) => `${i + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${t}\n`).join('\n');
  writeFileSync(path.join(dir, 'km.srt'), srt);
  const on = cues.map(([a, b]) => `between(t,${a},${b})`).join('+');
  const raw = path.join(root, 'raw.mp4');
  ff([
    '-f', 'lavfi', '-i', `testsrc=size=${W}x${H}:rate=25:duration=${cut}`,
    '-f', 'lavfi', '-i', `smptebars=size=${W}x${H}:rate=25:duration=${dur - cut}`,
    '-f', 'lavfi', '-i', `aevalsrc='${voice}*sin(2*PI*220*t)*(${on})':s=48000:d=${dur}`,
    '-f', 'lavfi', '-i', `anoisesrc=c=pink:a=${music}:r=48000:d=${dur}`,
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a]amix=inputs=2:normalize=0[a]',
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', raw,
  ]);
  writeFileSync(path.join(dir, 'ep01.ass'), buildAss(parseSrt(srt).flatMap((c) => splitIntoCues(c, W, H)), W, H));
  ff(['-i', raw, ...(burn ? ['-vf', `ass=ep01.ass:fontsdir=${ffFilterPath(FONTS_DIR)}:shaping=complex`] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'copy', path.join(dir, 'ep01.mp4')], dir);
  return dir;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
  const [W, H] = opt('--size', '360x640').split('x').map(Number);
  console.log(makePart(path.resolve(args[0] ?? 'test-part'), { W, H, voice: Number(opt('--voice', 0.3)), music: Number(opt('--music', 0.05)) }));
}
