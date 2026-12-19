import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipAss, CTA_MAX, DEFAULT_CTA, HOOK_MAX, inFilmOrder, makeClips, parseClipRequest, pickClips, problems, promptFor, readClipSet, renderClip, type ClipPart, type ClipPick } from './clips.js';
import { cutArgs } from './trim.js';
import { readCues, type Cue } from '../translate/review.js';

const cues = (ep: string): Cue[] => Array.from({ length: 30 }, (_, i) => ({ n: i + 1, start: i * 10_000 + 1_000, end: i * 10_000 + 6_000, zh: `${ep}中${i + 1}`, km: `ខ្មែរ${i + 1}` }));
const parts: ClipPart[] = [
  { ep: 'ep01', durationSec: 300, cues: cues('ep01') },
  { ep: 'ep02', durationSec: 300, cues: cues('ep02') },
];
const HOOK = 'តើនាងនឹងរកឃើញការពិតទេ?';
const good = (over: Record<string, unknown>[] = []) => ({
  clips: [
    { part: 'ep02', from: 3, to: 9, hook: HOOK, reason: 'a threat' },
    { part: 'ep01', from: 10, to: 16, hook: HOOK, reason: 'a reveal' },
    ...over,
  ],
});
const answers = (...bodies: unknown[]) => {
  let i = 0;
  return (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]) } }] }))) as unknown as typeof fetch;
};

test('request: count 1-5, AI length or up to 3 min, an end line of text, hook on or off', () => {
  assert.deepEqual(parseClipRequest({ count: 3, length: 'auto', cta: '  Watch {the} full\\ movie  ', hook: false }), { count: 3, length: 'auto', cta: 'Watch the full movie', hook: false });
  assert.deepEqual(parseClipRequest({ count: 1, length: '180', cta: '', hook: true }), { count: 1, length: '180', cta: '', hook: true });
  for (const count of [0, 6, 2.5, '3']) assert.match(parseClipRequest({ count, length: 'auto', cta: '', hook: false }) as string, /count/);
  for (const length of ['30', '60', '90', 60, 'toString', undefined]) assert.match(parseClipRequest({ count: 3, length, cta: '', hook: false }) as string, /length/);
  assert.match(parseClipRequest({ count: 3, length: 'auto', hook: false }) as string, /cta/);
  assert.match(parseClipRequest({ count: 3, length: 'auto', cta: 'x'.repeat(CTA_MAX + 1), hook: false }) as string, /cta/);
  assert.match(parseClipRequest({ count: 3, length: 'auto', cta: '' }) as string, /hook/);
});

test('prompt: a story with context, the length the story needs, every part and its lines; the hook only when asked', () => {
  const [system, user] = promptFor(parts, 1, 'auto', 'km', false);
  assert.match(user!.content, /^Pick exactly 1 teaser, each 60 to 300 seconds long\.\n\n/);
  assert.equal(system!.content, promptFor(parts, 3, '180', 'km', false)[0]!.content);
  assert.match(system!.content, /never in the middle of a conversation/);
  assert.match(system!.content, /who the main characters are and what is at stake/);
  assert.match(system!.content, /cliffhanger/);
  assert.match(system!.content, /how the movie ends/);
  assert.doesNotMatch(system!.content, /"hook"/);
  assert.match(user!.content, /Part ep01 \(300\.0 s\):\n1\. \[1\.0-6\.0s\] ep01中1 \| ខ្មែរ1/);
  assert.match(user!.content, /Part ep02 \(300\.0 s\):/);
  const [en, enUser] = promptFor(parts, 3, '180', 'en', true);
  assert.match(en!.content, new RegExp(`"hook": one short line in English \\(at most ${HOOK_MAX} letters`));
  assert.match(enUser!.content, /^Pick exactly 3 teasers, each 60 to 178 seconds long/);
});

test('answer: a good one passes; each mistake is named for DeepSeek', () => {
  const check = (d: unknown, count = 2, length: '180' | 'auto' = 'auto', lang: 'km' | 'en' = 'km', hook = true) => problems(d, parts, count, length, lang, hook);
  assert.deepEqual(check(good()), []);
  assert.match(check({})[0]!, /"clips"/);
  assert.match(check(good(), 3).join(), /exactly 3 clips; you gave 2/);
  assert.match(check({ clips: [{ ...good().clips[0], part: 'ep09' }] }, 1).join(), /"part" must be one of ep01, ep02/);
  assert.match(check({ clips: [{ ...good().clips[0], from: 99 }] }, 1).join(), /line numbers of part ep02/);
  assert.match(check({ clips: [{ ...good().clips[0], from: 9, to: 3 }] }, 1).join(), /must not come after/);
  assert.match(check({ clips: [{ ...good().clips[0], to: 5 }] }, 1).join(), /lines 3 to 5 of ep02 last 25\.5 seconds; a teaser must last 60 to 300/);
  assert.match(check({ clips: [{ ...good().clips[0], from: 1, to: 30 }] }, 1, '180').join(), /last 295\.5 seconds; a teaser must last 60 to 178/);
  assert.match(check(good([{ part: 'ep02', from: 8, to: 14, hook: HOOK }]), 3).join(), /Clips 1 and 3 overlap in ep02/);
  assert.deepEqual(check(good([{ part: 'ep02', from: 10, to: 16, hook: HOOK }]), 3), []);
  const hook = (h: unknown, lang: 'km' | 'en' = 'km') => check({ clips: [{ ...good().clips[0], hook: h }] }, 1, 'auto', lang).join();
  assert.match(hook(''), /short line of text/);
  assert.match(hook('ក'.repeat(HOOK_MAX + 1)), /keep it to 40/);
  assert.match(hook('តើ {\\b1} ទេ'), /braces/);
  assert.match(hook('สวัสดี'), /Thai/);
  assert.match(hook('Will she find out?'), /in Khmer/);
  assert.match(hook(HOOK, 'en'), /in English/);
  assert.equal(hook('Will she find out?', 'en'), '');
  assert.deepEqual(check({ clips: [{ part: 'ep02', from: 3, to: 9, reason: 'r' }] }, 1, 'auto', 'km', false), [], 'hook off: no hook needed');
});

test('pick: a wrong answer is sent back, the fixed one is used; never a usable answer → a plain message', async () => {
  const picks = await pickClips({ key: 'k', fetch: answers({ clips: [] }, good()) }, parts, 2, 'auto', 'km');
  assert.deepEqual(picks.map((p) => [p.part, p.from, p.to]), [['ep02', 3, 9], ['ep01', 10, 16]]);
  const quiet = await pickClips({ key: 'k', fetch: answers(good()) }, parts, 2, 'auto', 'km', false);
  assert.deepEqual(quiet.map((p) => p.hook), ['', ''], 'hook off: no hook kept even if DeepSeek wrote one');
  await assert.rejects(pickClips({ key: 'k', fetch: answers({ clips: [] }) }, parts, 2, 'auto', 'km'), /could not pick the teasers/);
  await assert.rejects(pickClips({ key: undefined }, parts, 2, 'auto', 'km'), /DeepSeek key/);
});

test('order: clips are numbered in film order with the seconds they cover', () => {
  const picks: ClipPick[] = [
    { part: 'ep02', from: 3, to: 6, hook: HOOK, reason: 'a threat' },
    { part: 'ep01', from: 10, to: 13, hook: HOOK, reason: 'a reveal' },
  ];
  const ordered = inFilmOrder(picks, parts);
  assert.deepEqual(ordered.map((c) => [c.n, c.ep, c.from]), [[1, 'ep01', 10], [2, 'ep02', 3]]);
  assert.deepEqual([ordered[1]!.start, ordered[1]!.end], [20.8, 56.3]);
});

test('text on the clip: hook over the first 3 s, end line over the last 3 s, away from the subtitles', () => {
  const ass = clipAss({ W: 1080, H: 1920, durationSec: 35.5, hook: HOOK, cta: DEFAULT_CTA.km, lang: 'km' });
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Style: Clip,Kantumruy Pro,104,&H00FFFFFF,&H50000000,&H50000000,-1,3,31,0,8,65,65,269/);
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:03\.00,Clip,\{\\fad\(150,250\)\}តើនាង/);
  assert.match(ass, /Dialogue: 0,0:00:32\.50,0:00:35\.50,Clip,\{\\fad\(250,0\)\}មើលរឿង/);
  const long = `${HOOK} តើគាត់ជានរណា?`;
  const lines = /Dialogue: 0,0:00:00\.00,[^\n]*\}(.*)/.exec(clipAss({ W: 1080, H: 1920, durationSec: 30, hook: long, cta: '', lang: 'km' }))![1]!.split('\\N');
  assert.equal(lines.length, 2);
  assert.equal(lines.join('').replace(/ /g, ''), long.replace(/ /g, ''));
  assert.match(clipAss({ W: 1080, H: 1920, durationSec: 30, hook: HOOK, cta: 'x', lang: 'km', subtitlesOnTop: true }), /,2,65,65,422\n/);
  // No end line: one event only. Braces in the text never reach the ASS.
  const one = clipAss({ W: 540, H: 960, durationSec: 30, hook: 'Who {\\b1}is he?', cta: '  ', lang: 'en' });
  assert.equal(one.match(/^Dialogue:/gm)!.length, 1);
  assert.match(one, /\}Who b1is he\?$/m);
  const noHook = clipAss({ W: 540, H: 960, durationSec: 90, hook: '', cta: 'Watch', lang: 'en' });
  assert.deepEqual(noHook.match(/^Dialogue:.*$/gm), ['Dialogue: 0,0:01:27.00,0:01:30.00,Clip,{\\fad(250,0)}Watch']);
});

test('cut: without a filter there is no -vf; with one, it comes after the input', () => {
  assert.equal(cutArgs('in.mp4', 1, 2).includes('-vf'), false);
  const a = cutArgs('in.mp4', 1, 2, 'ass=x.ass');
  assert.equal(a[a.indexOf('-vf') + 1], 'ass=x.ass');
  assert.ok(a.indexOf('-vf') > a.indexOf('-i'));
});

function testPart(dir: string): string {
  const file = path.join(dir, 'ep01.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=540x960:d=80:r=25', '-f', 'lavfi', '-i', 'sine=d=80', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}
const seconds = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const gray = (f: string, at: number) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', f, '-frames:v', '1', '-vf', 'crop=540:300:0:0', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);

test('render: a real clip has the asked length and the hook burned at the top', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-'));
  const src = testPart(dir);
  const out = path.join(dir, 'ep01_clip1.mp4');
  await renderClip(src, out, 5, 30, clipAss({ W: 540, H: 960, durationSec: 25, hook: HOOK, cta: DEFAULT_CTA.km, lang: 'km' }));
  assert.ok(Math.abs(seconds(out) - 25) < 0.15, `length ${seconds(out)}`);
  assert.equal(fs.existsSync(`${out}.part.mp4`), false);
  const differ = (a: Buffer, b: Buffer) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]!) > 40 ? 1 : 0), 0);
  assert.ok(differ(gray(out, 1.5), gray(src, 6.5)) > 3000, 'hook burned in');
  assert.ok(differ(gray(out, 12), gray(src, 17)) < 500, 'nothing burned between the two lines');
  assert.ok(differ(gray(out, 24), gray(src, 29)) > 3000, 'end line burned in');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('make: DeepSeek picks, each clip is cut beside its part, the set is saved and read back', async () => {
  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-job-'));
  const out = path.join(job, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  const video = testPart(out);
  const ts = (sec: number) => `00:${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')},000`;
  const srt = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}\n${ts(i * 8 + 1)} --> ${ts(i * 8 + 5)}\nខ្មែរ${i + 1}\n`).join('\n');
  fs.writeFileSync(path.join(out, 'km.srt'), srt(9));
  fs.writeFileSync(path.join(out, 'source.srt'), srt(9));
  const lanes: number[] = [];
  const set = await makeClips(
    { key: 'k', fetch: answers({ clips: [{ part: 'ep01', from: 1, to: 9, hook: HOOK, reason: 'a threat' }] }) },
    { jobDir: job, parts: [{ ep: 'ep01', video, km: path.join(out, 'km.srt'), source: path.join(out, 'source.srt') }], count: 1, length: 'auto', cta: DEFAULT_CTA.km, lang: 'km', lane: async (fn) => (lanes.push(1), fn()) },
  );
  assert.deepEqual(lanes, [1], 'ffmpeg runs in the render line');
  assert.deepEqual(set.clips.map((c) => [c.n, c.file, c.start, c.end]), [[1, 'ep01_clip1.mp4', 0.8, 69.3]]);
  assert.ok(fs.existsSync(path.join(out, 'ep01_clip1.mp4')));
  assert.deepEqual(await readClipSet(job), set);
  fs.writeFileSync(path.join(job, 'clips.json'), JSON.stringify({ made: 'x', clips: [{ ep: '../x', file: 'a.mp4' }] }));
  assert.equal(await readClipSet(job), null, 'a file without the shape is not trusted');
  assert.equal(await readClipSet(path.join(job, 'none')), null);
  await assert.rejects(makeClips({ key: 'k' }, { jobDir: job, parts: [{ ep: 'ep01', video, km: path.join(job, 'missing.srt'), source: '' }], count: 1, length: 'auto', cta: '', lang: 'km' }), /no.*subtitle lines|No finished part/i);
  fs.rmSync(job, { recursive: true, force: true });
});

test('edit: lines inside a range; a teaser is made again to its new length and clips.json follows', async () => {
  const { editClip, linesIn } = await import('./clips.js');
  const cs: Cue[] = [1, 2, 3, 4].map((n) => ({ n, start: n * 10_000, end: n * 10_000 + 5_000, zh: '', km: `ខ្មែរ${n}` }));
  assert.deepEqual(linesIn(cs, 9.8, 35.3), { from: 1, to: 3 });
  assert.equal(linesIn(cs, 1, 5), null);

  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-edit-'));
  const out = path.join(job, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  const video = testPart(out);
  const ts = (sec: number) => `00:${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')},000`;
  const srt = Array.from({ length: 9 }, (_, i) => `${i + 1}\n${ts(i * 8 + 1)} --> ${ts(i * 8 + 5)}\nខ្មែរ${i + 1}\n`).join('\n');
  fs.writeFileSync(path.join(out, 'km.srt'), srt);
  fs.writeFileSync(path.join(out, 'source.srt'), srt);
  await makeClips({ key: 'k', fetch: answers({ clips: [{ part: 'ep01', from: 1, to: 9, reason: 'r' }] }) }, { jobDir: job, parts: [{ ep: 'ep01', video, km: path.join(out, 'km.srt'), source: path.join(out, 'source.srt') }], count: 1, length: 'auto', cta: DEFAULT_CTA.km, hook: false, lang: 'km' });
  const cues = readCues(srt, srt);
  const set = await editClip({ jobDir: job, n: 1, start: 16.8, end: 45.3, video, cues, lang: 'km' });
  const c = set.clips[0]!;
  assert.deepEqual([c.start, c.end, c.from, c.to], [16.8, 45.3, 3, 6]);
  assert.ok(c.edited);
  assert.deepEqual(await readClipSet(job), set);
  assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(out, 'ep01_clip1.mp4')]).toString()) - 28.5) < 0.15, 'the file has the new length');
  assert.match(fs.readFileSync(path.join(out, 'ep01_clip1.ass'), 'utf8'), /Dialogue: 0,0:00:25\.50,0:00:28\.50,Clip,\{\\fad\(250,0\)\}មើលរឿង/, 'the end line moved to the new end');
  await assert.rejects(editClip({ jobDir: job, n: 2, start: 10, end: 40, video, cues, lang: 'km' }), (e: Error & { status?: number }) => e.status === 404);
  await assert.rejects(editClip({ jobDir: job, n: 1, start: 10, end: 15, video, cues, lang: 'km' }), /at least 10 seconds/);
  await assert.rejects(editClip({ jobDir: job, n: 1, start: 10, end: 500, video, cues, lang: 'km' }), /inside the video/);
  fs.rmSync(job, { recursive: true, force: true });
});

test('hand: one clip of the asked seconds from the first line, set marked hand; bad seconds are refused', async () => {
  const { handClip } = await import('./clips.js');
  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-hand-'));
  const out = path.join(job, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  const video = testPart(out);
  const cues: Cue[] = [1, 2].map((n) => ({ n, start: n * 10_000, end: n * 10_000 + 5_000, zh: '', km: `ខ្មែរ${n}` }));
  const set = await handClip({ jobDir: job, ep: 'ep01', seconds: 15, cta: DEFAULT_CTA.km, video, cues, lang: 'km' });
  assert.equal(set.length, 'hand');
  assert.deepEqual([set.clips.length, set.clips[0]!.start, set.clips[0]!.end, set.clips[0]!.file], [1, 9.8, 24.8, 'ep01_clip1.mp4']);
  assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(out, 'ep01_clip1.mp4')]).toString()) - 15) < 0.15);
  for (const seconds of [5, 9999, '30']) await assert.rejects(handClip({ jobDir: job, ep: 'ep01', seconds, cta: '', video, cues, lang: 'km' }), (e: Error & { status?: number }) => e.status === 400);
  fs.rmSync(job, { recursive: true, force: true });
});
