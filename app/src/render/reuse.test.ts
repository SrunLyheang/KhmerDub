import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions, type Options } from './options.js';
import { readProgress, writeProgress, type Episode } from '../core/progress.js';
import { capDubbingCache, sweepScratch } from '../core/cache.js';
import crypto from 'node:crypto';
import { currentHashes, dropDubNote, reusePlan, seedWork, stageKeys, takeReusedDub } from './reuse.js';

const H = { glossary: 'g', style: 's' };
const withOptions = (f: (o: Options) => void): Options => {
  const o = structuredClone(defaultOptions);
  f(o);
  return o;
};
const reused = (a: Options, b: Options) => reusePlan(a, b, H).stages.filter((s) => s.reused).map((s) => s.stage);

test('reusePlan: a changed setting redoes its stage and every later one, nothing before it', () => {
  const base = defaultOptions;
  assert.deepEqual(reused(base, base), ['split', 'recognize', 'translate', 'dub']);
  assert.deepEqual(reused(base, withOptions((o) => (o.subtitles.style = 'box'))), ['split', 'recognize', 'translate', 'dub']);
  assert.deepEqual(reused(base, withOptions((o) => (o.voice.role = 'km-KH-PisethNeural'))), ['split', 'recognize', 'translate']);
  assert.deepEqual(reused(base, withOptions((o) => (o.translation.engine = 'google'))), ['split', 'recognize']);
  assert.deepEqual(reused(base, withOptions((o) => (o.recognition.model = 'tiny'))), ['split']);
  assert.deepEqual(reused(base, withOptions((o) => (o.audio.separateVocals = !base.audio.separateVocals))), []);
  assert.equal(reusePlan(base, withOptions((o) => (o.episodes.maxMin = 30)), H).sameParts, false);
  assert.deepEqual(reused(base, withOptions((o) => (o.episodes.maxMin = 30))), []);
  assert.deepEqual(reused(base, withOptions((o) => (o.audio.loudness = true))), ['split', 'recognize', 'translate', 'dub']);
  const steady = withOptions((o) => Object.assign(o.audio, { timing: 'overlap', ttsSpeedup: false, slowVideo: false }));
  const noSpeed = withOptions((o) => Object.assign(o.audio, { ttsSpeedup: false, slowVideo: false }));
  assert.deepEqual(reused(noSpeed, steady), ['split', 'recognize', 'translate']);
  assert.deepEqual(reused(base, withOptions((o) => (o.audio.cutPauses = true))), ['split', 'recognize', 'translate', 'dub']);
});

test('reusePlan: a new glossary or style retranslates', () => {
  const stages = reusePlan(defaultOptions, defaultOptions, { glossary: 'other', style: 's' }).stages;
  assert.equal(stages.filter((s) => s.reused).length, 4);
});

const ep = (id: string, start: number, end: number, status: Episode['status'] = 'done'): Episode => ({ id, title: id, start, end, file: `episodes/${id}.mp4`, status, missingClips: 2 });

async function twoJobs(newOptions: Options) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reuse-'));
  const old = 'local-aaaaaaaa';
  const next = 'local-aaaaaaaa-r2';
  const work = path.join(d, old, 'work', 'ep01');
  fs.mkdirSync(work, { recursive: true });
  for (const f of ['vocal.wav', 'instrument.wav', 'en.srt', 'en.fixed', 'km.srt', 'speaker.json', 'ep01.mp4', 'km.m4a', 'ep01.even.mp4', 'genders.json']) fs.writeFileSync(path.join(work, f), f);
  const base = { url: 'u', durationSec: 60, createdAt: '2026-10-21T00:00:00.000Z' };
  await writeProgress({ ...base, videoId: old, title: 'Film', options: defaultOptions, episodes: [ep('ep01', 0, 60)] }, d);
  await writeProgress({ ...base, videoId: next, title: 'Film (2)', options: newOptions, episodes: [ep('ep01', 0, 60, 'pending')], seedFrom: old }, d);
  return { d, old, next, work, nextWork: path.join(d, next, 'work', 'ep01') };
}

test('seedWork brings the unchanged stages, links the big files, copies the text, and notes what it kept', async () => {
  const j = await twoJobs(withOptions((o) => (o.subtitles.style = 'box')));
  const kept = await seedWork(j.next, j.d, H);
  assert.deepEqual(kept, ['split', 'recognize', 'translate', 'dub']);
  assert.equal(fs.statSync(path.join(j.nextWork, 'vocal.wav')).ino, fs.statSync(path.join(j.work, 'vocal.wav')).ino);
  assert.notEqual(fs.statSync(path.join(j.nextWork, 'km.srt')).ino, fs.statSync(path.join(j.work, 'km.srt')).ino);
  assert.equal(fs.existsSync(path.join(j.nextWork, 'ep01.even.mp4')), false);
  assert.ok(fs.existsSync(path.join(j.nextWork, 'en.fixed')));
  const p = (await readProgress(j.next, j.d))!;
  assert.equal(p.seedFrom, undefined);
  assert.deepEqual(p.reuse, { from: 'Film', stages: ['split', 'recognize', 'translate', 'dub'] });
  const dub = takeReusedDub(j.nextWork)!;
  assert.deepEqual([path.basename(dub.output), path.basename(dub.targetSrt), dub.missingClips], ['ep01.mp4', 'km.srt', 2]);
  assert.ok(takeReusedDub(j.nextWork));
  dropDubNote(j.nextWork);
  assert.equal(takeReusedDub(j.nextWork), null);
  fs.rmSync(j.d, { recursive: true, force: true });
});

test('seedWork: a new voice keeps translation but not the dub; the translation check keeps no dub either', async () => {
  const voice = await twoJobs(withOptions((o) => (o.voice.role = 'km-KH-PisethNeural')));
  assert.deepEqual(await seedWork(voice.next, voice.d, H), ['split', 'recognize', 'translate']);
  assert.equal(takeReusedDub(voice.nextWork), null);
  const review = await twoJobs(withOptions((o) => (o.translation.review = true)));
  assert.deepEqual(await seedWork(review.next, review.d, H), ['split', 'recognize', 'translate']);
  fs.rmSync(voice.d, { recursive: true, force: true });
  fs.rmSync(review.d, { recursive: true, force: true });
});

test('seedWork: a part cut elsewhere, or not finished, brings nothing; the job is still released', async () => {
  const j = await twoJobs(defaultOptions);
  const p = (await readProgress(j.next, j.d))!;
  await writeProgress({ ...p, episodes: [ep('ep01', 0, 45, 'pending')] }, j.d);
  assert.deepEqual(await seedWork(j.next, j.d, H), []);
  assert.equal(fs.existsSync(j.nextWork), false);
  const after = (await readProgress(j.next, j.d))!;
  assert.equal(after.seedFrom, undefined);
  assert.equal(after.reuse, undefined);
  fs.rmSync(j.d, { recursive: true, force: true });
});

test('sweepScratch trashes numbered folders older than a day and leaves caches and fresh ones', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
  const tmp = path.join(d, 'tmp');
  const trash = path.join(d, 'trash');
  fs.mkdirSync(trash);
  for (const n of ['111', '222', 'dubbing_cache', 'translate_cache']) fs.mkdirSync(path.join(tmp, n), { recursive: true });
  const old = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  fs.utimesSync(path.join(tmp, '111'), old, old);
  fs.utimesSync(path.join(tmp, 'dubbing_cache'), old, old);
  sweepScratch(tmp, trash);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['222', 'dubbing_cache', 'translate_cache']);
  assert.deepEqual(fs.readdirSync(trash), ['111']);
  fs.rmSync(d, { recursive: true, force: true });
});

test('capDubbingCache removes the oldest clips until the folder fits', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
  for (const [i, name] of ['a', 'b', 'c'].entries()) {
    fs.writeFileSync(path.join(d, `${name}.wav`), 'x'.repeat(100));
    const t = new Date(Date.now() - (3 - i) * 1000);
    fs.utimesSync(path.join(d, `${name}.wav`), t, t);
  }
  assert.equal(capDubbingCache(d, 150), 2);
  assert.deepEqual(fs.readdirSync(d), ['c.wav']);
  assert.equal(capDubbingCache(d, 150), 0);
  fs.rmSync(d, { recursive: true, force: true });
});

test('seedWork: a km.srt fixed after the dub was made keeps no dub; a bad reuse note means "make the dub"', async () => {
  const j = await twoJobs(withOptions((o) => (o.subtitles.style = 'box')));
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(j.work, 'km.srt'), later, later);
  assert.deepEqual(await seedWork(j.next, j.d, H), ['split', 'recognize', 'translate']);
  fs.writeFileSync(path.join(j.nextWork, 'reuse-dub.json'), '{oops');
  assert.equal(takeReusedDub(j.nextWork), null);
  assert.equal(fs.existsSync(path.join(j.nextWork, 'reuse-dub.json')), false);
  fs.rmSync(j.d, { recursive: true, force: true });
});

test('reusePlan: compares the glossary the earlier render used, not today\'s', () => {
  const now = { glossary: 'new', style: 's' };
  const kept = (fromH: typeof H) => reusePlan(defaultOptions, defaultOptions, now, fromH).stages.filter((s) => s.reused).map((s) => s.stage);
  assert.deepEqual(kept(now), ['split', 'recognize', 'translate', 'dub']);
  assert.deepEqual(kept(H), ['split', 'recognize']);
});

test('a render from before the dub version keeps its translation but redoes the dub', () => {
  const { stages } = reusePlan(defaultOptions, defaultOptions, { glossary: 'g', style: 's', dub: '2' }, { glossary: 'g', style: 's' });
  assert.deepEqual(stages.filter((s) => s.reused).map((s) => s.stage), ['split', 'recognize', 'translate']);
});

test('a render made before the sync repairs (dub version 2) redoes its dub, so the repairs run on Render again', () => {
  const now = currentHashes();
  const { stages } = reusePlan(defaultOptions, defaultOptions, now, { ...now, dub: '2' });
  assert.deepEqual(stages.filter((s) => s.reused).map((s) => s.stage), ['split', 'recognize', 'translate']);
});

test('a render made before the dub catch-up (dub version 3) redoes its dub', () => {
  const now = currentHashes();
  const { stages } = reusePlan(defaultOptions, defaultOptions, now, { ...now, dub: '3' });
  assert.deepEqual(stages.filter((s) => s.reused).map((s) => s.stage), ['split', 'recognize', 'translate']);
});

test('orchestrator stamps hashes only on a job that has not run yet', async () => {
  const { runJobById } = await import('./orchestrator.js');
  const run = async (status: Episode['status']) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-'));
    const id = 'local-bbbbbbbb';
    await writeProgress({ url: 'u', durationSec: 60, createdAt: '2026-10-21T00:00:00.000Z', videoId: id, title: 'F', options: defaultOptions, episodes: [ep('ep01', 0, 60, status)] }, d);
    await runJobById(id, { download: async () => ({ videoId: id }), plan: async () => {}, cutAll: async () => {}, processEpisode: async () => ({ ok: true }) as never }, { jobsDir: d, lockFile: path.join(d, 'lock') });
    const h = (await readProgress(id, d))!.hashes;
    fs.rmSync(d, { recursive: true, force: true });
    return h;
  };
  assert.ok(await run('pending'));
  assert.equal(await run('done'), undefined);
});

test('changing the subtitle template redoes only the burn (every stage is reused)', () => {
  const base = defaultOptions;
  assert.deepEqual(reused(base, withOptions((o) => (o.subtitles.template = 'neon'))), ['split', 'recognize', 'translate', 'dub']);
});

test('the voice marks (genders.json) come with the translation, as a copy, and not when the translation is redone', async () => {
  const kept = await twoJobs(withOptions((o) => (o.subtitles.style = 'box')));
  assert.ok((await seedWork(kept.next, kept.d, H)).includes('translate'));
  assert.equal(fs.readFileSync(path.join(kept.nextWork, 'genders.json'), 'utf8'), 'genders.json');
  assert.notEqual(fs.statSync(path.join(kept.nextWork, 'genders.json')).ino, fs.statSync(path.join(kept.work, 'genders.json')).ino);
  const redone = await twoJobs(withOptions((o) => (o.translation.engine = 'google')));
  assert.ok(!(await seedWork(redone.next, redone.d, H)).includes('translate'));
  assert.equal(fs.existsSync(path.join(redone.nextWork, 'genders.json')), false);
  fs.rmSync(kept.d, { recursive: true, force: true });
  fs.rmSync(redone.d, { recursive: true, force: true });
});

// In bed mode the background level is not in the dub (Node mixes it), so it is not in the dub key.
test('stageKeys: HQ separation redoes recognition; Spleeter keeps the old key', () => {
  const h = currentHashes();
  const base = structuredClone(defaultOptions); base.audio.separateVocals = true;
  const hq = structuredClone(base); hq.audio.hqSeparation = true;
  assert.notEqual(stageKeys(hq, h).recognize, stageKeys(base, h).recognize);
  const off = structuredClone(hq); off.audio.separateVocals = false; const offBase = structuredClone(base); offBase.audio.separateVocals = false;
  assert.equal(stageKeys(off, h).recognize, stageKeys(offBase, h).recognize);
});

test('unit 142 stageKeys: bed mode changes the dub key and ignores backgroundVolume; outside it the key is what it was', () => {
  const h = { ...H, dub: 'd' };
  const flat = withOptions((o) => { o.audio.separateVocals = true; o.audio.slowVideo = true; });
  const bed = withOptions((o) => { o.audio.separateVocals = true; o.audio.slowVideo = false; });
  const louder = withOptions((o) => { o.audio.separateVocals = true; o.audio.slowVideo = false; o.audio.backgroundVolume = 2; });
  assert.equal(stageKeys(bed, h).dub, stageKeys(louder, h).dub);
  assert.notEqual(stageKeys(bed, h).dub, stageKeys({ ...bed, audio: { ...bed.audio, separateVocals: false } }, h).dub);
  const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex');
  for (const o of [flat, defaultOptions]) {
    const k = stageKeys(o, h);
    assert.equal(k.dub, md5(JSON.stringify([k.translate, o.voice, o.audio.ttsSpeedup, o.audio.slowVideo, o.audio.backgroundVolume, h.dub, ...(o.audio.timing ? [o.audio.timing] : [])])));
  }
});
