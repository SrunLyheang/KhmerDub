import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../core/proc.js';
import { checkCuts, checkSpeeds } from './partEdit.js';
import { BREATH_MS, findPauses, MAX_PAUSE_SPEED, MIN_PAUSE_MS, MIN_PAUSE_SPEED, parseSilences, pauseCuts, pauseSpeeds, SPEED_TARGET_MS } from './pauses.js';

test('parseSilences: pairs start/end in ms; a silence open at the end runs to the end', () => {
  const err = [
    '[silencedetect @ 0x1] silence_start: 1.002',
    '[silencedetect @ 0x1] silence_end: 3.5 | silence_duration: 2.498',
    '[silencedetect @ 0x1] silence_start: 9.25',
  ].join('\n');
  assert.deepEqual(parseSilences(err, 10000), [{ start: 1002, end: 3500 }, { start: 9250, end: 10000 }]);
  assert.deepEqual(parseSilences('', 10000), []);
});

test('pauseCuts: only pauses of 800 ms or more, 250 ms kept at each end, and it passes checkCuts', () => {
  const cuts = pauseCuts([{ start: 0, end: 1000 }, { start: 2000, end: 2700 }, { start: 4000, end: 6000 }, { start: 9000, end: 10000 }], 10000);
  assert.deepEqual(cuts, [
    { start: BREATH_MS, end: 1000 - BREATH_MS },
    { start: 4000 + BREATH_MS, end: 6000 - BREATH_MS },
    { start: 9000 + BREATH_MS, end: 10000 - BREATH_MS },
  ]);
  assert.deepEqual(checkCuts(cuts, 10000), cuts);
  assert.ok(MIN_PAUSE_MS === 800 && BREATH_MS === 250);
});

test('pauseCuts: at most 200 (the longest), and none when too little would stay', () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ start: i * 2000, end: i * 2000 + 900 + (i % 5) * 100 }));
  const cuts = pauseCuts(many, 250 * 2000);
  assert.equal(cuts.length, 200);
  assert.ok(cuts.every((c) => c.end - c.start >= 1000 - 2 * BREATH_MS));
  assert.deepEqual(pauseCuts([{ start: 0, end: 1500 }], 1500), []);
});

test('findPauses cut mode: a real voice-like file, tone 1 s, silence 2 s, tone 1 s', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pauses-'));
  try {
    const f = path.join(dir, 'voice.m4a');
    const made = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-filter_complex',
      'sine=f=440:d=1[a];anullsrc=r=44100:cl=mono,atrim=0:2[b];sine=f=440:d=1[c];[a][b][c]concat=n=3:v=0:a=1', '-c:a', 'aac', f]);
    assert.equal(made.code, 0);
    const [cut, ...rest] = (await findPauses(f, 4000, 'cut')).cuts;
    assert.equal(rest.length, 0);
    assert.ok(Math.abs(cut!.start - 1250) < 60 && Math.abs(cut!.end - 2750) < 60, JSON.stringify(cut));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pauseSpeeds: the same stretches as pauseCuts, faster the longer they are, at most 4×; short ones left alone', () => {
  assert.ok(SPEED_TARGET_MS === 1000 && MAX_PAUSE_SPEED === 4 && MIN_PAUSE_SPEED === 1.25);
  const silences = [
    { start: 1000, end: 1700 },
    { start: 3000, end: 4500 },
    { start: 6000, end: 8500 },
    { start: 10_000, end: 13_500 },
    { start: 20_000, end: 30_500 },
  ];
  const speeds = pauseSpeeds(silences, 40_000);
  assert.deepEqual(speeds, [
    { start: 6000 + BREATH_MS, end: 8500 - BREATH_MS, speed: 2 },
    { start: 10_000 + BREATH_MS, end: 13_500 - BREATH_MS, speed: 3 },
    { start: 20_000 + BREATH_MS, end: 30_500 - BREATH_MS, speed: 4 },
  ]);
  assert.deepEqual(checkSpeeds(speeds, 40_000), speeds);
  for (const s of speeds.slice(0, 2)) assert.equal((s.end - s.start) / s.speed, SPEED_TARGET_MS);
  assert.deepEqual(pauseSpeeds([{ start: 0, end: 2234 }], 10_000), [{ start: BREATH_MS, end: 2234 - BREATH_MS, speed: 1.73 }]);
  // The part's first and last 250 ms are never touched.
  assert.deepEqual(pauseSpeeds([{ start: 0, end: 3000 }, { start: 7000, end: 10_000 }], 10_000).map((s) => [s.start, s.end]), [[250, 2750], [7250, 9750]]);
});

test('pauseSpeeds: at most the 200 longest', () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ start: i * 5000, end: i * 5000 + 2000 + (i % 5) * 100 }));
  const speeds = pauseSpeeds(many, 250 * 5000);
  assert.equal(speeds.length, 200);
  assert.ok(speeds.every((s) => s.end - s.start >= 2100 - 2 * BREATH_MS));
});

test('findPauses: speed mode on a real file gives one 4× stretch over a 5 s silence, and no cuts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pauses-'));
  try {
    const f = path.join(dir, 'voice.m4a');
    const made = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-filter_complex',
      'sine=f=440:d=1[a];anullsrc=r=44100:cl=mono,atrim=0:5[b];sine=f=440:d=1[c];[a][b][c]concat=n=3:v=0:a=1', '-c:a', 'aac', f]);
    assert.equal(made.code, 0);
    const { cuts, speeds } = await findPauses(f, 7000, 'speed');
    assert.deepEqual(cuts, []);
    assert.equal(speeds.length, 1);
    assert.ok(Math.abs(speeds[0]!.start - 1250) < 60 && Math.abs(speeds[0]!.end - 5750) < 60 && speeds[0]!.speed === 4, JSON.stringify(speeds));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseSilences reads a time in scientific notation', () => {
  assert.deepEqual(parseSilences('silence_start: 2.08333e-05\nsilence_end: 1.5 | silence_duration: 1.5', 5000), [{ start: 0, end: 1500 }]);
});

test('unit 142 speechBetween: the stretches between silences, in seconds', async () => {
  const { speechBetween } = await import('./pauses.js');
  assert.deepEqual(speechBetween([{ start: 2000, end: 4000 }, { start: 8000, end: 10000 }], 10000), [{ start: 0, end: 2 }, { start: 4, end: 8 }]);
  assert.deepEqual(speechBetween([], 5000), [{ start: 0, end: 5 }]);
  assert.deepEqual(speechBetween([{ start: 0, end: 5000 }], 5000), []);
});

test('unit 142 parseZhSpeech: a list of [start, end] seconds, anything else is null', async () => {
  const { parseZhSpeech } = await import('./pauses.js');
  assert.deepEqual(parseZhSpeech('[[0.5,2],[3,4.25]]'), [{ start: 0.5, end: 2 }, { start: 3, end: 4.25 }]);
  assert.deepEqual(parseZhSpeech('[]'), []);
  for (const bad of ['', '{}', '[[1]]', '[[2,1]]', '[[-1,2]]', '[["a",2]]']) assert.equal(parseZhSpeech(bad), null, bad);
});
