import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processEpisode } from './episode.js';
import { fakeProgram, useFakeBin } from '../testing/fakeProgram.js';
import { defaultOptions, type Options } from './options.js';
import { writeProgress } from '../core/progress.js';

const FAKE_UV = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
const t = cfg.target, o = cfg.outDir;
fs.mkdirSync(o, { recursive: true });
const srt = (text) => '1\\n00:00:01,000 --> 00:00:09,000\\n' + text + '1\\n\\n2\\n00:00:14,000 --> 00:00:22,000\\n' + text + '2\\n';
fs.writeFileSync(path.join(o, t + '.srt'), srt('សួស្តី'));
fs.writeFileSync(path.join(o, cfg.options.recognition.sourceLanguage + '.srt'), srt('你好'));
const ff = (args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
const voice = (spans, total, out, codec) => ff(['-f', 'lavfi', '-i', 'sine=f=300:d=' + total, '-af', 'volume=' + "'" + spans.map(([a, b]) => 'between(t,' + a + ',' + b + ')').join('+') + "'" + ':eval=frame', ...codec, out]);
voice([[1, 9], [14, 22]], 40, path.join(o, t + '.m4a'), ['-c:a', 'aac']);
voice([[1, 9], [10, 12], [14, 22]], 40, path.join(o, 'vocal.wav'), []);
ff(['-f', 'lavfi', '-i', 'sine=f=900:d=34', '-ac', '2', path.join(o, 'instrument.wav')]);
const out = path.join(o, 'ep01.mp4');
fs.copyFileSync(cfg.video, out);
console.log(JSON.stringify({ ok: true, output: out, target_srt: path.join(o, t + '.srt'), missing_clips: 0 }));
`;

const bandDb = (file: string, from: number, sec: number) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(sec), '-i', file, '-af', 'bandpass=f=900:width_type=h:w=60,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -100);
};

async function renderPart(edit: (o: Options) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'epbed-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const music = path.join(root, 'music');
  const id = 'local-bedbed00';
  for (const d of [path.join(jobs, id, 'episodes'), bin, music]) fs.mkdirSync(d, { recursive: true });
  fakeProgram(bin, 'uv', FAKE_UV);
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=180x320:rate=10:duration=40', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', '-pix_fmt', 'yuv420p', '-shortest', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=2000:d=60', '-c:a', 'libmp3lame', path.join(music, 'Song.mp3')]);
  const options = structuredClone(defaultOptions);
  options.audio.separateVocals = true;
  options.audio.slowVideo = false;
  options.audio.backgroundVolume = 0.8;
  options.subtitles.burn = true;
  options.subtitles.hide = 'none';
  edit(options);
  await writeProgress({ videoId: id, url: 'u', title: 'Film', durationSec: 40, createdAt: '2026-11-27T00:00:00.000Z', options, episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 40, file: 'episodes/ep01.mp4', status: 'pending' }] }, jobs);
  const restore = useFakeBin(bin);
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library'), musicDir: music });
    assert.equal(r.ok, true, JSON.stringify(r));
  } finally {
    restore();
  }
  return { out: path.join(jobs, id, 'out', 'ep01'), work: path.join(jobs, id, 'work', 'ep01') };
}

test('a bed-only part gets the background full in long gaps, dipped under both voices, silent after its end', async () => {
  const { out } = await renderPart(() => {});
  assert.ok(fs.existsSync(path.join(out, 'bg.m4a')));
  const zh = JSON.parse(fs.readFileSync(path.join(out, 'zh-speech.json'), 'utf8')) as [number, number][];
  assert.ok(zh.some(([a, b]) => a <= 10 && b >= 12 - 0.1), JSON.stringify(zh));
  assert.ok(!zh.some(([a, b]) => a < 30 && b > 23), JSON.stringify(zh));
  const part = path.join(out, 'ep01.mp4');
  const [line, zhOnly, gap, after] = [bandDb(part, 3, 4), bandDb(part, 10.3, 1.4), bandDb(part, 24, 5), bandDb(part, 35, 4)];
  assert.ok(gap - line > 12 && gap - line < 18, `under a line ${line} dB vs gap ${gap} dB`);
  assert.ok(gap - zhOnly > 12, `Chinese only ${zhOnly} dB vs gap ${gap} dB`);
  assert.ok(after < gap - 40, `after the background ends ${after} dB: it must not loop`);
});

test('with cut pauses and a track, the bed goes through the same cuts and is mixed with the music in one pass', async () => {
  const { out, work } = await renderPart((o) => {
    o.audio.music = { file: 'Song.mp3', volume: 0.3 };
    o.audio.cutPauses = true;
  });
  const edit = JSON.parse(fs.readFileSync(path.join(out, 'edit.json'), 'utf8'));
  assert.ok(edit.cuts.length >= 1, JSON.stringify(edit.cuts));
  const part = path.join(out, 'ep01.mp4');
  const bg = bandDb(path.join(out, 'bg.m4a'), 3, 4);
  const line = bandDb(part, 3, 4);
  assert.ok(bg - line > 12 && bg - line < 21, `bg.m4a ${bg} dB vs dipped in the part ${line} dB`);
  for (const f of fs.readdirSync(out)) assert.doesNotMatch(f, /bg-cut|voice-cut/);
  assert.ok(fs.existsSync(path.join(work, 'instrument.wav')));
});

test('separation with slow video keeps pyVideoTrans\'s flat mix: no bed files, no bed mix', async () => {
  const { out } = await renderPart((o) => { o.audio.slowVideo = true; });
  assert.equal(fs.existsSync(path.join(out, 'bg.m4a')), false);
  assert.equal(fs.existsSync(path.join(out, 'zh-speech.json')), false);
});
