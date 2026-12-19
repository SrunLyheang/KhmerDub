import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processEpisode } from './episode.js';
import { fakeProgram, useFakeBin } from '../testing/fakeProgram.js';
import { defaultOptions } from './options.js';
import { readProgress, writeProgress } from '../core/progress.js';
import { readPlan } from '../music/musicPlan.js';

const FAKE_UV = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
const t = cfg.target;
fs.mkdirSync(cfg.outDir, { recursive: true });
const srt = (text) => [1, 2, 3, 4].map((n) => n + '\\n00:00:' + String(n * 8).padStart(2, '0') + ',000 --> 00:00:' + String(n * 8 + 3).padStart(2, '0') + ',000\\n' + text + n + '\\n').join('\\n');
fs.writeFileSync(path.join(cfg.outDir, t + '.srt'), srt('សួស្តី'));
fs.writeFileSync(path.join(cfg.outDir, cfg.options.recognition.sourceLanguage + '.srt'), srt('你好'));
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=300:d=40', '-c:a', 'aac', path.join(cfg.outDir, t + '.m4a')]);
const out = path.join(cfg.outDir, 'ep01.mp4');
fs.copyFileSync(cfg.video, out);
console.log(JSON.stringify({ ok: true, output: out, target_srt: path.join(cfg.outDir, t + '.srt'), missing_clips: 0 }));
`;

test('a whole part with AI music: DeepSeek is asked, the plan is saved, the part is done with the mix', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epmusic-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-cccccccc';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  const moods: Record<string, unknown> = {};
  for (const [file, mood, hz] of [['Calm (No Copyright Music).mp3', 'calm', 200], ['Tense (No Copyright Music).mp3', 'tense', 900]] as const) {
    ff(['-f', 'lavfi', '-i', `sine=f=${hz}:d=10`, '-c:a', 'libmp3lame', path.join(music, file)]);
    const st = fs.statSync(path.join(music, file));
    moods[file] = { moods: [mood], by: 'owner', size: st.size, mtime: Math.round(st.mtimeMs), at: 'x' };
  }
  fs.writeFileSync(path.join(music, 'moods.json'), JSON.stringify(moods));
  const options = structuredClone(defaultOptions);
  options.audio.music = { auto: true, volume: 0.3 };
  options.subtitles.burn = false;
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 40, createdAt: '2026-10-30T00:00:00.000Z', options, episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 40, file: 'episodes/ep01.mp4', status: 'pending' }] }, jobs);
  let asked = '';
  const fetch = (async (_u: unknown, init?: { body?: string }) => {
    asked = String(init?.body ?? '');
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sections: [{ from: 1, mood: 'calm' }] }) } }] }));
  }) as unknown as typeof globalThis.fetch;
  const restore = useFakeBin(bin);
  const oldKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY ??= 'test';
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music, fetch });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(asked, /សួស្តី1/, 'the part\'s Khmer lines went to DeepSeek');
    assert.match(asked, /你好1/, 'with the original lines');
    const plan = readPlan(path.join(jobs, id), 'ep01');
    assert.deepEqual(plan?.sections.map((s) => [s.start, s.end, s.mood, s.file]), [[0, 40, 'calm', 'Calm (No Copyright Music).mp3']]);
    assert.equal((await readProgress(id, jobs))!.episodes[0]!.status, 'done');
    assert.ok(fs.existsSync(path.join(jobs, id, 'out', 'ep01', 'ep01.mp4')));
  } finally {
    restore();
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a part whose mood has no free music downloads some first when the switch is on', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epmusic-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-dddddddd';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=330:d=65', '-b:a', '32k', '-c:a', 'libmp3lame', path.join(root, 'song.mp3')]);
  const song = fs.readFileSync(path.join(root, 'song.mp3'));
  const options = structuredClone(defaultOptions);
  options.audio.music = { auto: true, volume: 0.3, fetch: true };
  options.subtitles.burn = false;
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 40, createdAt: '2026-10-30T00:00:00.000Z', options, episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 40, file: 'episodes/ep01.mp4', status: 'pending' }] }, jobs);
  const net = (async (u: string) => {
    const url = String(u);
    if (url.endsWith('pieces.json')) return new Response(JSON.stringify([{ title: 'Sad Song', filename: 'Sad Song.mp3', length: '00:01:05', feel: 'Somber', isrc: 's1' }]));
    if (url.includes('mp3-royaltyfree')) return new Response(new Uint8Array(song));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sections: [{ from: 1, mood: 'sad' }] }) } }] }));
  }) as unknown as typeof globalThis.fetch;
  const restore = useFakeBin(bin);
  const oldKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY ??= 'test';
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music, fetch: net });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(fs.existsSync(path.join(music, 'Sad Song - Kevin MacLeod (CC BY).mp3')), 'downloaded into the music folder');
    assert.equal(readPlan(path.join(jobs, id), 'ep01')!.sections[0]!.file, 'Sad Song - Kevin MacLeod (CC BY).mp3', 'the only free track: used (for its measured mood or the nearest)');
  } finally {
    restore();
    if (oldKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sound.json sets this part\'s background, music level and loop; the next part keeps the movie settings', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epsound-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-eeeeeeee';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  for (const ep of ['ep01', 'ep02']) ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', `${ep}.mp4`)]);
  ff(['-f', 'lavfi', '-i', 'sine=f=1500:d=10', '-c:a', 'libmp3lame', path.join(music, 'track.mp3')]);
  const options = structuredClone(defaultOptions);
  options.audio = { ...options.audio, separateVocals: true, backgroundVolume: 0.6, music: { file: 'track.mp3', volume: 0.15 } };
  options.subtitles.burn = false;
  const part = (n: number) => ({ id: `ep0${n}`, title: `Part ${n}`, start: (n - 1) * 40, end: n * 40, file: `episodes/ep0${n}.mp4`, status: 'pending' as const });
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 80, createdAt: '2026-11-21T00:00:00.000Z', options, episodes: [part(1), part(2)] }, jobs);
  fs.mkdirSync(path.join(jobs, id, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobs, id, 'out', 'ep01', 'sound.json'), JSON.stringify({ backgroundVolume: 1.2, music: { file: 'track.mp3', volume: 0.3 }, loop: false }));
  const level = (file: string, ss: number) => {
    const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(ss), '-t', '5', '-i', file, '-vn', '-af', 'highpass=f=1200,highpass=f=1200,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return Number(/mean_volume: (-?[\d.]+) dB/.exec(err)?.[1] ?? NaN);
  };
  const restore = useFakeBin(bin);
  try {
    for (const ep of ['ep01', 'ep02']) {
      const r = await processEpisode(id, ep, { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music });
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    const cfg = (ep: string) => JSON.parse(fs.readFileSync(path.join(jobs, id, 'work', ep, 'config.json'), 'utf8'));
    assert.equal(cfg('ep01').options.audio.backgroundVolume, 1.2);
    assert.equal(cfg('ep02').options.audio.backgroundVolume, 0.6);
    assert.deepEqual(cfg('ep01').options.audio.music, { file: 'track.mp3', volume: 0.3 });
    assert.equal('loop' in cfg('ep01').options.audio, false); // The runner checks every audio key
    const stamp = (ep: string) => JSON.parse(fs.readFileSync(path.join(jobs, id, 'work', ep, 'ep01.music.m4a.json'), 'utf8'));
    assert.deepEqual([stamp('ep01').volume, stamp('ep01').loop], [0.3, false]);
    assert.deepEqual([stamp('ep02').volume, 'loop' in stamp('ep02')], [0.15, false]);
    const made = (ep: string) => path.join(jobs, id, 'out', ep, `${ep}.mp4`);
    assert.ok(level(made('ep01'), 1) > -60, 'part 1: the track plays at the start');
    assert.ok(level(made('ep01'), 20) < -70, 'part 1: silent after the track ends (loop off)');
    assert.ok(level(made('ep02'), 20) > -60, 'part 2: the movie setting, looped to the end');
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
