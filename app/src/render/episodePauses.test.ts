import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processEpisode } from './episode.js';
import { fakeProgram, useFakeBin } from '../testing/fakeProgram.js';
import { probeDuration } from '../media/ffprobe.js';
import { defaultOptions } from './options.js';
import { readProgress, writeProgress } from '../core/progress.js';

const FAKE_UV = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
const t = cfg.target;
fs.mkdirSync(cfg.outDir, { recursive: true });
const srt = (text) => '1\\n00:00:01,000 --> 00:00:09,000\\n' + text + '1\\n\\n2\\n00:00:14,000 --> 00:00:30,000\\n' + text + '2\\n';
fs.writeFileSync(path.join(cfg.outDir, t + '.srt'), srt('សួស្តី'));
fs.writeFileSync(path.join(cfg.outDir, cfg.options.recognition.sourceLanguage + '.srt'), srt('你好'));
execFileSync('ffmpeg', ['-y', '-v', 'error', '-filter_complex', 'sine=f=300:d=10[a];anullsrc=r=44100:cl=mono,atrim=0:3[b];sine=f=300:d=27[c];[a][b][c]concat=n=3:v=0:a=1', '-c:a', 'aac', path.join(cfg.outDir, t + '.m4a')]);
const out = path.join(cfg.outDir, 'ep01.mp4');
fs.copyFileSync(cfg.video, out);
console.log(JSON.stringify({ ok: true, output: out, target_srt: path.join(cfg.outDir, t + '.srt'), missing_clips: 0 }));
`;

const meanVolume = (file: string, from: number, sec: number) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(sec), '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -100);
};

test('cutPauses cuts the voice\'s pause out of the part, then lays the music on the cut part', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eppauses-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-eeeeeeee';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=900:d=60', '-c:a', 'libmp3lame', path.join(music, 'Song.mp3')]);
  const options = structuredClone(defaultOptions);
  options.audio.music = { file: 'Song.mp3', volume: 0.3 };
  options.audio.cutPauses = true;
  options.subtitles.burn = true;
  options.subtitles.hide = 'none';
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 40, createdAt: '2026-11-02T00:00:00.000Z', options, episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 40, file: 'episodes/ep01.mp4', status: 'pending' }] }, jobs);
  const restore = useFakeBin(bin);
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music });
    assert.equal(r.ok, true, JSON.stringify(r));
    const out = path.join(jobs, id, 'out', 'ep01');
    const edit = JSON.parse(fs.readFileSync(path.join(out, 'edit.json'), 'utf8'));
    assert.equal(edit.cuts.length, 1);
    assert.ok(Math.abs(edit.cuts[0].start - 10250) < 80 && Math.abs(edit.cuts[0].end - 12750) < 80, JSON.stringify(edit.cuts));
    assert.equal(edit.length, 40000);
    assert.equal(edit.lineCount, 2);
    const video = path.join(out, 'ep01.mp4');
    const sec = await probeDuration(video);
    assert.ok(Math.abs(sec - 37.5) < 0.3, `the part is 2.5 s shorter: ${sec}`);
    const ep = (await readProgress(id, jobs))!.episodes[0]!;
    assert.equal(ep.status, 'done');
    assert.doesNotMatch(ep.dubbed ?? '', /\.(music|even)\.mp4$/);
    assert.ok(meanVolume(video, 10, 0.5) > -50, `music across the cut: ${meanVolume(video, 10, 0.5)} dB`);
    assert.deepEqual(fs.readdirSync(out).filter((f) => /music|voice-cut|even/.test(f)), []);
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('speedPauses plays the voice\'s pause faster instead of cutting it, then lays the music after', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eppauses-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-ffffffff';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=900:d=60', '-c:a', 'libmp3lame', path.join(music, 'Song.mp3')]);
  const options = structuredClone(defaultOptions);
  options.audio.music = { file: 'Song.mp3', volume: 0.3 };
  options.audio.speedPauses = true;
  options.subtitles.burn = true;
  options.subtitles.hide = 'none';
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 40, createdAt: '2026-11-07T00:00:00.000Z', options, episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 40, file: 'episodes/ep01.mp4', status: 'pending' }] }, jobs);
  const restore = useFakeBin(bin);
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music });
    assert.equal(r.ok, true, JSON.stringify(r));
    const out = path.join(jobs, id, 'out', 'ep01');
    const edit = JSON.parse(fs.readFileSync(path.join(out, 'edit.json'), 'utf8'));
    assert.deepEqual(edit.cuts, []);
    assert.equal(edit.speeds.length, 1);
    const [s] = edit.speeds;
    assert.ok(Math.abs(s.start - 10250) < 80 && Math.abs(s.end - 12750) < 80 && Math.abs(s.speed - 2.5) < 0.1, JSON.stringify(s));
    const video = path.join(out, 'ep01.mp4');
    const sec = await probeDuration(video);
    assert.ok(Math.abs(sec - 38.5) < 0.3, `the part is 1.5 s shorter: ${sec}`);
    const ep = (await readProgress(id, jobs))!.episodes[0]!;
    assert.equal(ep.status, 'done');
    assert.doesNotMatch(ep.dubbed ?? '', /\.(music|even)\.mp4$/);
    assert.ok(meanVolume(video, 10.4, 0.5) > -50, `music across the fast pause: ${meanVolume(video, 10.4, 0.5)} dB`);
    assert.deepEqual(fs.readdirSync(out).filter((f) => /music|voice-cut|even/.test(f)), []);
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
