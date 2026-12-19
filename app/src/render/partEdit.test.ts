import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeDuration } from '../media/ffprobe.js';
import { afterCuts, afterEdits, checkCuts, checkLineEdits, burnedKey, checkMusic, checkPartSpeed, checkSpeeds, checkSplits, checkTexts, editedCues, editSrt, foldSpeeds, keptSegments, lengthAfterEdits, mergePauses, readEdit, removedMs, stripPlan, type PartEdit, type TextOverlay } from './partEdit.js';
import { stripArgs, stripImage } from './editorStrip.js';
import { probeSize } from '../media/ffprobe.js';
import { run } from '../core/proc.js';
import { atempoChain, buildAss, burn, CUT_AUDIO_KBPS, cutFilters, editFilters, maxClustersFor, splitIntoCues, untangle, type Cue } from './subtitles.js';
import { readCues } from '../translate/review.js';

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n\n2\n00:00:03,000 --> 00:00:04,000\n\n\n3\n00:00:05,000 --> 00:00:06,000\nបី\n';
const CUES = [
  { n: 1, start: 1000, end: 2000 },
  { n: 2, start: 3000, end: 4000 },
  { n: 3, start: 5000, end: 6000 },
];
const edit = (lines: PartEdit['lines'], lineCount = 3): PartEdit => ({ lineCount, lines, saved: '' });

test('checkLineEdits: cleans the edits; whole ms; a line with no field is dropped', () => {
  assert.deepEqual(checkLineEdits({ '1': { start: 1100.4, colour: 'yellow' }, '3': {} }, CUES, 10_000), { '1': { start: 1100, colour: 'yellow' } });
  assert.deepEqual(checkLineEdits({ '2': { position: 'top', size: 'huge' } }, CUES, 10_000), { '2': { position: 'top', size: 'huge' } });
});

test('checkLineEdits: refuses unknown lines, fields and values, too short, outside the part, and overlaps', () => {
  assert.throws(() => checkLineEdits([], CUES, 10_000), /lines: must be/);
  assert.throws(() => checkLineEdits({ '4': { start: 1 } }, CUES, 10_000), /no line 4/);
  assert.throws(() => checkLineEdits({ '01': { start: 1 } }, CUES, 10_000), /no line 01/);
  assert.throws(() => checkLineEdits({ '1': { text: 'x' } }, CUES, 10_000), /unknown field text/);
  assert.throws(() => checkLineEdits({ '1': { colour: 'purple' } }, CUES, 10_000), /colour: one of/);
  assert.throws(() => checkLineEdits({ '1': { start: '1' } }, CUES, 10_000), /start must be a number/);
  assert.throws(() => checkLineEdits({ '1': { end: 1200 } }, CUES, 10_000), /shorter than 0.3 s/);
  assert.throws(() => checkLineEdits({ '1': { start: -5 } }, CUES, 10_000), /starts before the part/);
  assert.throws(() => checkLineEdits({ '3': { end: 6500 } }, CUES, 6_200), /ends after the part/);
  assert.throws(() => checkLineEdits({ '1': { end: 3100 } }, CUES, 10_000), /overlaps line 2/);
  assert.throws(() => checkLineEdits({ '2': { start: 1900 } }, CUES, 10_000), /overlaps line 1/);
  assert.deepEqual(checkLineEdits({ '1': { end: 3200 }, '2': { start: 3200 } }, CUES, 10_000), { '1': { end: 3200 }, '2': { start: 3200 } });
});

test('checkLineEdits: lines that already overlapped may keep that much overlap, not more', () => {
  const touching = [{ n: 1, start: 0, end: 2100 }, { n: 2, start: 2000, end: 3000 }];
  assert.deepEqual(checkLineEdits({ '2': { end: 3500 } }, touching, 10_000), { '2': { end: 3500 } });
  assert.throws(() => checkLineEdits({ '2': { start: 1900 } }, touching, 10_000), /overlaps line 1/);
});

test('editedCues: times and looks laid over the lines; the empty line stays out; a stale list is ignored', () => {
  const cues = editedCues(SRT, edit({ '1': { start: 1200, colour: 'red' }, '3': { position: 'top' } }));
  assert.deepEqual(cues, [
    { startMs: 1200, endMs: 2000, text: 'មួយ', style: { colour: 'red' } },
    { startMs: 5000, endMs: 6000, text: 'បី', style: { position: 'top' } },
  ]);
  assert.deepEqual(editedCues(SRT, edit({ '1': { start: 1200 } }, 7)), [
    { startMs: 1000, endMs: 2000, text: 'មួយ' },
    { startMs: 5000, endMs: 6000, text: 'បី' },
  ]);
});

test('a hidden line is not burned, captions off burns none; checkLineEdits keeps hidden', () => {
  assert.deepEqual(editedCues(SRT, edit({ '1': { hidden: true } })), [{ startMs: 5000, endMs: 6000, text: 'បី' }]);
  assert.deepEqual(editedCues(SRT, { ...edit({}), captions: false }), []);
  assert.deepEqual(checkLineEdits({ '1': { hidden: true } }, CUES, 10_000), { '1': { hidden: true } });
  assert.throws(() => checkLineEdits({ '1': { hidden: false } }, CUES, 10_000), /hidden must be true/);
  assert.equal(readEdit(JSON.stringify({ lineCount: 3, lines: {}, captions: false }))?.captions, false);
});

test('readEdit: a damaged file reads as no edits', () => {
  assert.equal(readEdit('{'), null);
  assert.equal(readEdit('{"lines":{}}'), null);
  assert.deepEqual(readEdit('{"lineCount":3,"lines":{"1":{"colour":"red"}},"saved":"x"}'), { lineCount: 3, lines: { '1': { colour: 'red' } }, splits: [], cuts: [], texts: [], speeds: [], saved: 'x' });
});

const plain: Cue[] = [{ startMs: 0, endMs: 1500, text: 'សួស្តី' }, { startMs: 2000, endMs: 3000, text: 'លាហើយ' }];

test('buildAss: no line style = the same file as before; a style puts its tags in the one leading block', () => {
  const before = buildAss(plain, 1080, 1920, { style: 'outline', position: 'bottom' });
  assert.equal(buildAss(plain.map((c) => ({ ...c })), 1080, 1920, { style: 'outline', position: 'bottom' }), before);
  assert.doesNotMatch(before, /\\an8|\\fs|\\1c/);
  const ass = buildAss([{ ...plain[0]!, style: { position: 'top', size: 'big', colour: 'yellow' } }, plain[1]!], 1080, 1920, { style: 'outline', position: 'bottom' });
  const [first, second] = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(first, 'Dialogue: 0,0:00:00.00,0:00:01.50,Default,{\\an8\\pos(540,230)\\fs86\\bord9\\1c&H4DE1FF&}សួស្តី');
  assert.equal(second, 'Dialogue: 0,0:00:02.00,0:00:03.00,Default,លាហើយ');
  const low = buildAss([{ ...plain[0]!, style: { position: 'bottom' } }], 1080, 1920, { style: 'outline', position: 'top', raised: true });
  assert.match(low, /\{\\an2\\pos\(540,1498\)\}សួស្តី/);
});

test('buildAss: on a blur strip a line keeps the strip unless it has its own place; the glow layer follows it', () => {
  const look = { style: 'outline', position: 'bottom', hide: 'blur', band: { top: 0.7, height: 0.1 }, glow: true } as const;
  const ass = buildAss([{ ...plain[0]!, style: { colour: 'cyan' } }, { ...plain[1]!, style: { position: 'top' } }], 1080, 1920, look);
  const d = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.match(d[1]!, /^Dialogue: 1,.*\{\\an5\\pos\(540,\d+\)\\1c&HFFE14D&\}សួស្តី$/);
  assert.match(d[2]!, /^Dialogue: 0,.*\{\\an8\\pos\(540,230\)\\bord\d+\\3c/);
  assert.match(d[3]!, /^Dialogue: 1,.*\{\\an8\\pos\(540,230\)\}លាហើយ$/);
});

test('splitIntoCues: a big line wraps to fewer letters per line and keeps its style', () => {
  const text = 'ថ្ងៃនេះយើងត្រូវតែរកឱ្យឃើញអ្នកដែលបានលួចខ្សែកនោះ ម្តាយរបស់ខ្ញុំឈឺធ្ងន់ណាស់';
  const normal = splitIntoCues({ startMs: 0, endMs: 6000, text }, 540, 960);
  const big = splitIntoCues({ startMs: 0, endMs: 6000, text, style: { size: 'huge' } }, 540, 960);
  const lines = (cs: Cue[]) => cs.flatMap((c) => c.text.split('\n')).length;
  assert.ok(lines(big) > lines(normal), `${lines(big)} > ${lines(normal)}`);
  assert.ok(big.every((c) => c.style?.size === 'huge'));
  assert.ok(maxClustersFor(540, 960) > 0);
  assert.deepEqual(untangle([{ startMs: 0, endMs: 1000, text: 'a', style: { colour: 'red' } }, { startMs: 0, endMs: 900, text: 'b' }]), [{ startMs: 0, endMs: 1000, text: 'a b', style: { colour: 'red' } }]);
});

test('burn() with an edit list makes the video, and the ASS has the moved time and the look', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partedit-'));
  const clip = path.join(dir, 'clip.mp4');
  const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=7', '-f', 'lavfi', '-i', 'sine=duration=7', '-shortest', '-pix_fmt', 'yuv420p', clip]);
  assert.equal(made.code, 0);
  const srt = path.join(dir, 'km.srt');
  fs.writeFileSync(srt, SRT);
  const out = path.join(dir, 'out', 'ep01.mp4');
  await burn(clip, srt, out, { style: 'outline', position: 'bottom' }, edit({ '1': { start: 1500 }, '3': { position: 'top', colour: 'green' } }));
  assert.ok((await probeDuration(out)) > 6.5);
  const ass = fs.readFileSync(path.join(dir, 'out', 'ep01.ass'), 'utf8');
  assert.match(ass, /Dialogue: 0,0:00:01\.50,0:00:02\.00,Default,មួយ/);
  assert.match(ass, /Dialogue: 0,0:00:05\.00,0:00:06\.00,Default,\{\\an8\\pos\(540,230\)\\1c&H6BE36B&\}បី/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkSplits and checkCuts: sorted, inside the part, no overlap, not too short, something left', () => {
  assert.deepEqual(checkSplits([5000, 1000.4, 5000], 10_000), [1000, 5000]);
  assert.throws(() => checkSplits([0], 10_000), /inside the part/);
  assert.deepEqual(checkCuts([{ start: 6000, end: 7000 }, { start: 1000, end: 2000.6 }], 10_000), [{ start: 1000, end: 2001 }, { start: 6000, end: 7000 }]);
  assert.deepEqual(checkCuts(undefined, 10_000), []);
  assert.throws(() => checkCuts([{ start: 1000, end: 1050 }], 10_000), /shorter than 0.1 s/);
  assert.throws(() => checkCuts([{ start: 1000, end: 3000 }, { start: 2500, end: 4000 }], 10_000), /overlaps/);
  assert.throws(() => checkCuts([{ start: 9000, end: 10_500 }], 10_000), /outside the part/);
  assert.throws(() => checkCuts([{ start: 0, end: 9500 }], 10_000), /at least 1 s/);
  assert.throws(() => checkCuts([{ start: 0, end: 900, x: 1 }], 10_000), /\{ start, end \}/);
  assert.equal(removedMs([{ start: 0, end: 900 }, { start: 2000, end: 2500 }]), 1400);
});

test('afterCuts and editSrt: a line before, inside, across and after a cut', () => {
  const cuts = [{ start: 2000, end: 4000 }];
  assert.deepEqual([1000, 2000, 3000, 4000, 6000].map((t) => afterCuts(t, cuts)), [1000, 2000, 2000, 2000, 4000]);
  const srt = '1\n00:00:01,000 --> 00:00:01,800\nក\n\n2\n00:00:02,500 --> 00:00:03,500\nខ\n\n3\n00:00:03,500 --> 00:00:05,000\nគ\n\n4\n00:00:06,000 --> 00:00:07,000\nឃ\n';
  const cut = readCues(editSrt(srt, cuts), '');
  assert.deepEqual(cut.map((c) => [c.n, c.start, c.end, c.km]), [[1, 1000, 1800, 'ក'], [2, 2000, 2000, ''], [3, 2000, 3000, 'គ'], [4, 4000, 5000, 'ឃ']]);
  assert.match(cutFilters(cuts).video, /^select='not\(between\(t,2\.000,4\.000\)\)',setpts=N\/FRAME_RATE\/TB$/);
});

// A full movie's pause trimming made 215 cuts; one select with 215 terms failed ("Error while parsing expression.
// Cannot allocate memory"): ffmpeg's parser refuses a sum of 100+ terms. The cuts go in groups of 50, one select
// each.
test('cutFilters: 215 cuts become 5 chained selects that ffmpeg accepts and that drop the right frames', async () => {
  const frameCuts = Array.from({ length: 215 }, (_, i) => ({ start: Math.max(0, i * 40 - 5), end: i * 40 + 5 }));
  const f = cutFilters(frameCuts);
  assert.equal(f.video.match(/select='/g)?.length, 5);
  assert.equal(f.audio.match(/aselect='/g)?.length, 5);
  assert.match(f.video, /,setpts=N\/FRAME_RATE\/TB$/);
  const out: string[] = [];
  const r = await run('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', 'testsrc=size=32x32:rate=25:duration=12', '-vf', f.video, '-f', 'null', '-'], { onStderrLine: (l) => out.push(l) });
  assert.equal(r.code, 0, out.slice(-5).join('\n'));
  assert.match(out.join('\n'), /frame=\s*85\b/);
});

test('burn() with a 2 s cut makes a 5 s video with sound; the line in the cut is gone with it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partcut-'));
  const clip = path.join(dir, 'clip.mp4');
  assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=7', '-f', 'lavfi', '-i', 'sine=duration=7', '-shortest', '-pix_fmt', 'yuv420p', clip])).code, 0);
  const srt = path.join(dir, 'km.srt');
  fs.writeFileSync(srt, SRT);
  const out = path.join(dir, 'ep01.mp4');
  await burn(clip, srt, out, { style: 'outline', position: 'bottom' }, { ...edit({}), cuts: [{ start: 2500, end: 4500 }] });
  const len = await probeDuration(out);
  assert.ok(Math.abs(len - 5) < 0.15, `length ${len}`);
  const types: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out], { onStdoutLine: (l) => types.push(l.trim()) });
  assert.deepEqual(types.sort(), ['audio', 'video']);
  fs.rmSync(dir, { recursive: true, force: true });
});

const TEXT = { id: 1, start: 0, end: 2000, text: 'ភាគ ២', x: 0.5, y: 0.2, size: 'big', colour: 'yellow', box: true };

test('checkTexts: cleans and refuses bad ids, duplicates, length, lines, Thai, place, time, fields', () => {
  assert.deepEqual(checkTexts([{ ...TEXT, text: '  ភាគ   ២ \n\n ថ្មី ' }], 10_000), [{ ...TEXT, text: 'ភាគ ២\nថ្មី' } as TextOverlay]);
  assert.deepEqual(checkTexts([{ id: 2, start: 0, end: 500, text: 'Hi', x: 0.1, y: 0.9 }], 10_000), [{ id: 2, start: 0, end: 500, text: 'Hi', x: 0.1, y: 0.9, size: 'normal', colour: 'white', box: false }]);
  assert.throws(() => checkTexts([{ ...TEXT, id: 0 }], 10_000), /id 1 to 999/);
  assert.throws(() => checkTexts([TEXT, TEXT], 10_000), /used twice/);
  assert.throws(() => checkTexts([{ ...TEXT, text: 'x'.repeat(201) }], 10_000), /1 to 200/);
  assert.throws(() => checkTexts([{ ...TEXT, text: 'a\nb\nc\nd\ne' }], 10_000), /at most 4 lines/);
  assert.throws(() => checkTexts([{ ...TEXT, text: 'สวัสดี' }], 10_000), /Thai/);
  assert.equal(checkTexts([{ ...TEXT, text: 'สวัสดี' }], 10_000, 'en')[0]!.text, 'สวัสดี');
  assert.throws(() => checkTexts([{ ...TEXT, x: 1 }], 10_000), /x must be/);
  assert.throws(() => checkTexts([{ ...TEXT, end: 200 }], 10_000), /shorter/);
  assert.throws(() => checkTexts([{ ...TEXT, end: 20_000 }], 10_000), /outside the part/);
  assert.throws(() => checkTexts([{ ...TEXT, font: 'x' }], 10_000), /unknown field font/);
  assert.throws(() => checkTexts([{ ...TEXT, colour: 'pink' }], 10_000), /colour: one of/);
});

test('buildAss with texts: their events and only the styles they use; without texts the file is unchanged', () => {
  const look = { style: 'outline', position: 'bottom' } as const;
  assert.equal(buildAss(plain, 1080, 1920, look, 1920, 1920, []), buildAss(plain, 1080, 1920, look));
  const boxed = buildAss(plain, 1080, 1920, look, 1920, 1920, [TEXT as TextOverlay]);
  assert.match(boxed, /^Style: Box,Kantumruy Pro,69,/m);
  assert.doesNotMatch(boxed, /^Style: Text,/m);
  assert.match(boxed, /^Dialogue: 5,0:00:00\.00,0:00:02\.00,Box,\{\\an5\\pos\(540,384\)\\fs86\\bord26\\1c&H4DE1FF&\}ភាគ ២$/m);
  const plainText = buildAss(plain, 1080, 1920, look, 1920, 1920, [{ ...(TEXT as TextOverlay), box: false, text: 'a {b}\nc' }]);
  assert.match(plainText, /^Style: Text,/m);
  assert.match(plainText, /,Text,\{[^}]*\}a b\\Nc$/m);
});

test('burn() with a boxed Khmer text makes the video and puts the text in the ASS', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parttext-'));
  const clip = path.join(dir, 'clip.mp4');
  assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-shortest', '-pix_fmt', 'yuv420p', clip])).code, 0);
  const srt = path.join(dir, 'km.srt');
  fs.writeFileSync(srt, '1\n00:00:00,500 --> 00:00:02,000\nសួស្តី\n');
  const out = path.join(dir, 'ep01.mp4');
  await burn(clip, srt, out, { style: 'outline', position: 'bottom' }, { lineCount: 1, lines: {}, texts: [TEXT as TextOverlay], saved: '' });
  assert.ok((await probeDuration(out)) > 2.5);
  assert.match(fs.readFileSync(path.join(dir, 'ep01.ass'), 'utf8'), /,Box,.*ភាគ ២/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('stripPlan: at most 300 frames, at least 2 s apart; the wave 20 px a second within 2 000-16 000 px', () => {
  assert.deepEqual(stripPlan(40), { step: 2, count: 20, waveWidth: 2000 });
  assert.deepEqual(stripPlan(1200), { step: 4, count: 300, waveWidth: 16_000 });
  assert.deepEqual(stripPlan(301), { step: 2, count: 151, waveWidth: 6020 });
});

test('stripImage makes the filmstrip and the wave from a real clip, keeps them, and makes them again for a newer video', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-'));
  const clip = path.join(dir, 'dubbed.mp4');
  assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=duration=12', '-shortest', '-pix_fmt', 'yuv420p', '-g', '25', clip])).code, 0);
  const frames = await stripImage('frames', clip, dir, 12);
  const wave = await stripImage('wave', clip, dir, 12);
  assert.deepEqual(await probeSize(frames), { width: 60 * 6, height: 108 });
  assert.deepEqual(await probeSize(wave), { width: 2000, height: 64 });
  const made = fs.statSync(frames).mtimeMs;
  assert.equal(await stripImage('frames', clip, dir, 12), frames);
  assert.equal(fs.statSync(frames).mtimeMs, made, 'kept, not made again');
  fs.utimesSync(clip, new Date(), new Date(Date.now() + 60_000));
  await stripImage('frames', clip, dir, 12);
  assert.ok(fs.statSync(frames).mtimeMs > made, 'made again for a newer video');
  assert.match(stripArgs('wave', 'a.mp4', 'b.png', 12).join(' '), /showwavespic=s=2000x64/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkSpeeds: sorted, rounded, inside the part, 0.5 to 4 with 2 decimals, no 1×, no overlap', () => {
  assert.deepEqual(checkSpeeds(undefined, 10_000), []);
  assert.deepEqual(checkSpeeds([{ start: 6000, end: 8000, speed: 0.5 }, { start: 1000.4, end: 3000, speed: 1.25 }], 10_000), [{ start: 1000, end: 3000, speed: 1.25 }, { start: 6000, end: 8000, speed: 0.5 }]);
  assert.deepEqual(checkSpeeds([{ start: 0, end: 10_000, speed: 2 }], 10_000), [{ start: 0, end: 10_000, speed: 2 }]);
  assert.deepEqual(checkSpeeds([{ start: 0, end: 1000, speed: 4 }], 10_000), [{ start: 0, end: 1000, speed: 4 }]);
  for (const speed of [0.4, 4.5, 1.234, 1, '1.5', NaN]) assert.throws(() => checkSpeeds([{ start: 0, end: 1000, speed }], 10_000), /speeds\[0\]/);
  assert.throws(() => checkSpeeds([{ start: 0, end: 1000, speed: 2, x: 1 }], 10_000), /start, end, speed/);
  assert.throws(() => checkSpeeds([{ start: 9000, end: 11_000, speed: 2 }], 10_000), /outside the part/);
  assert.throws(() => checkSpeeds([{ start: 1000, end: 1050, speed: 2 }], 10_000), /shorter/);
  assert.throws(() => checkSpeeds([{ start: 1000, end: 3000, speed: 2 }, { start: 2000, end: 4000, speed: 1.5 }], 10_000), /overlaps/);
  assert.throws(() => checkSpeeds('x', 10_000), /a list/);
});

test('afterEdits: a 2 s stretch at 2× takes 1 s; a cut inside it is not counted twice; no speeds = afterCuts', () => {
  const sp = [{ start: 4000, end: 6000, speed: 2 }];
  assert.deepEqual([1000, 4000, 5000, 6000, 8000].map((t) => afterEdits(t, [], sp)), [1000, 4000, 4500, 5000, 7000]);
  const cuts = [{ start: 5000, end: 5500 }];
  assert.deepEqual([5000, 5200, 6000, 8000].map((t) => afterEdits(t, cuts, sp)), [4500, 4500, 4750, 6750]);
  assert.deepEqual([1000, 3000, 9000].map((t) => afterEdits(t, cuts)), [1000, 3000, 8500].map((t, i) => [afterCuts(1000, cuts), afterCuts(3000, cuts), afterCuts(9000, cuts)][i]!));
  assert.equal(lengthAfterEdits(10_000, cuts, [{ start: 0, end: 4000, speed: 0.5 }]), 13_500);
});

test('keptSegments: the kept stretches split at speed edges, a cut wins over a speed', () => {
  assert.deepEqual(keptSegments([{ start: 5000, end: 5500 }], [{ start: 4000, end: 6000, speed: 2 }], 10_000), [
    { start: 0, end: 4000, speed: 1 },
    { start: 4000, end: 5000, speed: 2 },
    { start: 5500, end: 6000, speed: 2 },
    { start: 6000, end: 10_000, speed: 1 },
  ]);
});

test('editSrt: the line after a sped-up stretch moves earlier', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nក\n\n2\n00:00:04,000 --> 00:00:06,000\nខ\n\n3\n00:00:07,000 --> 00:00:08,000\nគ\n';
  const out = readCues(editSrt(srt, [], [{ start: 4000, end: 6000, speed: 2 }]), '');
  assert.deepEqual(out.map((c) => [c.n, c.start, c.end, c.km]), [[1, 1000, 2000, 'ក'], [2, 4000, 5000, 'ខ'], [3, 6000, 7000, 'គ']]);
  const cuts = [{ start: 3000, end: 3500 }];
});

test('editFilters: no speed = cutFilters (the command of unit 84); speeds trim, retime and join each stretch', () => {
  const cuts = [{ start: 2000, end: 4000 }];
  assert.deepEqual(editFilters(cuts, [], 10_000), cutFilters(cuts));
  assert.equal(editFilters([], [], 10_000), null);
  const f = editFilters(cuts, [{ start: 6000, end: 8000, speed: 1.5 }], 10_000)!;
  assert.equal(f.video, 'split=4[v0][v1][v2][v3];[v0]trim=start=0.000:end=2.000,setpts=(PTS-STARTPTS)[w0];[v1]trim=start=4.000:end=6.000,setpts=(PTS-STARTPTS)[w1];[v2]trim=start=6.000:end=8.000,setpts=(PTS-STARTPTS)/1.5[w2];[v3]trim=start=8.000,setpts=(PTS-STARTPTS)[w3];[w0][w1][w2][w3]concat=n=4:v=1:a=0');
  assert.equal(f.audio, 'asplit=4[a0][a1][a2][a3];[a0]atrim=start=0.000:end=2.000,asetpts=PTS-STARTPTS[b0];[a1]atrim=start=4.000:end=6.000,asetpts=PTS-STARTPTS[b1];[a2]atrim=start=6.000:end=8.000,asetpts=PTS-STARTPTS,atempo=1.5[b2];[a3]atrim=start=8.000,asetpts=PTS-STARTPTS[b3];[b0][b1][b2][b3]concat=n=4:v=0:a=1');
  const fast = editFilters([], [{ start: 2000, end: 6000, speed: 4 }], 10_000)!;
  assert.match(fast.video, /setpts=\(PTS-STARTPTS\)\/4\[w1\]/);
  assert.match(fast.audio, /asetpts=PTS-STARTPTS,atempo=2,atempo=2\[b1\]/);
});

test('atempoChain keeps every step within 0.5× to 2×; up to 2× it is one step, as before', () => {
  assert.equal(atempoChain(1.5), 'atempo=1.5');
  assert.equal(atempoChain(2), 'atempo=2');
  assert.equal(atempoChain(0.5), 'atempo=0.5');
  assert.equal(atempoChain(4), 'atempo=2,atempo=2');
  assert.equal(atempoChain(3), 'atempo=2,atempo=1.5');
  assert.equal(atempoChain(2.5), 'atempo=2,atempo=1.25');
  assert.equal(atempoChain(3.46), 'atempo=2,atempo=1.73');
});

test('burn() with 4-6 s at 2× and a 1 s cut makes an 8 s video with sound; the ASS keeps the part\'s own times', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partspeed-'));
  const clip = path.join(dir, 'clip.mp4');
  assert.equal((await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=10', '-f', 'lavfi', '-i', 'anoisesrc=d=10:a=0.3,aformat=channel_layouts=stereo', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '320k', clip])).code, 0);
  const srt = path.join(dir, 'km.srt');
  fs.writeFileSync(srt, SRT);
  const out = path.join(dir, 'ep01.mp4');
  await burn(clip, srt, out, { style: 'outline', position: 'bottom' }, { ...edit({}), length: 10_000, cuts: [{ start: 8000, end: 9000 }], speeds: [{ start: 4000, end: 6000, speed: 2 }] });
  const len = await probeDuration(out);
  assert.ok(Math.abs(len - 8) < 0.15, `length ${len}`);
  const durs: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'csv=p=0', out], { onStdoutLine: (l) => durs.push(l.trim()) });
  assert.deepEqual(durs.map((l) => l.split(',')[0]).sort(), ['audio', 'video']);
  for (const l of durs) assert.ok(Math.abs(Number(l.split(',')[1]) - 8) < 0.2, `stream ${l}`);
  assert.match(fs.readFileSync(path.join(dir, 'ep01.ass'), 'utf8'), /0:00:05\.00/);
  const rate: string[] = [];
  await run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=bit_rate', '-of', 'csv=p=0', out], { onStdoutLine: (l) => rate.push(l.trim()) });
  assert.equal(CUT_AUDIO_KBPS, '256k');
  assert.ok(Number(rate[0]) > 200_000, `audio ${rate[0]} bit/s`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checkMusic: none, no music, a track from app/music/ only, volume 0.05 to 1', () => {
  const isTrack = (f: string) => f === 'Song.mp3';
  assert.equal(checkMusic(undefined, isTrack), undefined);
  assert.deepEqual(checkMusic({ file: null, volume: 0.2 }, isTrack), { file: null, volume: 0.2 });
  assert.deepEqual(checkMusic({ file: 'Song.mp3', volume: 0.123 }, isTrack), { file: 'Song.mp3', volume: 0.12 });
  assert.throws(() => checkMusic({ file: '../x.mp3', volume: 0.2 }, isTrack), /not in app\/music/);
  assert.throws(() => checkMusic({ file: null, volume: 2 }, isTrack), /between 0.05 and 1/);
});

test('voice level, part speed, folded speeds, the burned key', () => {
  const isTrack = (f: string) => f === 'a.mp3';
  assert.deepEqual(checkMusic({ file: 'a.mp3', volume: 0.2, voice: 1.5 }, isTrack), { file: 'a.mp3', volume: 0.2, voice: 1.5 });
  assert.deepEqual(checkMusic({ file: null, volume: 0.2, voice: 1 }, isTrack), { file: null, volume: 0.2 });
  assert.throws(() => checkMusic({ file: 'a.mp3', volume: 0.2, voice: 3 }, isTrack), /music.voice/);

  const speeds = [{ start: 0, end: 1000, speed: 1.5 }];
  assert.equal(checkPartSpeed(undefined, speeds), 1);
  assert.equal(checkPartSpeed(1.2, speeds), 1.2);
  assert.equal(checkPartSpeed(2, speeds), 2);
  assert.throws(() => checkPartSpeed(3, speeds), /speed 1: 1.5× with the part at 3×/);
  assert.throws(() => checkPartSpeed(4.5, []), /partSpeed/);

  assert.deepEqual(foldSpeeds([{ start: 1000, end: 2000 }], speeds, 1.2, 4000), [{ start: 0, end: 1000, speed: 1.8 }, { start: 2000, end: 4000, speed: 1.2 }]);
  assert.deepEqual(foldSpeeds([], speeds, undefined, 4000), speeds);
  assert.deepEqual(foldSpeeds([], [{ start: 0, end: 1000, speed: 0.5 }], 2, 4000), [{ start: 1000, end: 4000, speed: 2 }]);

  const edit: PartEdit = { lineCount: 2, lines: {}, saved: 'x' };
  const k = burnedKey(edit, 'srt', { a: 1 });
  assert.equal(burnedKey({ ...edit, music: { file: 'a.mp3', volume: 0.3 }, saved: 'y' }, 'srt', { a: 1 }), k); // Music and time do not count
  assert.notEqual(burnedKey(edit, 'srt changed', { a: 1 }), k);
  assert.notEqual(burnedKey({ ...edit, partSpeed: 1.2 }, 'srt', { a: 1 }), k);
});

test('mergePauses: keeps the owner\'s edit while the lines match, takes cuts/speeds/length from the new pauses', () => {
  const fresh: PartEdit = { lineCount: 3, length: 9000, lines: {}, cuts: [{ start: 1000, end: 2000 }], saved: 'new' };
  assert.equal(mergePauses(null, fresh), fresh);
  const old: PartEdit = {
    lineCount: 3, length: 10000, lines: { '1': { position: 'top' } }, texts: [{ id: 1, start: 0, end: 1000, text: 'ភាគ 1', x: 0.5, y: 0.1, size: 'normal', colour: 'white', box: true }], captions: false,
    music: { file: 'a.mp3', volume: 0.5 }, partSpeed: 1.2, cuts: [{ start: 5000, end: 6000 }], speeds: [{ start: 0, end: 500, speed: 2 }], saved: 'old',
  };
  assert.equal(mergePauses({ ...old, lineCount: 4 }, fresh), fresh);
  const m = mergePauses(old, fresh);
  assert.deepEqual(m.lines, old.lines);
  assert.deepEqual(m.texts, old.texts);
  assert.equal(m.captions, false);
  assert.deepEqual(m.music, old.music);
  assert.equal(m.partSpeed, 1.2);
  assert.deepEqual(m.cuts, fresh.cuts);
  assert.equal(m.length, 9000);
  assert.equal(m.saved, 'new');
  assert.equal('speeds' in m, false);
  const sped = mergePauses(old, { ...fresh, speeds: [{ start: 100, end: 900, speed: 3 }] });
  assert.deepEqual(sped.speeds, [{ start: 100, end: 900, speed: 3 }]);
});
