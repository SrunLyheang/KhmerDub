import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { run } from '../core/proc.js';
import { convertArgs, hasSavedClip, lengthProblem, parseCut, pendingFiles, prepareClip, saveClip, savedFiles, voiceState, VoiceError, type Guess } from './voice.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'voice-'));

async function memo(dir: string, tone: number, silence = 1, ext = 'm4a'): Promise<string> {
  const file = path.join(dir, `memo-${tone}-${silence}.${ext}`);
  const total = tone + 2 * silence;
  const vol = `volume='if(between(t,${silence},${silence + tone}),1,0)':eval=frame`;
  const { code } = await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${total}:sample_rate=44100`, '-af', vol, '-ac', '2', file]);
  assert.equal(code, 0);
  return file;
}
const guessed: Guess = async () => ({ text: '  សួស្តី\n ខ្ញុំ ' });

test('parseCut: empty is the whole file; numbers in seconds; to after from', () => {
  assert.deepEqual(parseCut(null, ''), {});
  assert.deepEqual(parseCut('1.5', '9'), { from: 1.5, to: 9 });
  assert.throws(() => parseCut('-1', null), /from/);
  assert.throws(() => parseCut('abc', null), /from/);
  assert.throws(() => parseCut('5', '5'), /to: must be after from/);
});

test('convertArgs: sound only, mono 24 kHz 16-bit, the cut as start + length, silent ends trimmed', () => {
  const a = convertArgs('in.mov', 'out.wav', { from: 2, to: 9.5 });
  for (const x of ['-vn', '-ac', '1', '-ar', '24000', '-sample_fmt', 's16', '-af']) assert.ok(a.includes(x), x);
  assert.deepEqual(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 4), ['-ss', '2', '-t', '7.5']);
  assert.ok(!convertArgs('in', 'out', {}).includes('-ss'));
});

test('lengthProblem: 3-15 s', () => {
  assert.equal(lengthProblem(6), null);
  assert.match(lengthProblem(1.2)!, /1\.2 s/);
  assert.match(lengthProblem(20)!, /From\/To/);
});

test('prepareClip: a voice memo with silence around it becomes a trimmed pending clip with the guessed words', async () => {
  const dir = tmpDir();
  const pending = await prepareClip(fs.createReadStream(await memo(dir, 6)), 'km', {}, { dir, guess: guessed });
  assert.ok(pending.seconds >= 5.8 && pending.seconds <= 6.3, `trimmed to the tone: ${pending.seconds}`);
  assert.equal(pending.guess, 'សួស្តី ខ្ញុំ');
  const p = pendingFiles('km', dir);
  assert.ok(fs.existsSync(p.wav));
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('.upload-') || f.startsWith('.convert-')).length, 0, 'no leftovers');
  assert.equal(hasSavedClip('km', dir), false, 'nothing is saved before Save');
});

test('prepareClip: From/To picks a piece of a longer recording', async () => {
  const dir = tmpDir();
  const pending = await prepareClip(fs.createReadStream(await memo(dir, 30, 0)), 'km', { from: 5, to: 13 }, { dir, guess: guessed });
  assert.ok(pending.seconds >= 7.8 && pending.seconds <= 8.2, `${pending.seconds}`);
});

test('prepareClip: too short, too long, silent and not-audio files are refused; the saved clip stays', async () => {
  const dir = tmpDir();
  const s = savedFiles('km', dir);
  fs.writeFileSync(s.wav, 'old clip');
  fs.writeFileSync(s.txt, 'old words');
  await assert.rejects(prepareClip(fs.createReadStream(await memo(dir, 1)), 'km', {}, { dir, guess: guessed }), /\d\.\d s: it needs at least 3 s/);
  await assert.rejects(prepareClip(fs.createReadStream(await memo(dir, 20)), 'km', {}, { dir, guess: guessed }), /(19|20)\.\d s long/);
  await assert.rejects(prepareClip(fs.createReadStream(await memo(dir, 0, 3)), 'km', {}, { dir, guess: guessed }), (e: Error) => e instanceof VoiceError);
  await assert.rejects(prepareClip(Readable.from([Buffer.from('just some text')]), 'km', {}, { dir, guess: guessed }), /No sound could be read/);
  await assert.rejects(prepareClip(Readable.from([]), 'km', {}, { dir, guess: guessed }), /empty/);
  await assert.rejects(prepareClip(Readable.from([Buffer.alloc(2000)]), 'km', {}, { dir, guess: guessed, maxBytes: 1000 }), (e: VoiceError) => e.status === 413);
  assert.equal(fs.readFileSync(s.wav, 'utf8'), 'old clip');
  assert.equal(fs.readFileSync(s.txt, 'utf8'), 'old words');
  assert.ok(!fs.existsSync(pendingFiles('km', dir).wav));
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('.upload-') || f.startsWith('.convert-')).length, 0);
});

test('prepareClip: an oversized first chunk closes the upload before cleanup', async (t) => {
  const dir = tmpDir();
  const { createWriteStream } = fs;
  const { rm } = fs.promises;
  const events: string[] = [];
  t.mock.method(fs, 'createWriteStream', (file: fs.PathLike) => {
    const stream = createWriteStream(file);
    stream.once('close', () => events.push('close'));
    return stream;
  });
  t.mock.method(fs.promises, 'rm', (file: string, options: fs.RmOptions) => {
    if (file.endsWith('.part')) events.push('remove');
    return rm(file, options);
  });

  await assert.rejects(prepareClip(Readable.from([Buffer.alloc(2)]), 'km', {}, { dir, maxBytes: 1 }), { status: 413 });
  assert.deepEqual(events, ['close', 'remove']);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('prepareClip: a failed guess leaves an empty box and says to type the words', async () => {
  const dir = tmpDir();
  const pending = await prepareClip(fs.createReadStream(await memo(dir, 5)), 'km', {}, { dir, guess: async () => ({ error: 'no local Whisper model' }) });
  assert.equal(pending.guess, '');
  assert.match(pending.note!, /type them yourself/);
});

test('saveClip: needs the tick and the words, then replaces the saved clip and clears the pending one', async () => {
  const dir = tmpDir();
  await assert.rejects(saveClip('km', 'words', true, dir), /upload one first/);
  await prepareClip(fs.createReadStream(await memo(dir, 5)), 'km', {}, { dir, guess: guessed });
  await assert.rejects(saveClip('km', 'words', false, dir), /own voice/);
  await assert.rejects(saveClip('km', '   ', true, dir), /exactly what is said/);
  await assert.rejects(saveClip('km', 'x'.repeat(1001), true, dir), /over 1000/);
  assert.deepEqual(await saveClip('km', ' សួស្តី \n ខ្ញុំ ', true, dir), { words: 'សួស្តី ខ្ញុំ' });
  assert.equal(fs.readFileSync(savedFiles('km', dir).txt, 'utf8'), 'សួស្តី ខ្ញុំ\n');
  assert.ok(hasSavedClip('km', dir));
  const st = await voiceState('km', dir);
  assert.equal(st.pending, null);
  assert.equal(st.saved!.words, 'សួស្តី ខ្ញុំ');
  assert.ok(st.saved!.seconds >= 4.8 && st.saved!.seconds <= 5.3);
});
