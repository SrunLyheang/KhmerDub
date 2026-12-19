// English as an output language. A Khmer job must stay exactly what it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions, targetOf, validateOptions, type Options } from './options.js';
import { processEpisode } from './episode.js';
import { readProgress, writeProgress } from '../core/progress.js';
import { run } from '../core/proc.js';
import { fakeProgram, useFakeBin } from '../testing/fakeProgram.js';
import { stageKeys } from './reuse.js';
import { lookOf, maxClustersFor, splitIntoCues, wrapKhmer } from './subtitles.js';

const english = (f: (o: Options) => void = () => {}): Options => {
  const o = structuredClone(defaultOptions);
  o.target = { language: 'en' };
  o.voice.role = 'en-US-AvaNeural';
  f(o);
  return o;
};
const rejects = (o: unknown, text: RegExp) => assert.throws(() => validateOptions(o), text);

test('options: Khmer is the default and is never stored, English is a target with its own voices', () => {
  assert.equal(targetOf(defaultOptions), 'km');
  assert.deepEqual(validateOptions(defaultOptions), defaultOptions);
  assert.equal('target' in validateOptions(defaultOptions), false);
  assert.deepEqual(validateOptions({ ...defaultOptions, target: { language: 'km' } }), defaultOptions);
  const en = validateOptions(english());
  assert.deepEqual(en.target, { language: 'en' });
  assert.equal(targetOf(en), 'en');
  validateOptions(english((o) => (o.voice.role = 'en-US-AndrewNeural')));
});

test('options: the voice must belong to the target; English to English and unknown targets are refused', () => {
  rejects({ ...defaultOptions, voice: { ...defaultOptions.voice, role: 'en-US-AvaNeural' } }, /voice\.role/);
  rejects(english((o) => (o.voice.role = 'km-KH-SreymomNeural')), /voice\.role/);
  rejects(english((o) => (o.recognition = { ...o.recognition, engine: 'faster-whisper', sourceLanguage: 'en', model: 'large-v3-turbo' })), /nothing to translate/);
  rejects({ ...english(), target: { language: 'fr' } }, /target\.language/);
  rejects({ ...english(), target: { lang: 'en' } }, /target\.(language|lang)/);
  validateOptions(english((o) => (o.recognition = { ...o.recognition, engine: 'faster-whisper', sourceLanguage: 'auto', model: 'large-v3-turbo' })));
});

test('subtitles: English lines break at words, stay inside the width, and a cue is at most two lines', () => {
  const text = 'I have been waiting for you for a very long time, my dear friend, and now you are finally here at last.';
  const max = 24;
  const lines = wrapKhmer(text, max, false, 'en');
  assert.ok(lines.length > 1);
  const width = (l: string) => l.replace(/[,.!?;:]+$/, '').length;
  for (const l of lines) assert.ok(width(l) <= max, `"${l}" is wider than ${max}`);
  assert.equal(lines.join(' '), text);
  const balanced = wrapKhmer(text, max, true, 'en');
  assert.equal(balanced.join(' '), text);
  for (const l of balanced) assert.ok(width(l) <= max);
  const cues = splitIntoCues({ startMs: 0, endMs: 9000, text }, 360, 640, 640, false, 'en');
  assert.equal(cues.map((c) => c.text.replace(/\n/g, ' ')).join(' '), text);
  for (const c of cues) assert.ok(c.text.split('\n').length <= 2);
  assert.ok(maxClustersFor(1080, 1920, 1920, 'en') > maxClustersFor(1080, 1920, 1920, 'km'));
});

test('subtitles: leaving the language out is Khmer, as before', () => {
  const km = 'សួស្តី! តើអ្នកសុខសប្បាយជាទេ? ខ្ញុំបានរង់ចាំអ្នកយូរណាស់ហើយ។';
  assert.deepEqual(wrapKhmer(km, 12), wrapKhmer(km, 12, false, 'km'));
  assert.deepEqual(wrapKhmer(km, 12, true), wrapKhmer(km, 12, true, 'km'));
  assert.equal(maxClustersFor(1080, 1920), maxClustersFor(1080, 1920, 1920, 'km'));
  assert.equal(lookOf(defaultOptions).language, 'km');
  assert.equal(lookOf(english()).language, 'en');
});

test('reuse: the Khmer stage keys are what they always were; English never shares a translation or a dub with Khmer', () => {
  const H = { glossary: 'g', style: 's' };
  const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
  const km = stageKeys(defaultOptions, H);
  assert.equal(km.translate, md5(JSON.stringify([km.recognize, defaultOptions.translation.engine, 'g', 's'])));
  const en = stageKeys(english(), H);
  assert.equal(en.split, km.split);
  assert.equal(en.recognize, km.recognize);
  assert.notEqual(en.translate, km.translate);
  assert.notEqual(en.dub, km.dub);
});

const FAKE_UV = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
const t = cfg.target;
fs.mkdirSync(cfg.outDir, { recursive: true });
const cue = (text) => '1\\n00:00:00,000 --> 00:00:01,800\\n' + text + '\\n';
fs.writeFileSync(path.join(cfg.outDir, t + '.srt'), cue(t === 'en' ? 'Hello there, my friend.' : 'សួស្តី'));
fs.writeFileSync(path.join(cfg.outDir, cfg.options.recognition.sourceLanguage + '.srt'), cue('你好'));
fs.writeFileSync(path.join(cfg.outDir, t + '.m4a'), 'voice');
const out = path.join(cfg.outDir, 'ep01.mp4');
fs.copyFileSync(cfg.video, out);
const say = (o) => console.log(JSON.stringify(o));
say({ stage: 'trans', status: 'start' });
say({ stage: 'trans', status: 'done' });
say({ ok: true, output: out, target_srt: path.join(cfg.outDir, t + '.srt'), missing_clips: 0 });
`;

async function runPart(options: Options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'english-'));
  const jobs = path.join(root, 'jobs');
  const bin = path.join(root, 'bin');
  const id = 'local-bbbbbbbb';
  fs.mkdirSync(path.join(jobs, id, 'episodes'), { recursive: true });
  fs.mkdirSync(bin);
  fakeProgram(bin, 'uv', FAKE_UV);
  const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-pix_fmt', 'yuv420p', path.join(jobs, id, 'episodes', 'ep01.mp4')]);
  assert.equal(made.code, 0);
  await writeProgress({
    videoId: id, url: 'u', title: 'Film', durationSec: 2, createdAt: '2026-10-22T00:00:00.000Z', options,
    episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 2, file: 'episodes/ep01.mp4', status: 'pending' }],
  }, jobs);
  const restore = useFakeBin(bin);
  try {
    const r = await processEpisode(id, 'ep01', { holdsLock: true, jobsDir: jobs, libraryDir: path.join(root, 'library') });
    const out = path.join(jobs, id, 'out', 'ep01');
    const config = JSON.parse(fs.readFileSync(path.join(jobs, id, 'work', 'ep01', 'config.json'), 'utf8'));
    return { r, out, config, files: fs.readdirSync(out).sort(), progress: await readProgress(id, jobs), root };
  } finally {
    restore();
  }
}

test('a whole English part: the runner is told en, and out/ep01 holds en.srt, en.m4a, source.srt and the burned video', async () => {
  const { r, config, files, progress, root } = await runPart(english());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(config.target, 'en');
  assert.deepEqual(config.options.target, { language: 'en' });
  assert.deepEqual(files, ['en.m4a', 'en.srt', 'ep01.ass', 'ep01.mp4', 'source.srt']);
  assert.equal(progress!.episodes[0]!.status, 'done');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a whole Khmer part is what it was: target km, km.srt, km.m4a, source.srt, and no target in the options it was given', async () => {
  const { r, config, files, progress, root } = await runPart(structuredClone(defaultOptions));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(config.target, 'km');
  assert.equal('target' in config.options, false);
  assert.deepEqual(files, ['ep01.ass', 'ep01.mp4', 'km.m4a', 'km.srt', 'source.srt']);
  assert.equal(progress!.episodes[0]!.status, 'done');
  fs.rmSync(root, { recursive: true, force: true });
});
