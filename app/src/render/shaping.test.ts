// Khmer is burned with ffmpeg's `ass` filter and shaping=complex, never `subtitles=` (audit 1, C2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONTS_DIR } from '../core/config.js';
import { ffFilterPath } from '../media/ffpath.js';
import { assCanShape, assFilter, buildAss, burn, helpHasShaping, previewFrame } from './subtitles.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const KHMER = 'ខ្ញុំមិនដែលភ្លេចអ្នកទេ';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shaping-'));

test('assFilter: the ass filter, the fonts folder and the complex shaper', () => {
  assert.equal(assFilter('a.ass'), `ass=a.ass:fontsdir=${ffFilterPath(FONTS_DIR)}:shaping=complex`);
});

test('no source file burns with the subtitles filter', () => {
  const files: string[] = [];
  const walk = (dir: string, ext: RegExp) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, ext);
      else if (ext.test(e.name) && !/\.test\.(ts|mjs)$/.test(e.name)) files.push(p);
    }
  };
  walk(path.join(ROOT, 'app', 'src'), /\.ts$/);
  walk(path.join(ROOT, 'tools'), /\.mjs$/);
  assert.ok(files.length > 20);
  for (const f of files) {
    const bad = fs.readFileSync(f, 'utf8').split('\n').filter((l) => /subtitles=/.test(l));
    assert.deepEqual(bad.map((l) => l.trim().slice(0, 80)), [], `${path.relative(ROOT, f)} still uses the subtitles filter`);
  }
});

test('burn() and previewFrame() hand ffmpeg the ass filter with shaping=complex', { skip: process.platform === 'win32' && 'needs a shell-script ffmpeg' }, async () => {
  const dir = tmp();
  const realFfmpeg = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim();
  const clip = path.join(dir, 'in.mp4');
  execFileSync(realFfmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=270x480:d=1:r=10', '-pix_fmt', 'yuv420p', clip]);
  const srt = path.join(dir, 'in.srt');
  fs.writeFileSync(srt, `1\n00:00:00,100 --> 00:00:00,900\n${KHMER}\n`);
  // A fake ffmpeg that logs its arguments and fails, except for `-h` (the shaping check), which goes to the real one.
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(dir, 'args.log');
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/sh\ncase " $* " in *" -h "*) exec "${realFfmpeg}" "$@";; esac\nprintf '%s\\n' "$*" >> "${log}"\nexit 1\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    await assert.rejects(burn(clip, srt, path.join(dir, 'out.mp4')), /ffmpeg burn failed/);
    await assert.rejects(previewFrame(clip, path.join(dir, 'p.jpg'), 0, { style: 'outline', position: 'bottom' }), /ffmpeg preview failed/);
  } finally {
    process.env.PATH = oldPath;
  }
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.match(c, /ass=[^ ]*:fontsdir=[^ ]*:shaping=complex/);
    assert.doesNotMatch(c, /subtitles=/);
  }
});

test('helpHasShaping reads the text of ffmpeg -h filter=ass', () => {
  const withIt = 'ass AVOptions:\n   fontsdir          <string>     ..FV....... set the directory containing the fonts to read\n   shaping           <int>        ..FV....... set shaping engine (from -1 to 1) (default auto)\n     complex         1            ..FV.......\n';
  const without = 'subtitles AVOptions:\n   filename          <string>     ..FV....... set the filename of file to read\n   fontsdir          <string>     ..FV....... set the directory containing the fonts to read\n';
  assert.equal(helpHasShaping(withIt), true);
  assert.equal(helpHasShaping(without), false);
  assert.equal(helpHasShaping(''), false);
});

test('this ffmpeg can shape Khmer', async () => {
  assert.equal(await assCanShape(), true);
});

const W = 1080;
const H = 1920;
const grey = (args: string[], vf: string, cwd?: string) => execFileSync('ffmpeg', ['-v', 'error', ...args, '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-'], { cwd, maxBuffer: 1 << 28 });

function inkMask(raw: Uint8Array, w: number): { mask: Uint8Array; w: number; h: number } {
  const rows = raw.length / w;
  let x0 = w, x1 = -1, y0 = rows, y1 = -1;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i]! > 100) {
      const x = i % w, y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const mask = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) mask[y * bw + x] = raw[(y0 + y) * w + x0 + x]! > 100 ? 1 : 0;
  return { mask, w: bw, h: bh };
}

function iou(ref: ReturnType<typeof inkMask>, got: ReturnType<typeof inkMask>): number {
  let inter = 0, union = 0;
  for (let y = 0; y < ref.h; y++) {
    for (let x = 0; x < ref.w; x++) {
      const r = ref.mask[y * ref.w + x]!;
      const g = got.mask[Math.min(got.h - 1, Math.floor((y * got.h) / ref.h)) * got.w + Math.min(got.w - 1, Math.floor((x * got.w) / ref.w))]!;
      inter += r & g;
      union += r | g;
    }
  }
  return inter / union;
}

const samples = fs.readFileSync(path.join(ROOT, 'tools', 'khmer-ref', 'samples.txt'), 'utf8').split('\n').filter((l) => l.trim());

function renderIou(i: number, filter: (ass: string) => string): number {
  const dir = tmp();
  const ass = buildAss([{ startMs: 0, endMs: 5000, text: samples[i]! }], W, H).replace(/(Style: Default,[^\n]*?),1,\d+,\d+,2,/, '$1,1,0,0,2,');
  assert.match(ass, /,1,0,0,2,/);
  fs.writeFileSync(path.join(dir, 'c.ass'), ass);
  const raw = grey(['-f', 'lavfi', '-i', `color=black:s=${W}x${H}:d=1:r=1`], `${filter('c.ass')},format=gray`, dir);
  const refPng = path.join(ROOT, 'tools', 'khmer-ref', `ref-${i + 1}.png`);
  const refDims = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', refPng], { encoding: 'utf8' }).trim();
  const refRaw = grey(['-i', refPng], 'format=gray');
  return iou(inkMask(refRaw, Number(refDims)), inkMask(raw, W));
}

for (let i = 0; i < samples.length; i++) {
  test(`sample line ${i + 1} matches the HarfBuzz reference with shaping=complex (and not with simple)`, () => {
    const good = renderIou(i, assFilter);
    const bad = renderIou(i, (a) => assFilter(a).replace('shaping=complex', 'shaping=simple'));
    console.log(`sample ${i + 1}: complex IoU ${good.toFixed(3)}, simple IoU ${bad.toFixed(3)}`);
    assert.ok(good >= 0.6, `complex IoU ${good}`);
    assert.ok(bad < 0.3, `simple IoU ${bad} (the test must be able to fail)`);
  });
}

test('previewFrame with no text leaves the picture without the Khmer sample line', async () => {
  const dir = tmp();
  const clip = path.join(dir, 'in.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=270x480:d=1:r=10', '-pix_fmt', 'yuv420p', clip]);
  const look = { style: 'outline', position: 'bottom' } as const;
  await previewFrame(clip, path.join(dir, 'with.jpg'), 0, look);
  await previewFrame(clip, path.join(dir, 'without.jpg'), 0, look, false);
  assert.ok(fs.statSync(path.join(dir, 'with.jpg')).size > fs.statSync(path.join(dir, 'without.jpg')).size);
});
