import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFinishedPart, partFiles, type FinishedPartSteps, type Recipe } from './finishedPart.js';
import { burnedKey, readEdit } from './partEdit.js';
import { defaultOptions, type Options } from './options.js';
import type { Progress } from '../core/progress.js';
import type { Look } from './subtitles.js';

const ID = 'local-0a1b2c3d';
const LOOK = { fontSize: 1 } as unknown as Look;
const srt = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},500\nline ${i + 1}\n`).join('\n');

function setup(audio: Partial<Options['audio']> = {}, burn = true) {
  const jobs = fs.mkdtempSync(path.join(os.tmpdir(), 'finished-'));
  const files = partFiles(jobs, ID, 'ep01', 'km');
  fs.mkdirSync(files.out, { recursive: true });
  fs.mkdirSync(path.join(files.job, 'work', 'ep01'), { recursive: true });
  fs.writeFileSync(files.srt, srt(2));
  fs.writeFileSync(files.video, 'old video');
  fs.writeFileSync(files.voiceOnly, 'voice');
  const dubbed = path.join(files.job, 'work', 'ep01', 'ep01.mp4');
  fs.writeFileSync(dubbed, 'dubbed');
  const options: Options = { ...defaultOptions, audio: { ...defaultOptions.audio, ...audio }, subtitles: { ...defaultOptions.subtitles, burn } };
  const p = { videoId: ID, options, episodes: [] } as unknown as Progress;
  const calls: string[] = [];
  const rel = (f: string) => (f.startsWith(files.out) ? path.relative(files.out, f) : f.startsWith(files.job) ? path.relative(files.job, f) : f);
  const steps: FinishedPartSteps = {
    burn: async (i, s, o) => void calls.push(`burn ${rel(i)} ${rel(s)} > ${rel(o)}`),
    hideOnly: async (i, o) => void calls.push(`hide ${rel(i)} > ${rel(o)}`),
    trim: async (i, o, at) => void calls.push(`trim ${rel(i)} > ${rel(o)} at ${at}`),
    musicAfterCuts: async (v, voice, t, m, loud, _dir, bed) => void calls.push(`music ${rel(v)} voice ${rel(voice)} length ${t.length} ${m ? 'with music' : 'no music'}${loud ? ' loud' : ''}${bed ? ' bed' : ''}`),
    filterVoice: async (v, f, o) => void calls.push(`filterVoice ${rel(v)} ${f} > ${rel(o)}`),
    voiceOnlyCopy: async (v, voice, o) => void calls.push(`voiceOnlyCopy ${rel(v)} ${rel(voice)} > ${rel(o)}`),
    muxSound: async (v, s, o) => (calls.push(`mux ${rel(v)} + ${rel(s)} > ${rel(o)}`), fs.writeFileSync(o, 'joined'), o),
    swapFile: async (a, b) => void calls.push(`swap ${rel(a)} > ${rel(b)}`),
    probe: async () => 9,
  };
  return { jobs, files, dubbed, p, calls, part: makeFinishedPart(steps) };
}
const edit = (more: object = {}) => JSON.stringify({ lineCount: 2, length: 9000, lines: {}, cuts: [{ start: 1000, end: 2000 }], saved: 'x', ...more });
const MUSIC = { music: { file: 'a.mp3', volume: 0.3 } };
const FILTER = "aselect='not(between(t,1.000,2.000))',asetpts=N/SR/TB,volume=1";

const reburns: { name: string; audio?: Partial<Options['audio']>; burn?: boolean; prep?: (s: ReturnType<typeof setup>) => void; sound?: boolean; want: string[]; fast?: boolean }[] = [
  { name: 'burn on, no edit', want: ['burn work/ep01/ep01.mp4 km.srt > ep01.mp4'] },
  { name: 'burn on, sound beside the picture (unit 114)', sound: true, want: ['mux work/ep01/ep01.mp4 + work/ep01/sound.m4a > work/ep01/ep01.sound.part.mp4', 'burn work/ep01/ep01.sound.part.mp4 km.srt > ep01.mp4'] },
  { name: 'burn on, editor music (unit 101)', prep: (s) => fs.writeFileSync(s.files.edit, edit(MUSIC)), want: [
    'burn work/ep01/ep01.mp4 km.srt > ep01.mp4',
    `filterVoice voice-only.m4a ${FILTER} > editor-voice.m4a`,
    'voiceOnlyCopy ep01.mp4 editor-voice.m4a > editor-voice.mp4', 'music editor-voice.mp4 voice voice-only.m4a length 9000 with music', 'swap editor-voice.mp4 > ep01.mp4'] },
  { name: 'only the editor music changed: sound only (unit 101)', fast: true, prep: (s) => {
    fs.writeFileSync(s.files.edit, edit(MUSIC));
    fs.writeFileSync(s.files.burned, JSON.stringify({ key: burnedKey(readEdit(edit(MUSIC)), srt(2), LOOK) }));
  }, want: [
    `filterVoice voice-only.m4a ${FILTER} > editor-voice.m4a`,
    'voiceOnlyCopy ep01.mp4 editor-voice.m4a > editor-voice.mp4', 'music editor-voice.mp4 voice voice-only.m4a length 9000 with music', 'swap editor-voice.mp4 > ep01.mp4'] },
  { name: 'cliffhanger-trimmed part: burn the full one, cut again', prep: (s) => (fs.writeFileSync(s.files.full, 'full'), fs.writeFileSync(s.files.fullSrt, srt(3))), want: ['burn work/ep01/ep01.mp4 km_full.srt > ep01_full.mp4', 'trim ep01_full.mp4 > ep01.mp4 at 9'] },
  { name: 'cliffhanger-trimmed with cuts and editor music', prep: (s) => (fs.writeFileSync(s.files.full, 'full'), fs.writeFileSync(s.files.fullSrt, srt(3)), fs.writeFileSync(s.files.edit, edit(MUSIC))), want: [
    'burn work/ep01/ep01.mp4 km_full.srt > ep01_full.mp4', 'trim ep01_full.mp4 > ep01.mp4 at 8',
    `filterVoice voice-only.m4a ${FILTER} > editor-voice.m4a`,
    'voiceOnlyCopy ep01.mp4 editor-voice.m4a > editor-voice.mp4', 'music editor-voice.mp4 voice voice-only.m4a length 9000 with music', 'swap editor-voice.mp4 > ep01.mp4'] },
  { name: 'cut pauses: music and loudness after the burn (unit 99)', audio: { cutPauses: true, loudness: true }, prep: (s) => fs.writeFileSync(s.files.edit, edit()), want: ['burn work/ep01/ep01.mp4 km.srt > ep01.mp4', 'music ep01.mp4 voice voice-only.m4a length 9000 no music loud'] },
  { name: 'sped-up pauses, no edit list: length from the dub (unit 104)', audio: { speedPauses: true }, want: ['burn work/ep01/ep01.mp4 km.srt > ep01.mp4', 'music ep01.mp4 voice voice-only.m4a length 9000 no music'] },
  { name: 'cut pauses but the part has its sound beside it: nothing after the burn', audio: { cutPauses: true }, sound: true, want: ['mux work/ep01/ep01.mp4 + work/ep01/sound.m4a > work/ep01/ep01.sound.part.mp4', 'burn work/ep01/ep01.sound.part.mp4 km.srt > ep01.mp4'] },
  { name: 'film background goes under the editor music (unit 142)', audio: { slowVideo: false }, prep: (s) => {
    fs.writeFileSync(s.files.edit, edit(MUSIC));
    fs.writeFileSync(path.join(s.files.out, 'bg.m4a'), 'bg');
    fs.writeFileSync(path.join(s.files.out, 'zh-speech.json'), '[[0,1]]');
  }, want: [
    'burn work/ep01/ep01.mp4 km.srt > ep01.mp4',
    `filterVoice voice-only.m4a ${FILTER} > editor-voice.m4a`,
    'voiceOnlyCopy ep01.mp4 editor-voice.m4a > editor-voice.mp4', 'music editor-voice.mp4 voice voice-only.m4a length 9000 with music bed', 'swap editor-voice.mp4 > ep01.mp4'] },
  { name: 'burned subtitles off: no video work', burn: false, want: [] },
];
for (const c of reburns) {
  test(`reburn: ${c.name}`, async () => {
    const s = setup(c.audio, c.burn ?? true);
    c.prep?.(s);
    if (c.fast) fs.utimesSync(s.files.video, new Date(0), new Date(0));
    const sound = c.sound ? path.join(s.files.job, 'work', 'ep01', 'sound.m4a') : null;
    const r = await s.part.reburn(s.files, await s.part.prepare(s.files, { p: s.p, epId: 'ep01', dubbed: s.dubbed, sound, look: LOOK }));
    assert.deepEqual(s.calls, c.want);
    assert.equal(r.soundOnly, c.fast === true);
    assert.equal(fs.existsSync(path.join(s.files.job, 'work', 'ep01', 'ep01.sound.part.mp4')), false); // The join never stays
    assert.equal(fs.existsSync(s.files.burned), c.burn !== false); // The picture's key after every burn
    fs.rmSync(s.jobs, { recursive: true, force: true });
  });
}

test('reburn with burned subtitles off brings the full subtitle in line with the fixed lines', async () => {
  const s = setup({}, false);
  fs.writeFileSync(s.files.full, 'full');
  fs.writeFileSync(s.files.fullSrt, srt(3));
  fs.writeFileSync(s.files.srt, srt(2).replace('line 1', 'fixed'));
  await s.part.reburn(s.files, await s.part.prepare(s.files, { p: s.p, epId: 'ep01', dubbed: s.dubbed, sound: null, look: LOOK }));
  assert.match(fs.readFileSync(s.files.fullSrt, 'utf8'), /fixed[\s\S]*line 3/);
  assert.deepEqual(s.calls, []);
  fs.rmSync(s.jobs, { recursive: true, force: true });
});

const renders: { name: string; recipe: (s: ReturnType<typeof setup>) => Partial<Recipe>; want: string[] }[] = [
  { name: 'burn', recipe: () => ({ picture: 'burn', after: null }), want: ['burn work/ep01/ep01.mp4 work/ep01/km.srt > ep01.mp4'] },
  { name: 'burned subtitles off: hide, logo or plain copy', recipe: () => ({ picture: 'hide', after: null }), want: ['hide work/ep01/ep01.mp4 > ep01.mp4'] },
  { name: 'music and loudness beside the picture', recipe: (s) => ({ picture: 'burn', after: null, sound: path.join(s.files.job, 'work', 'ep01', 'ep01.music.m4a') }), want: ['mux work/ep01/ep01.mp4 + work/ep01/ep01.music.m4a > work/ep01/ep01.sound.part.mp4', 'burn work/ep01/ep01.sound.part.mp4 work/ep01/km.srt > ep01.mp4'] },
  { name: 'pauses: burn with the edit, then music after the cuts', recipe: (s) => ({ picture: 'burn', edit: JSON.parse(edit()), after: { laid: { file: 'a.mp3', volume: 0.3 }, voice: path.join(s.files.job, 'work', 'ep01', 'km.m4a') }, loud: true }), want: ['burn work/ep01/ep01.mp4 work/ep01/km.srt > ep01.mp4', 'music ep01.mp4 voice work/ep01/km.m4a length 9000 with music loud'] },
];
for (const c of renders) {
  test(`make (render): ${c.name}`, async () => {
    const s = setup();
    await s.part.make(s.files, { src: s.dubbed, sound: null, srt: path.join(s.files.job, 'work', 'ep01', 'km.srt'), look: LOOK, edit: null, picture: 'burn', after: null, loud: false, bed: null, ...c.recipe(s) });
    assert.deepEqual(s.calls, c.want);
    fs.rmSync(s.jobs, { recursive: true, force: true });
  });
}

test('partFiles: the out/<ep>/ layout', () => {
  const f = partFiles('/j', ID, 'ep02', 'en');
  assert.deepEqual(f, {
    job: `/j/${ID}`, out: `/j/${ID}/out/ep02`, video: `/j/${ID}/out/ep02/ep02.mp4`, full: `/j/${ID}/out/ep02/ep02_full.mp4`, srt: `/j/${ID}/out/ep02/en.srt`,
    fullSrt: `/j/${ID}/out/ep02/en_full.srt`, source: `/j/${ID}/out/ep02/source.srt`, voice: `/j/${ID}/out/ep02/en.m4a`, voiceOnly: `/j/${ID}/out/ep02/voice-only.m4a`,
    edit: `/j/${ID}/out/ep02/edit.json`, burned: `/j/${ID}/out/ep02/burned.json`,
  });
});
