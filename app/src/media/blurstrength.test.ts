import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boxBlur, edgeEnergy, measureBlurStrength, pickStrength, STRENGTHS, strengthOnFrames } from './blurstrength.js';
import { run } from '../core/proc.js';
import { blurRadius, stripPx } from '../render/subtitles.js';

const [W, H] = [360, 640];
const band = { top: 0.8, height: 0.08 };

function frame(seed: number, text: 'bold' | 'thin' | 'none'): Uint8Array {
  const g = new Uint8Array(W * H);
  let r = seed * 7919 + 1;
  const noise = () => ((r = (r * 48271) % 2147483647) % 17) - 8;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = 128 + 30 * Math.sin((x + seed * 13) * 0.11) * Math.cos(y * 0.07) + noise();
  const { y: sy, bh } = stripPx(H, band);
  for (let y = sy + bh / 4; y < sy + (3 * bh) / 4; y++) {
    for (let x = W * 0.2; x < W * 0.8; x++) {
      const i = y * W + Math.round(x);
      const k = Math.round(x) % 24;
      if (text === 'bold') g[i] = k < 4 || k > 19 ? 0 : 255;
      if (text === 'thin' && k === 0) g[i] = Math.min(255, g[i]! + 25);
    }
  }
  return g;
}

test('edgeEnergy: a flat picture has none; a white bar has it only along its edges', () => {
  const flat = new Uint8Array(20 * 20).fill(90);
  assert.equal(edgeEnergy(flat, 20, 0, 0, 20, 20), 0);
  const bar = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y++) for (let x = 8; x < 12; x++) bar[y * 20 + x] = 255;
  assert.equal(edgeEnergy(bar, 20, 2, 0, 4, 20), 0);
  assert.equal(edgeEnergy(bar, 20, 8, 0, 4, 20), 0);
  assert.ok(edgeEnergy(bar, 20, 6, 0, 8, 20) > 100);
});

test('boxBlur: keeps a flat picture and smooths a step', () => {
  assert.deepEqual([...boxBlur(new Uint8Array(12).fill(50), 4, 3, 2)], new Array(12).fill(50));
  const step = boxBlur([0, 0, 0, 0, 255, 255, 255, 255], 8, 1, 1);
  assert.ok(step[3]! > 0 && step[3]! < 255 && step[0] === 0 && step[7] === 255);
});

test('pickStrength: the weakest strength within 1.2× the plain picture on 10 of 12 frames; none → the strongest, tooStrong', () => {
  const ref = new Array(4).fill(new Array(12).fill(10));
  const at = (v: number, misses = 0) => new Array(12).fill(v).map((x, i) => (i < misses ? 99 : x));
  assert.deepEqual(pickStrength([at(30), at(12, 2), at(5), at(1)], ref), { strength: STRENGTHS[1], tooStrong: false });
  assert.deepEqual(pickStrength([at(30), at(12, 3), at(5), at(1)], ref), { strength: STRENGTHS[2], tooStrong: false });
  assert.deepEqual(pickStrength([at(30), at(30), at(30), at(30)], ref), { strength: 0.25, tooStrong: true });
  assert.deepEqual(pickStrength([at(30), at(30), at(30), at(30)], [ref[0], ref[0], [...ref[0]].fill(30), ref[0]]), { strength: STRENGTHS[2], tooStrong: false });
});

test('strengthOnFrames: bold white text needs a stronger blur than thin grey text, and the chosen one hides it', () => {
  const bold = Array.from({ length: 12 }, (_, i) => frame(i, 'bold'));
  const thin = Array.from({ length: 12 }, (_, i) => frame(i, 'thin'));
  const b = strengthOnFrames(bold, W, H, band);
  const t = strengthOnFrames(thin, W, H, band);
  assert.ok(b.strength > t.strength, `bold ${b.strength} should be over thin ${t.strength}`);
  assert.equal(t.tooStrong, false);
  const { y, bh } = stripPx(H, band);
  if (!b.tooStrong) {
    const blur = (g: Uint8Array, top: number) => edgeEnergy(boxBlur(g.subarray(top * W, (top + bh) * W), W, bh, blurRadius(bh, b.strength)), W, 0, 0, W, bh);
    const ok = bold.filter((g) => blur(g, y) <= 1.2 * blur(g, y - bh));
    assert.ok(ok.length >= 10);
  }
});

test('measureBlurStrength on a real clip: reads 12 frames and picks a stronger blur for bold text than for none', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blurstrength-'));
  try {
    const make = async (name: string, boxes: string) => {
      const file = path.join(dir, name);
      const { code } = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=10:duration=3`, '-vf', `noise=alls=20:allf=t${boxes}`, '-pix_fmt', 'yuv420p', file]);
      assert.equal(code, 0);
      return file;
    };
    const y = Math.round(H * 0.82);
    const strokes = Array.from({ length: 10 }, (_, i) => `,drawbox=x=${60 + i * 24}:y=${y}:w=16:h=34:color=white:t=fill,drawbox=x=${57 + i * 24}:y=${y - 3}:w=22:h=40:color=black:t=3`).join('');
    const bold = await measureBlurStrength(await make('bold.mp4', strokes), band, 3);
    const none = await measureBlurStrength(await make('none.mp4', ''), band, 3);
    assert.ok(bold.strength > none.strength, `bold ${bold.strength}, none ${none.strength}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('with a crop the strength is read on the cropped picture, the same as on that picture without bars', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blurstrength-'));
  try {
    const y = Math.round(H * 0.82);
    const strokes = Array.from({ length: 10 }, (_, i) => `,drawbox=x=${60 + i * 24}:y=${y}:w=16:h=34:color=white:t=fill,drawbox=x=${57 + i * 24}:y=${y - 3}:w=22:h=40:color=black:t=3`).join('');
    const plain = path.join(dir, 'plain.mp4');
    const tall = path.join(dir, 'tall.mp4');
    const mk = async (out: string, vf: string) => assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=10:duration=3`, '-vf', vf, '-crf', '12', '-pix_fmt', 'yuv420p', out])).code, 0);
    await mk(plain, `noise=alls=20:allf=t${strokes}`);
    await mk(tall, `noise=alls=20:allf=t${strokes},pad=${W}:${H * 2}:0:${H / 2}`);
    const want = await measureBlurStrength(plain, band, 3);
    const got = await measureBlurStrength(tall, band, 3, { x: 0, y: 0.25, w: 1, h: 0.5 });
    assert.deepEqual(got, want);
    assert.notDeepEqual(await measureBlurStrength(tall, band, 3), want);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
