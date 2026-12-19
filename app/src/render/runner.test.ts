import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkLanguageFor, parseRunnerLine, pythonEnv, removeStoppedRuns, removeStoppedScratch, stopAfterFor, withStage } from './runner.js';
import { subtitlesOnlyNext } from './episode.js';
import { defaultOptions } from './options.js';
import type { Episode, Progress } from '../core/progress.js';

test('the three valid shapes parse', () => {
  assert.deepEqual(parseRunnerLine('{"stage":"recogn","status":"start"}'), { kind: 'stage', stage: 'recogn', status: 'start' });
  assert.deepEqual(parseRunnerLine('{"stage":"recogn","status":"done"}'), { kind: 'stage', stage: 'recogn', status: 'done' });
  assert.deepEqual(parseRunnerLine('{"ok":true,"output":"/a/ep01.mp4","target_srt":"/a/km.srt","missing_clips":0}'), {
    kind: 'ok', output: '/a/ep01.mp4', targetSrt: '/a/km.srt', missingClips: 0,
  });
  assert.deepEqual(parseRunnerLine('{"ok":false,"error":"trans: boom"}'), { kind: 'fail', error: 'trans: boom' });
});

test('anything else is rejected', () => {
  const bad = [
    '', 'hello world', '[1]', 'null', '42', '{',
    '{"stage":"recogn"}',
    '{"stage":"recogn","status":"running"}',
    '{"stage":"","status":"start"}',
    '{"stage":"recogn","status":"start","extra":1}',
    '{"ok":true,"output":"x","target_srt":"y"}',
    '{"ok":true,"output":"x","target_srt":"y","missing_clips":-1}',
    '{"ok":true,"output":"x","target_srt":"y","missing_clips":1.5}',
    '{"ok":true,"output":1,"target_srt":"y","missing_clips":0}',
    '{"ok":false}',
    '{"ok":false,"error":5}',
    '{"ok":"yes","error":"x"}',
    '{"ok":true,"error":"x"}',
  ];
  for (const line of bad) assert.throws(() => parseRunnerLine(line), /runner printed/, line);
});

test('the result names the target srt; the old km_srt key is a bad line, not silently ignored', () => {
  assert.deepEqual(parseRunnerLine('{"ok":true,"output":"/a/ep01.mp4","target_srt":"/a/en.srt","missing_clips":0}'), {
    kind: 'ok', output: '/a/ep01.mp4', targetSrt: '/a/en.srt', missingClips: 0,
  });
  assert.throws(() => parseRunnerLine('{"ok":true,"output":"/a/ep01.mp4","km_srt":"/a/km.srt","missing_clips":0}'), /runner printed/);
  assert.throws(() => parseRunnerLine('{"ok":true,"review":true,"km_srt":"/a/km.srt","source_srt":"/a/zh-cn.srt"}'), /runner printed/);
});

test('withStage adds the stage once', () => {
  assert.equal(withStage('trans', 'boom'), 'trans: boom');
  assert.equal(withStage('trans', 'trans: boom'), 'trans: boom');
  assert.equal(withStage('config', 'options.voice.role: must be one of x'), 'config: options.voice.role: must be one of x');
});

test('the review shape parses; stopAfter is "trans" only while the check is on and the part is not approved', () => {
  assert.deepEqual(parseRunnerLine('{"ok":true,"review":true,"target_srt":"/a/km.srt","source_srt":"/a/zh-cn.srt"}'), {
    kind: 'review', targetSrt: '/a/km.srt', sourceSrt: '/a/zh-cn.srt',
  });
  assert.throws(() => parseRunnerLine('{"ok":true,"review":true,"target_srt":"/a/km.srt"}'), /runner printed/);
  const job = (review: boolean) => ({ options: { ...defaultOptions, translation: { engine: 'deepseek', review } } }) as Progress;
  const ep = (reviewed?: boolean) => ({ id: 'ep01', reviewed }) as Episode;
  assert.equal(stopAfterFor(job(true), ep()), 'trans');
  assert.equal(stopAfterFor(job(true), ep(true)), null);
  assert.equal(stopAfterFor(job(false), ep()), null);
});

test('Subtitles only always stops after Translate, approved or not, check on or off', () => {
  const job = (review: boolean) => ({ options: { ...defaultOptions, translation: { engine: 'deepseek', review }, voice: { ...defaultOptions.voice, off: true } } }) as Progress;
  const ep = (reviewed?: boolean) => ({ id: 'ep01', reviewed }) as Episode;
  for (const [review, reviewed] of [[true, undefined], [true, true], [false, undefined]] as const) assert.equal(stopAfterFor(job(review), ep(reviewed)), 'trans');
});

test('language check: the fail line may name what was heard; the check runs until a part got through or the owner said go ahead', () => {
  assert.deepEqual(parseRunnerLine('{"ok":false,"error":"language: sounds like zh-cn","heard":"zh-cn"}'), { kind: 'fail', error: 'language: sounds like zh-cn', heard: 'zh-cn' });
  assert.throws(() => parseRunnerLine('{"ok":false,"error":"x","heard":""}'), /runner printed/);
  const job = (statuses: Episode['status'][], languageOk?: true) => ({ languageOk, episodes: statuses.map((status) => ({ status })) }) as Progress;
  assert.equal(checkLanguageFor(job(['pending', 'pending'])), true);
  assert.equal(checkLanguageFor(job(['failed', 'pending'])), true);
  assert.equal(checkLanguageFor(job(['done', 'pending'])), false);
  assert.equal(checkLanguageFor(job(['review', 'pending'])), false);
  assert.equal(checkLanguageFor(job(['failed', 'pending'], true)), false);
});

test('statusLine keeps pyVideoTrans status text and drops noise', async () => {
  const { statusLine } = await import('./runner.js');
  assert.equal(
    statusLine('Fetching 6 files:  33%|███▎      | 2/6 [00:00<00:00]\x1b[ADownloading... Please wait if progress freezes. Qwen/Qwen3-ASR-1.7B-hf [3/7](hf) model.safetensors 41.20%'),
    'Downloading model Qwen/Qwen3-ASR-1.7B-hf [3/7](hf) model.safetensors 41.20%',
  );
  assert.equal(statusLine('Fetching 6 files:  50%|█████     | 3/6 [04:48<06:34, 131.45s/it]'), 'Fetching 6 files: 50% 3/6 [04:48<06:34, 131.45s/it]');
  assert.equal(statusLine('Transcription in progress... Please wait.'), 'Transcription in progress... Please wait.');
  for (const noise of ['  File "/x.py", line 1', 'Traceback (most recent call last):', 'ROOT_DIR=/a', 'Warning: unauthenticated', '', 'Returning existing local_dir `/Users/me/m`'])
    assert.equal(statusLine(noise), undefined, noise);
});

test('a Subtitles only part waits for the check on Thai or Chinese letters or when not approved; otherwise it is burned', () => {
  const o = (review: boolean) => ({ ...defaultOptions, translation: { engine: 'deepseek' as const, review } });
  assert.equal(subtitlesOnlyNext(o(false), {}, []), 'burn');
  assert.equal(subtitlesOnlyNext(o(false), {}, [3]), 'review');
  assert.equal(subtitlesOnlyNext(o(true), {}, []), 'review');
  assert.equal(subtitlesOnlyNext(o(true), { reviewed: true }, []), 'burn');
  assert.equal(subtitlesOnlyNext(o(true), { reviewed: true }, [1]), 'review');
});

test('pythonEnv (unit W2): UTF-8 mode on Windows only; the Mac gets nothing new', () => {
  assert.deepEqual(pythonEnv('win32'), { PYTHONUTF8: '1' });
  assert.deepEqual(pythonEnv('darwin'), {});
  assert.deepEqual(pythonEnv('linux'), {});
});

test('removeStoppedScratch: Windows removes the stopped run\'s tmp/<pid>; the Mac never does; nothing outside tmp', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-scratch-'));
  const tmp = path.join(root, 'tmp');
  const work = path.join(root, 'work');
  fs.mkdirSync(path.join(tmp, '4242', 'abc'), { recursive: true });
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, 'scratch.txt'), `${path.join(tmp, '1', 'old')}\n${path.join(tmp, '4242', 'abc')}\n`);
  assert.equal(await removeStoppedScratch(work, 'darwin', tmp), null);
  assert.ok(fs.existsSync(path.join(tmp, '4242')));
  assert.equal(await removeStoppedScratch(work, 'win32', tmp), path.join(tmp, '4242'));
  assert.ok(!fs.existsSync(path.join(tmp, '4242')));
  fs.mkdirSync(path.join(root, '7', 'x'), { recursive: true });
  fs.writeFileSync(path.join(work, 'scratch.txt'), `${path.join(root, '7', 'x')}\n`);
  assert.equal(await removeStoppedScratch(work, 'win32', tmp), null);
  assert.ok(fs.existsSync(path.join(root, '7')));
  fs.mkdirSync(path.join(root, 'keep'));
  fs.symlinkSync(path.join(root, 'keep'), path.join(tmp, '99'), 'junction'); // A link named like a pid is never removed
  fs.writeFileSync(path.join(work, 'scratch.txt'), `${path.join(tmp, '99', 'x')}\n`);
  assert.equal(await removeStoppedScratch(work, 'win32', tmp), null);
  assert.ok(fs.existsSync(path.join(tmp, '99')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('removeStoppedRuns: after a page Stop on Windows, the running part\'s tmp/<pid> goes; the Mac keeps it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-stopped-'));
  const tmp = path.join(root, 'tmp');
  const id = 'local-aaaaaaaa';
  for (const [ep, pid] of [['ep01', '11'], ['ep02', '22']] as const) {
    fs.mkdirSync(path.join(tmp, pid, 'x'), { recursive: true });
    fs.mkdirSync(path.join(root, id, 'work', ep), { recursive: true });
    fs.writeFileSync(path.join(root, id, 'work', ep, 'scratch.txt'), `${path.join(tmp, pid, 'x')}\n`);
  }
  const e = (epId: string, status: Episode['status']): Episode => ({ id: epId, title: epId, start: 0, end: 1, file: `episodes/${epId}.mp4`, status });
  const p = { videoId: id, episodes: [e('ep01', 'done'), e('ep02', 'running')] } as Progress;
  assert.deepEqual(await removeStoppedRuns(p, root, 'darwin', tmp), []);
  assert.deepEqual(await removeStoppedRuns(p, root, 'win32', tmp), [path.join(tmp, '22')]);
  assert.ok(fs.existsSync(path.join(tmp, '11')));
  fs.rmSync(root, { recursive: true, force: true });
});
