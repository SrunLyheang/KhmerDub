import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyse, loadMoods, loudness, measureTrack, moodsFor, moodsFile, RATE, refreshMoods, setOwnerMoods, spectrum, tempoOf, type Measured } from './moods.js';

const sec = (s: number) => new Float32Array(Math.round(s * RATE));
function clicks(bpm: number, s = 30): Float32Array {
  const x = sec(s);
  const every = (60 / bpm) * RATE;
  for (let b = 0; b * every < x.length; b++) {
    const at = Math.round(b * every);
    for (let i = 0; i < 0.005 * RATE && at + i < x.length; i++) x[at + i] = 0.8 * Math.sin((2 * Math.PI * 1000 * i) / RATE);
  }
  return x;
}
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
function chords(list: number[][], s = 24): Float32Array {
  const x = sec(s);
  for (let i = 0; i < x.length; i++) {
    const chord = list[Math.floor(i / RATE) % list.length]!;
    let v = 0;
    for (const n of chord) v += Math.sin((2 * Math.PI * hz(n) * i) / RATE);
    x[i] = (0.3 * v) / chord.length;
  }
  return x;
}
function noise(s: number, gain: number, smooth = 0): Float32Array {
  const x = sec(s);
  let seed = 7;
  let prev = 0;
  for (let i = 0; i < x.length; i++) {
    seed = (seed * 16807) % 2147483647;
    const w = seed / 2147483647 - 0.5;
    prev = smooth ? prev * smooth + w * (1 - smooth) : w;
    x[i] = gain * prev;
  }
  return x;
}

test('tempo: click tracks come back within 3 BPM, not at half or double', () => {
  for (const bpm of [72, 100, 120, 150]) {
    const t = tempoOf(clicks(bpm));
    assert.ok(Math.abs(t - bpm) <= 3, `${bpm} BPM measured as ${t.toFixed(1)}`);
  }
});

test('key: a major progression reads major, a minor one minor', () => {
  const major = spectrum(chords([[48, 60, 64, 67], [53, 65, 69, 72], [55, 67, 71, 74], [48, 60, 64, 67]]));
  const minor = spectrum(chords([[45, 57, 60, 64], [50, 62, 65, 69], [52, 64, 68, 71], [45, 57, 60, 64]]));
  assert.equal(major.mode, 'major');
  assert.equal(minor.mode, 'minor');
  assert.ok(major.modeStrength > 0.5 && minor.modeStrength > 0.5);
  const flat = spectrum(noise(10, 0.3));
  assert.ok(flat.modeStrength < major.modeStrength, 'noise has no clear key');
});

test('loudness and brightness: loud above quiet, white noise brighter than smoothed noise', () => {
  const loud = loudness(noise(5, 0.5));
  const quiet = loudness(noise(5, 0.02));
  assert.ok(loud.energy > quiet.energy + 20);
  assert.ok(spectrum(noise(5, 0.3)).brightness > 0.5);
  assert.ok(spectrum(noise(5, 0.3, 0.97)).brightness < 0.05);
  assert.deepEqual(loudness(sec(2)), { energy: -70, dynamics: 0 }, 'silence');
  const mixed = new Float32Array([...noise(5, 0.5), ...noise(5, 0.02)]);
  assert.ok(loudness(mixed).dynamics > 20);
});

const m = (over: Partial<Measured>): Measured => ({ energy: -22, dynamics: 10, tempo: 100, brightness: 0.08, mode: 'major', modeStrength: 0.6, ...over });
test('moods: the table in spec 78 on fixed numbers', () => {
  assert.equal(moodsFor(m({ tempo: 150, energy: -12, brightness: 0.2, mode: 'minor', modeStrength: 0.4 }))[0], 'action');
  assert.equal(moodsFor(m({ tempo: 110, energy: -16, brightness: 0.03, mode: 'minor', modeStrength: 0.8 }))[0], 'tense');
  assert.equal(moodsFor(m({ tempo: 66, energy: -30, brightness: 0.04, mode: 'minor', modeStrength: 0.8 }))[0], 'sad');
  assert.equal(moodsFor(m({ tempo: 85, energy: -27, brightness: 0.05, dynamics: 5, mode: 'major', modeStrength: 0.8 }))[0], 'romantic');
  assert.equal(moodsFor(m({ tempo: 128, energy: -18, brightness: 0.2, mode: 'major', modeStrength: 0.8 }))[0], 'happy');
  assert.equal(moodsFor(m({ tempo: 62, energy: -34, brightness: 0.1, dynamics: 4, mode: 'major', modeStrength: 0.35 }))[0], 'calm');
  assert.equal(moodsFor(m({ tempo: 140, energy: -31, brightness: 0.02, dynamics: 15, mode: 'minor', modeStrength: 0.3 }))[0], 'mysterious');
  for (const x of [m({}), m({ mode: 'minor' }), m({ tempo: 60, energy: -40 })]) assert.ok(moodsFor(x).length >= 1 && moodsFor(x).length <= 2);
});

test('analyse: rounded numbers, a mode and a tempo in range', () => {
  const a = analyse(new Float32Array([...clicks(120, 10)].map((v, i) => v + 0.05 * Math.sin((2 * Math.PI * 220 * i) / RATE))));
  assert.ok(a.tempo >= 60 && a.tempo <= 180);
  assert.ok(['major', 'minor'].includes(a.mode));
  assert.equal(a.energy, Math.round(a.energy * 10) / 10);
});

const fakeMeasure = (calls: string[]) => async (f: string): Promise<Measured> => {
  calls.push(path.basename(f));
  if (f.endsWith('broken.mp3')) throw new Error('could not decode broken.mp3');
  return m({ tempo: 150, energy: -12, brightness: 0.2 });
};

test('moods.json: new and changed files are measured, owner tags stay, broken files get an error, gone files drop out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moods-'));
  for (const f of ['a.mp3', 'b.mp3', 'broken.mp3']) fs.writeFileSync(path.join(dir, f), f);
  const calls: string[] = [];
  let r = await refreshMoods(dir, fakeMeasure(calls));
  assert.equal(r.measured, 3);
  assert.equal(r.moods['a.mp3']!.moods[0], 'action');
  assert.deepEqual(r.moods['broken.mp3']!.moods, []);
  assert.match(r.moods['broken.mp3']!.error!, /could not decode/);
  assert.ok(fs.existsSync(moodsFile(dir)));

  calls.length = 0;
  r = await refreshMoods(dir, fakeMeasure(calls));
  assert.deepEqual(calls, [], 'nothing changed: nothing measured');

  await setOwnerMoods('b.mp3', ['sad', 'calm'], dir);
  r = await refreshMoods(dir, fakeMeasure(calls));
  assert.deepEqual(r.moods['b.mp3']!.moods, ['sad', 'calm']);
  assert.equal(r.moods['b.mp3']!.by, 'owner');

  fs.writeFileSync(path.join(dir, 'b.mp3'), 'a new version of the file');
  r = await refreshMoods(dir, fakeMeasure(calls));
  assert.deepEqual(calls, ['b.mp3'], 'only the changed file');
  assert.equal(r.moods['b.mp3']!.by, 'app', 'the file changed, so it is measured again');

  fs.rmSync(path.join(dir, 'a.mp3'));
  r = await refreshMoods(dir, fakeMeasure(calls));
  assert.equal(r.moods['a.mp3'], undefined);
  assert.equal(loadMoods(dir)['a.mp3'], undefined);

  await assert.rejects(setOwnerMoods('b.mp3', ['angry'], dir), /moods/);
  await assert.rejects(setOwnerMoods('b.mp3', ['sad', 'calm', 'tense'], dir), /moods/);
  await assert.rejects(setOwnerMoods('b.mp3', ['sad', 'sad'], dir), /moods/);
  await assert.rejects(setOwnerMoods('../x.mp3', ['sad'], dir), /file/);
  fs.writeFileSync(moodsFile(dir), '{broken');
  assert.deepEqual(loadMoods(dir), {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('real ffmpeg: a generated 30 s track is decoded and measured', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moods-ff-'));
  const f = path.join(dir, 't.mp3');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=30', '-af', "volume='0.2+0.8*gt(mod(t,0.5),0.4)':eval=frame", '-c:a', 'libmp3lame', f]);
  const r = await measureTrack(f);
  assert.ok(Math.abs(r.tempo - 120) <= 4, `tempo ${r.tempo}`);
  assert.ok(r.energy < 0 && r.energy > -40);
  fs.rmSync(dir, { recursive: true, force: true });
});
