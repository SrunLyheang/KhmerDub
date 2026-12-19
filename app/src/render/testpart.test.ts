import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from './options.js';
import { readProgress, writeProgress, type Progress } from '../core/progress.js';
import { afterDubOnly, changedSections, redoFirstPart, redoPart } from '../testing/testpart.js';

test('changedSections: same options none; only the hide strip is "subtitles"; a voice role is "voice"', () => {
  const a = structuredClone(defaultOptions);
  assert.deepEqual(changedSections(a, structuredClone(a)), []);
  const hide = structuredClone(a);
  hide.subtitles.hide = hide.subtitles.hide === 'blur' ? 'none' : 'blur';
  assert.deepEqual(changedSections(a, hide), ['subtitles']);
  const voice = structuredClone(a);
  voice.voice.role = 'km-KH-PisethNeural' === a.voice.role ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural';
  assert.deepEqual(changedSections(a, voice), ['voice']);
});

test('afterDubOnly: subtitles and audio.loudness are applied after the dub (burn-only redo); anything else is not', () => {
  const a = structuredClone(defaultOptions);
  const look = structuredClone(a);
  look.subtitles.balanced = true;
  assert.equal(afterDubOnly(a, look), true);
  const loud = structuredClone(a);
  loud.audio.loudness = true;
  assert.equal(afterDubOnly(a, loud), true);
  assert.equal(afterDubOnly(loud, a), true);
  const music = structuredClone(loud);
  music.audio.backgroundVolume = a.audio.backgroundVolume + 0.5;
  assert.equal(afterDubOnly(a, music), false);
  const voice = structuredClone(a);
  voice.voice.pitch = '+10Hz';
  assert.equal(afterDubOnly(a, voice), false);
});

function job(): { dir: string; p: Progress; trash: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-'));
  const trash = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-trash-'));
  const p: Progress = {
    videoId: 'local-0a0b0c0d', url: 'upload://f.mp4', title: 'Film', durationSec: 120, createdAt: '2026-10-18T00:00:00.000Z',
    options: structuredClone(defaultOptions), testPart: 'waiting',
    episodes: [1, 2].map((n) => ({ id: `ep0${n}`, title: `Part ${n}`, start: 0, end: 60, file: `episodes/ep0${n}.mp4`, status: n === 1 ? 'done' : 'pending', reviewed: n === 1 ? true : undefined, output: n === 1 ? 'out/ep01/ep01.mp4' : undefined } as Progress['episodes'][number])),
  };
  for (const d of ['episodes', 'out/ep01', 'work/ep01']) fs.mkdirSync(path.join(dir, p.videoId, d), { recursive: true });
  fs.writeFileSync(path.join(dir, p.videoId, 'episodes', 'ep01.mp4'), 'cut');
  fs.writeFileSync(path.join(dir, p.videoId, 'out', 'ep01', 'ep01.mp4'), 'made');
  fs.writeFileSync(path.join(dir, p.videoId, 'work', 'ep01', 'km.srt'), 'lines');
  return { dir, p, trash };
}

test('redoFirstPart burn only: out/ep01 goes to the Trash (unit 109), work/ep01 and the cut stay, reviewed is kept', () => {
  const { dir, p, trash } = job();
  const next = redoFirstPart(p, true, dir, new Date(), trash);
  const j = path.join(dir, p.videoId);
  assert.equal(fs.existsSync(path.join(j, 'out', 'ep01')), false);
  assert.equal(fs.readFileSync(path.join(trash, `${p.videoId} ep01`, 'ep01.mp4'), 'utf8'), 'made');
  assert.equal(fs.readFileSync(path.join(j, 'work', 'ep01', 'km.srt'), 'utf8'), 'lines');
  assert.equal(fs.readFileSync(path.join(j, 'episodes', 'ep01.mp4'), 'utf8'), 'cut');
  assert.deepEqual([next.episodes[0]!.status, next.episodes[0]!.reviewed, next.episodes[0]!.output], ['pending', true, undefined]);
});

test('redoFirstPart full: work/ep01 is renamed, not deleted; reviewed cleared; the cut stays', () => {
  const { dir, p, trash } = job();
  const next = redoFirstPart(p, false, dir, new Date('2026-10-18T09:05:00Z'), trash);
  const j = path.join(dir, p.videoId);
  assert.equal(fs.existsSync(path.join(j, 'work', 'ep01')), false);
  assert.equal(fs.readFileSync(path.join(j, 'work', 'ep01.before-20261018-0905', 'km.srt'), 'utf8'), 'lines');
  assert.equal(fs.readFileSync(path.join(j, 'episodes', 'ep01.mp4'), 'utf8'), 'cut');
  assert.deepEqual([next.episodes[0]!.status, next.episodes[0]!.reviewed], ['pending', undefined]);
});

test('redoPart full on Part 2: only its folders move, Part 1 is untouched; an unknown part is refused', () => {
  const { dir, p, trash } = job();
  const j = path.join(dir, p.videoId);
  for (const d of ['out/ep02', 'work/ep02']) fs.mkdirSync(path.join(j, d), { recursive: true });
  fs.writeFileSync(path.join(j, 'work', 'ep02', 'km.srt'), 'two');
  fs.writeFileSync(path.join(j, 'out', 'ep02', 'ep02_short.mp4'), 'short');
  const done = { ...p, episodes: p.episodes.map((e) => ({ ...e, status: 'done' as const })) };
  const next = redoPart(done, 'ep02', false, dir, new Date('2026-10-25T07:30:00Z'), trash);
  assert.equal(fs.existsSync(path.join(j, 'out', 'ep02')), false);
  assert.equal(fs.readFileSync(path.join(trash, `${p.videoId} ep02`, 'ep02_short.mp4'), 'utf8'), 'short');
  assert.equal(fs.readFileSync(path.join(j, 'work', 'ep02.before-20261025-0730', 'km.srt'), 'utf8'), 'two');
  assert.equal(fs.readFileSync(path.join(j, 'out', 'ep01', 'ep01.mp4'), 'utf8'), 'made');
  assert.deepEqual(next.episodes.map((e) => e.status), ['done', 'pending']);
  assert.throws(() => redoPart(done, 'ep09', false, dir), /no such part/);
});

test('an old progress.json without testPart reads as off (missing); a bad value is refused', async () => {
  const { dir, p } = job();
  const { testPart: _, ...old } = p;
  await writeProgress(old, dir);
  assert.equal((await readProgress(p.videoId, dir))!.testPart, undefined);
  fs.writeFileSync(path.join(dir, p.videoId, 'progress.json'), JSON.stringify({ ...old, testPart: 'maybe' }));
  await assert.rejects(readProgress(p.videoId, dir), /testPart/);
});
