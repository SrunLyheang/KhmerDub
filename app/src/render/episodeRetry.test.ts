import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions, type Options } from './options.js';
import { processEpisode } from './episode.js';
import { readProgress, writeProgress } from '../core/progress.js';
import { run } from '../core/proc.js';
import { fakeProgram, useFakeBin } from '../testing/fakeProgram.js';

const FAKE_UV = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
fs.appendFileSync(path.join(cfg.outDir, '..', '..', 'runs.txt'), 'x');
const cue = (text) => '1\\n00:00:00,000 --> 00:00:01,800\\n' + text + '\\n';
fs.writeFileSync(path.join(cfg.outDir, 'km.srt'), cue('សួស្តី'));
fs.writeFileSync(path.join(cfg.outDir, 'zh-cn.srt'), cue('你好'));
fs.writeFileSync(path.join(cfg.outDir, 'km.m4a'), 'voice');
const out = path.join(cfg.outDir, 'ep01.mp4');
fs.copyFileSync(cfg.video, out);
console.log(JSON.stringify({ ok: true, output: out, target_srt: path.join(cfg.outDir, 'km.srt'), missing_clips: 0 }));
`;

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retry-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music'); // Empty: the music step fails
  const id = 'local-cccccccc';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-pix_fmt', 'yuv420p', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  assert.equal(made.code, 0);
  const write = (options: Options) => writeProgress({
    videoId: id, url: 'u', title: 'Film', durationSec: 2, createdAt: '2026-11-09T00:00:00.000Z', options,
    episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 2, file: 'episodes/ep01.mp4', status: 'pending' }],
  }, jobs);
  const withMusic = structuredClone(defaultOptions);
  withMusic.audio.music = { file: 'missing.mp3', volume: 0.3 };
  await write(withMusic);
  const restore = useFakeBin(bin);
  const go = () => processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music });
  const runs = () => fs.readFileSync(path.join(jobs, id, 'runs.txt'), 'utf8').length;
  const work = path.join(jobs, id, 'work', 'ep01');
  return { root, jobs, id, work, go, runs, restore, retryWithout: () => write(structuredClone(defaultOptions)) };
}

test('a part whose step after the dub failed is finished on Resume without dubbing it again', async () => {
  const s = await setup();
  try {
    const first = await s.go();
    assert.equal(first.ok, false);
    assert.match((first as { error: string }).error, /music/);
    assert.equal(s.runs(), 1);
    assert.ok(fs.existsSync(path.join(s.work, 'reuse-dub.json')));
    await s.retryWithout();
    const again = await s.go();
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(s.runs(), 1);
    assert.equal((await readProgress(s.id, s.jobs))!.episodes[0]!.status, 'done');
    assert.equal(fs.existsSync(path.join(s.work, 'reuse-dub.json')), false);
  } finally {
    s.restore();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('with loudness the part keeps one picture in work/: the sound is an .m4a beside it, the temp join is gone', async () => {
  const s = await setup();
  try {
    const loud = structuredClone(defaultOptions);
    loud.audio.loudness = true;
    await writeProgress({ ...(await readProgress(s.id, s.jobs))!, options: loud }, s.jobs);
    const r = await s.go();
    assert.equal(r.ok, true, JSON.stringify(r));
    const ep = (await readProgress(s.id, s.jobs))!.episodes[0]!;
    assert.equal(ep.dubbed, 'work/ep01/ep01.mp4');
    assert.equal(ep.dubbedSound, 'work/ep01/ep01.even.m4a');
    const mp4s = fs.readdirSync(s.work).filter((f) => f.endsWith('.mp4'));
    assert.deepEqual(mp4s, ['ep01.mp4']);
    assert.ok(fs.existsSync(path.join(s.jobs, s.id, 'out', 'ep01', 'ep01.mp4')));
  } finally {
    s.restore();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('a line changed after the dub makes the dub again', async () => {
  const s = await setup();
  try {
    await s.go();
    fs.appendFileSync(path.join(s.work, 'km.srt'), '\n2\n00:00:01,800 --> 00:00:02,000\nថ្មី\n');
    await s.retryWithout();
    assert.equal((await s.go()).ok, true);
    assert.equal(s.runs(), 2);
  } finally {
    s.restore();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});
