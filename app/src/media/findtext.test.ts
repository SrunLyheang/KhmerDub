import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bandFromBoxes, findText, NO_CHINESE_OCR_MESSAGE, parseVisionLine, skipsDetection, type FrameBoxes, type TextBox } from './findtext.js';

const line = (text: string, y: number, h = 0.04, w = 0.5): TextBox => ({ text, x: 0.5 - w / 2, y, w, h });
const frames = (inFrames: number[], make: () => TextBox[]): FrameBoxes[] =>
  Array.from({ length: 12 }, (_, i) => (inFrames.includes(i) ? make() : []));

test('a centred row in 8 of 12 frames: a strip around it with 1.5 % padding', () => {
  const got = bandFromBoxes(frames([0, 1, 2, 4, 5, 7, 9, 11], () => [line('你好世界', 0.8)]));
  assert.deepEqual(got, { top: 0.785, height: 0.07, frames: 8 });
});

test('a Chinese row with an English row 2 % below it: one strip covering both', () => {
  const got = bandFromBoxes(frames([0, 1, 2, 3, 4, 5], () => [line('你好世界', 0.7), line('Hello world', 0.76)]));
  assert.deepEqual(got, { top: 0.685, height: 0.13, frames: 6 });
});

test('a sign at the left edge in 10 frames is ignored; so are boxes without real text', () => {
  const sign = (): TextBox[] => [{ text: '招牌文字', x: 0.02, y: 0.3, w: 0.2, h: 0.05 }, line('12', 0.5), line('…', 0.6)];
  assert.equal(bandFromBoxes(frames([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], sign)), null);
});

test('a centred row in only 2 frames: null', () => {
  assert.equal(bandFromBoxes(frames([3, 8], () => [line('你好世界', 0.8)])), null);
});

test('a row at the very bottom is clamped inside the picture', () => {
  const got = bandFromBoxes(frames([0, 1, 2, 3], () => [line('你好世界', 0.95, 0.05)]))!;
  assert.ok(got.top + got.height <= 1 && got.height >= 0.03, JSON.stringify(got));
  assert.deepEqual(got, { top: 0.92, height: 0.08, frames: 4 });
});

test('the row seen in most frames wins over a far-away row', () => {
  const got = bandFromBoxes([
    ...frames([0, 1, 2, 3, 4, 5, 6], () => [line('字幕一行', 0.8)]).slice(0, 7),
    ...Array.from({ length: 5 }, () => [line('TITLE CARD', 0.1)]),
  ]);
  assert.deepEqual(got, { top: 0.785, height: 0.07, frames: 7 });
});

test('findText removes its frames folder afterwards, also when no frame can be read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findtext-'));
  fs.writeFileSync(path.join(dir, 'source.mp4'), 'not a video');
  await assert.rejects(findText(dir, 60, async () => []), /could not read frames/);
  assert.equal(fs.existsSync(path.join(dir, 'findtext')), false);
});

// Windows OCR (find-text.ps1) prints the same lines as Apple Vision (find-text.swift).
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'findtext');
const linesOf = (name: string) => fs.readFileSync(path.join(FIX, name), 'utf8').trim().split('\n');
const near = (a: TextBox[], b: TextBox[]) =>
  a.length === b.length && a.every((x, i) => x.text === b[i]!.text && (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(x[k] - b[i]![k]) < 1e-4));

test('parseVisionLine: a find-text.ps1 sample gives the same boxes as a find-text.swift sample', () => {
  const swift = linesOf('swift.jsonl').map(parseVisionLine);
  const ps1 = linesOf('ps1.jsonl').map(parseVisionLine);
  assert.equal(swift.length, 2);
  assert.ok(swift.every((boxes, i) => near(boxes, ps1[i]!)), JSON.stringify({ swift, ps1 }));
  assert.deepEqual(Object.keys(ps1[0]![0]!), ['text', 'x', 'y', 'w', 'h']);
  const twelve = (l: TextBox[][]) => Array.from({ length: 12 }, () => l[0]!);
  assert.deepEqual(bandFromBoxes(twelve(ps1)), bandFromBoxes(twelve(swift)));
});

test('parseVisionLine: a line that is not JSON, or a bad box, is a failure', () => {
  assert.throws(() => parseVisionLine('WARNING: something'), /not JSON/);
  assert.throws(() => parseVisionLine('{"file":"a"}'), /without boxes/);
  assert.throws(() => parseVisionLine('{"boxes":[{"text":"a","x":"0.1","y":0,"w":0,"h":0}]}'), /bad box/);
});

test('skipsDetection: on Windows a video over findTextMaxMin (30 min) is skipped; the Mac never skips', () => {
  assert.equal(skipsDetection(31 * 60, 'win32'), true);
  assert.equal(skipsDetection(30 * 60, 'win32'), false);
  assert.equal(skipsDetection(3 * 3600, 'darwin'), false);
});

test('findText on Windows: a long video goes straight to manual without reading a frame', async () => {
  let called = false;
  const got = await findText('/does/not/exist', 45 * 60, async () => ((called = true), []), 'win32');
  assert.equal(got, null);
  assert.equal(called, false);
});

test('the missing Chinese OCR message says how to install it and that the strip can be set by hand', () => {
  assert.match(NO_CHINESE_OCR_MESSAGE, /by hand/);
  assert.match(NO_CHINESE_OCR_MESSAGE, /Add-WindowsCapability -Online -Name "Language\.OCR~~~zh-CN~0\.0\.1\.0"/);
});
