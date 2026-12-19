// Tools/quality-report.mjs: the pure parts, then the whole report on synthetic parts made with ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePart } from './make-test-part.mjs';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { burn } from '../app/src/render/subtitles.ts';
import { boxFlags, brightBox, clipCounter, compareRows, condensedAss, isOrphan, overlaps, parseAss, parseEbur128, readability, report, sceneSync, voiceLift } from './quality-report.mjs';

test('parseEbur128 reads the 100 ms frames and the summary', () => {
  const err = '[Parsed_ebur128_0 @ 0x1] t: 0.1  TARGET:-23 LUFS    M: -20.5 S:-120.7     I: -70.0 LUFS\n'
    + '[Parsed_ebur128_0 @ 0x1] t: 0.2  TARGET:-23 LUFS    M:-120.7 S:-120.7\n'
    + '[Parsed_ebur128_0 @ 0x1] Summary:\n  Integrated loudness:\n    I:         -16.3 LUFS\n  Loudness range:\n    LRA:         4.2 LU\n  True peak:\n    Peak:      -0.4 dBFS\n';
  const r = parseEbur128(err);
  assert.deepEqual(r.frames, [{ t: 0.1, M: -20.5 }, { t: 0.2, M: -120.7 }]);
  assert.equal(r.integrated, -16.3);
  assert.equal(r.lra, 4.2);
  assert.equal(r.truePeak, -0.4);
});

test('voiceLift: windows inside lines against windows inside pauses of 1 s or more', () => {
  const cues = [{ start: 0, end: 2 }, { start: 4, end: 6 }];
  const frames = [];
  for (let t = 0.1; t < 6; t += 0.1) frames.push({ t: Math.round(t * 10) / 10, M: (t <= 2 || t >= 4.4) ? -15 : -35 });
  const r = voiceLift(frames, cues);
  assert.equal(r.liftDb, 20);
  assert.ok(r.voiceWindows > 10 && r.gapWindows > 5);
  assert.equal(voiceLift(frames, [{ start: 0, end: 6 }]).liftDb, null);
});

test('clipCounter counts full-scale and hot (>= -1 dBFS) 16-bit samples, also when a sample is split across chunks', () => {
  const c = clipCounter();
  const b = Buffer.alloc(8);
  b.writeInt16LE(32767, 0); b.writeInt16LE(100, 2); b.writeInt16LE(-32768, 4); b.writeInt16LE(-30000, 6);
  c.push(b.subarray(0, 3));
  c.push(b.subarray(3));
  assert.deepEqual(c.result(), { clippedSamples: 2, hotSamples: 3, samples: 4, hotPct: 75 });
});

test('parseAss reads the size, the style and each shown line; condensedAss puts line k at 1 + k/2 s', () => {
  const ass = '[Script Info]\nPlayResX: 360\nPlayResY: 640\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, MarginV\nStyle: Default,Kantumruy Pro,23,77\n\n[Events]\nFormat: Layer, Start, End, Style, Text\n'
    + 'Dialogue: 0,0:00:01.50,0:00:03.00,Default,ក\\Nខ\n'
    + 'Dialogue: 0,0:01:00.00,0:01:02.00,Default,{\\an5\\pos(180,560)}គ\n';
  const a = parseAss(ass);
  assert.equal(a.W, 360);
  assert.equal(a.fontSize, 23);
  assert.equal(a.marginV, 77);
  assert.deepEqual(a.events.map((e) => [e.start, e.end, e.lines, e.pos]), [[1.5, 3, ['ក', 'ខ'], null], [60, 62, ['គ'], { x: 180, y: 560 }]]);
  const c = condensedAss(ass, a.events);
  assert.match(c, /Dialogue: 0,0:00:00\.80,0:00:01\.20,Default,ក\\Nខ/);
  assert.match(c, /Dialogue: 0,0:00:01\.30,0:00:01\.70,Default,\{\\an5\\pos\(180,560\)\}គ/);
});

test('brightBox finds the text pixels; boxFlags marks the safe area and the vertical-video UI zone', () => {
  const W = 10, H = 20, f = Buffer.alloc(W * H);
  assert.equal(brightBox(f, W, H), null);
  f[5 * W + 3] = 255; f[7 * W + 6] = 200;
  assert.deepEqual(brightBox(f, W, H), { x1: 3, x2: 6, y1: 5, y2: 7 });
  assert.deepEqual(boxFlags({ x1: 100, x2: 900, y1: 1200, y2: 1300 }, 1000, 1800), []);
  assert.deepEqual(boxFlags({ x1: 10, x2: 900, y1: 1200, y2: 1300 }, 1000, 1800), ['OUTSIDE-SAFE-AREA']);
  assert.deepEqual(boxFlags({ x1: 100, x2: 900, y1: 1500, y2: 1600 }, 1000, 1900), ['UNDER-PLATFORM-UI']);
  assert.deepEqual(boxFlags({ x1: 100, x2: 1800, y1: 900, y2: 950 }, 1920, 1080), []);
});

test('overlaps counts lines shown at the same time, in any order, ignoring 10 ms touches', () => {
  assert.equal(overlaps([{ start: 2, end: 4 }, { start: 0.5, end: 3 }, { start: 4, end: 5 }]), 1);
  assert.equal(overlaps([{ start: 0, end: 2.005 }, { start: 2, end: 3 }]), 0);
});

test('compareRows: every number of two reports side by side, changed ones marked', () => {
  const a = { part: 'a', audio: { integratedLufs: -30.5, hotSamples: 0 }, subtitles: { orphans: 2, size: '1080x1920' }, sync: { cuts: 1 } };
  const b = { part: 'b', audio: { integratedLufs: -14, hotSamples: 0 }, subtitles: { orphans: 0, size: '1080x1920' }, sync: { cuts: 1 } };
  assert.deepEqual(compareRows(a, b), [
    ['audio.integratedLufs', -30.5, -14, true],
    ['audio.hotSamples', 0, 0, false],
    ['subtitles.orphans', 2, 0, true],
    ['subtitles.size', '1080x1920', '1080x1920', false],
    ['sync.cuts', 1, 1, false],
  ]);
  assert.deepEqual(compareRows({ audio: { x: 1 } }, { audio: {} }), [['audio.x', 1, null, true]]);
});

test('isOrphan, readability and sceneSync', () => {
  assert.equal(isOrphan(['ខ្ញុំបានរង់ចាំអ្នកយូរណាស់ហើយ', 'ទេ']), true);
  assert.equal(isOrphan(['ខ្ញុំបានរង់ចាំ', 'អ្នកយូរណាស់ហើយ']), false);
  assert.equal(isOrphan(['ក']), false);
  const r = readability([{ start: 0, end: 1, text: 'សួស្តី' }]);
  assert.equal(r[0].cps, 2);
  const s = sceneSync([{ start: 0, end: 3 }, { start: 4, end: 6 }, { start: 7, end: 8 }], [0.5, 2.5, 7.05]);
  assert.deepEqual(s, { cuts: 3, spansCut: 1, startsJustBeforeCut: 1 });
});

test('report on a synthetic part: louder music shrinks the voice lift; a too-loud mix clips', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'qr-test-'));
  try {
    const quiet = await report(makePart(path.join(dir, 'a'), { music: 0.02 }));
    const loud = await report(makePart(path.join(dir, 'b'), { music: 0.2 }));
    assert.ok(quiet.audio.voiceLiftDb > loud.audio.voiceLiftDb + 10, `${quiet.audio.voiceLiftDb} vs ${loud.audio.voiceLiftDb}`);
    assert.equal(quiet.audio.hotSamples, 0);
    assert.ok(quiet.audio.integratedLufs < -5 && quiet.audio.integratedLufs > -30);
    assert.equal(quiet.subtitles.lines, 3);
    assert.equal(quiet.subtitles.measured, 3);
    assert.equal(quiet.subtitles.outsideSafe, 0);
    assert.equal(quiet.subtitles.underPlatformUi, 3);
    assert.equal(quiet.sync.cuts, 1);
    assert.equal(quiet.sync.spansCut, 1);
    const hot = await report(makePart(path.join(dir, 'c'), { voice: 1.6, music: 0.05 }));
    assert.ok(hot.audio.hotSamples > 1000, String(hot.audio.hotSamples));
    assert.ok(hot.audio.truePeakDb > -1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('letter contrast (unit 49): on a bright picture with Blur, the glow makes the Khmer letters stand out more; glow layers are not counted as lines', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'qr-glow-'));
  try {
    const src = path.join(dir, 'white.mp4');
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xf0f0f0:s=360x640:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    assert.equal(r.status, 0, String(r.stderr));
    const part = async (name, glow) => {
      const out = path.join(dir, name, 'out', 'ep01');
      mkdirSync(out, { recursive: true });
      writeFileSync(path.join(out, 'km.srt'), '1\n00:00:00,500 --> 00:00:02,500\nសួស្តី! តើអ្នកសុខសប្បាយជាទេ?\n\n2\n00:00:03,000 --> 00:00:05,000\nយើងទៅផ្ទះវិញ។\n');
      await burn(src, path.join(out, 'km.srt'), path.join(out, 'ep01.mp4'), { style: 'outline', position: 'bottom', hide: 'blur', band: { top: 0.8, height: 0.06 }, ...(glow ? { glow: true } : {}) });
      return (await report(out)).subtitles;
    };
    const plain = await part('plain', false);
    const glow = await part('glow', true);
    assert.deepEqual([plain.shown, glow.shown, glow.overlapsShown], [2, 2, 0]);
    assert.equal(plain.contrastCues, 2);
    assert.equal(glow.contrastCues, 2);
    assert.ok(glow.letterContrast > plain.letterContrast + 20, `glow ${glow.letterContrast} vs plain ${plain.letterContrast}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
