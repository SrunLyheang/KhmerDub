import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capBps } from '../media/encoder.js';
import { probeFps, probeSize } from '../media/ffprobe.js';
import { defaultOptions } from './options.js';
import type { PartEdit } from './partEdit.js';
import { buildAss, burn, burnInChunks, chunkArgs, chunkPlan, frameCap, lookOf, hideFilter, hideOnly, pictureFilter, upscale, fxFilter, holdForReading, maxClustersFor, parseSrt, splitIntoCues, untangle, wrapKhmer, type Cue } from './subtitles.js';

const SHORTISH = [
  'លោកម្ចាស់ សូមកុំខឹងនឹងនាងអី នាងមិនបានដឹងរឿងនេះទេ',
  'ថ្ងៃនេះយើងត្រូវតែរកឱ្យឃើញអ្នកដែលបានលួចខ្សែកនោះ',
  'ម្តាយរបស់ខ្ញុំឈឺធ្ងន់ណាស់ ខ្ញុំត្រូវការលុយដើម្បីព្យាបាលគាត់',
];
const width = (line: string) => [...new Intl.Segmenter('km', { granularity: 'grapheme' }).segment(line)].length;

const LONG_LINES = [
  'រហ័សឡើង ប្រធានប្រតិបត្តិមកដល់ហើយ ហើយចង់កក់កន្លែងទាំងមូល។ ឥឡូវនេះគ្រប់គ្នាកំពុងជិតភ្ញៀវ។ ផ្សារនេះគ្រាន់តែជាការពិភាក្សា ដូច្នេះវាជារឿងធម្មតា',
  'បងប្រុសទីបួនរបស់ខ្ញុំគឺជាអ្នករំលោភសាលាដ៏អាក្រក់ ដែលបានរបួសបងប្រុសសិស្សល្អបំផុតរបស់តួអង្គដឹកនាំ ហើយបានដាក់គាត់ចូលមន្ទីរពេទ្យ',
  'នៅក្នុងកម្មវិធីផ្សេងៗ នាងតែងតែផ្តោតលើតួប្រុសដឹកនាំ ប៉ុន្តែចុងក្រោយ នាងត្រូវបានប៉ះពាល់ដោយជំងឺ 우울증 និងស្លាប់ដោយការសម្លាប់ខ្លួន',
  'ទំនិញបាត់បង់អ្វីគ្រប់យ៉ាង ចិត្តស្មោះនាំឲ្យមានគ្រោះថ្នាក់។បងប្រុសទីបីរបស់ខ្ញុំគឺជាតារាដ៏ក្តៅក្រហម និងត្រូវបានគេដាក់ពិន័យ',
];

const sizes: [number, number][] = [
  [480, 854],
  [1920, 1080],
];
const noSpace = (s: string) => s.replace(/\s+/g, '');

test('wrapKhmer: every line break falls on a word boundary, and no text is lost (greedy and balanced)', () => {
  const wordStarts = (text: string) => new Set([...new Intl.Segmenter('km', { granularity: 'word' }).segment(text)].map((s) => s.index));
  for (const [W, H] of sizes) {
    for (const text of [...LONG_LINES, ...SHORTISH]) {
      for (const balanced of [false, true]) {
        const lines = wrapKhmer(text, maxClustersFor(W, H), balanced);
        assert.ok(lines.length >= 1);
        const starts = wordStarts(text);
        let pos = 0;
        for (const line of lines) {
          const at = text.indexOf(line, pos);
          assert.ok(at >= 0, `line not found in order: ${line}`);
          assert.ok(starts.has(at), `line starts mid-word at ${at}: ${line}`);
          pos = at + line.length;
        }
        assert.equal(noSpace(lines.join('')), noSpace(text));
      }
    }
  }
});

test('wrapKhmer balanced: as many lines as greedy, none wider, about even instead of a full line and a lone word', () => {
  const max = maxClustersFor(1080, 1920);
  let greedyOrphans = 0;
  for (const text of [...SHORTISH, ...LONG_LINES]) {
    const greedy = wrapKhmer(text, max);
    const even = wrapKhmer(text, max, true);
    assert.equal(even.length, greedy.length, text);
    for (const line of even) assert.ok(width(line) <= max, `${width(line)} > ${max}: ${line}`);
    const w = even.map(width);
    for (let i = 0; i + 1 < w.length; i += 2) assert.ok(Math.min(w[i]!, w[i + 1]!) / Math.max(w[i]!, w[i + 1]!) >= 0.5, `${w.join('/')}: ${text}`);
    const g = greedy.map(width);
    if (g.length === 2 && Math.min(g[0]!, g[1]!) / Math.max(g[0]!, g[1]!) < 0.3) greedyOrphans++;
  }
  assert.ok(greedyOrphans >= 2);
  assert.deepEqual(wrapKhmer('សួស្តី', max, true), ['សួស្តី']);
});

test('splitIntoCues: the balanced look reaches the wrap', () => {
  const c = cue(SHORTISH[0]!, 3000);
  const [plain] = splitIntoCues(c, 1080, 1920);
  const [even] = splitIntoCues(c, 1080, 1920, 1920, true);
  const [full, tail] = plain!.text.split('\n').map(width);
  assert.ok(full! - tail! > 6, `${full}/${tail}`);
  const w = even!.text.split('\n').map(width);
  assert.ok(Math.abs(w[0]! - w[1]!) <= 6, w.join('/'));
});

test('wrapKhmer: lines stay within the width unless one word is wider than a line', () => {
  const max = maxClustersFor(480, 854);
  for (const text of LONG_LINES) {
    for (const line of wrapKhmer(text, max)) {
      assert.ok([...new Intl.Segmenter('km', { granularity: 'grapheme' }).segment(line)].length <= max + 8, line);
    }
  }
});

const cue = (text: string, ms: number): Cue => ({ startMs: 10_000, endMs: 10_000 + ms, text });

test('splitIntoCues: at most 2 lines, contiguous, inside the original cue, none shorter than 0.8 s', () => {
  for (const [W, H] of sizes) {
    for (const text of LONG_LINES) {
      const c = cue(text, 6000);
      const parts = splitIntoCues(c, W, H);
      assert.equal(parts[0]!.startMs, c.startMs);
      assert.equal(parts.at(-1)!.endMs, c.endMs);
      parts.forEach((p, i) => {
        assert.ok(p.text.split('\n').length <= 2, p.text);
        assert.ok(p.endMs - p.startMs >= 800);
        if (i > 0) assert.equal(p.startMs, parts[i - 1]!.endMs);
      });
      assert.equal(noSpace(parts.map((p) => p.text).join('')), noSpace(text));
    }
  }
});

test('splitIntoCues: a cue too short for several parts keeps fewer parts (3+ lines) instead of flashing', () => {
  const c = cue(LONG_LINES[0]!, 1000);
  const parts = splitIntoCues(c, 480, 854);
  assert.equal(parts.length, 1);
  assert.ok(parts[0]!.text.split('\n').length >= 3);
  assert.deepEqual([parts[0]!.startMs, parts[0]!.endMs], [c.startMs, c.endMs]);
  const two = splitIntoCues(cue(LONG_LINES[0]!, 2000), 480, 854);
  assert.ok(two.length <= 2 && two.every((p) => p.endMs - p.startMs >= 800));
});

test('mixed Khmer, Korean and Latin text does not crash or lose characters', () => {
  const mixed = cue('នាងមានជំងឺ 우울증 និង ABC 123 ដោយ OK', 4000);
  const parts = splitIntoCues(mixed, 480, 854);
  assert.equal(noSpace(parts.map((p) => p.text).join('')), noSpace(mixed.text));
});

test('splitIntoCues: empty text gives no cues', () => {
  assert.deepEqual(splitIntoCues(cue('   ', 3000), 480, 854), []);
});

test('parseSrt: \\r\\n, BOM, missing index and empty cues', () => {
  const srt = '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nសួស្តី\r\nពិភពលោក\r\n\r\n\r\n2\r\n00:01:00,250 --> 00:01:03,000\r\n\r\n\r\n00:01:05,000 --> 01:00:00,000\r\nចុង\r\n';
  assert.deepEqual(parseSrt(srt), [
    { startMs: 1000, endMs: 2500, text: 'សួស្តី ពិភពលោក' },
    { startMs: 65_000, endMs: 3_600_000, text: 'ចុង' },
  ]);
  assert.deepEqual(parseSrt(''), []);
});

test('buildAss: valid header, real pixel size, one style, braces removed', () => {
  const ass = buildAss([{ startMs: 3_723_450, endMs: 3_725_000, text: 'មួយ\nពីរ {x}' }], 480, 854);
  assert.ok(ass.startsWith('[Script Info]'));
  assert.ok(ass.includes('PlayResX: 480') && ass.includes('PlayResY: 854'));
  assert.ok(ass.includes('Style: Default,Kantumruy Pro,31,'));
  assert.ok(ass.includes('Dialogue: 0,1:02:03.45,1:02:05.00,Default,មួយ\\Nពីរ x'));
  assert.equal(ass.match(/^Style:/gm)!.length, 1);
});

test('buildAss (unit 20): outline at the bottom by default; box = opaque box, no shadow; top = alignment 8', () => {
  const style = (look?: Parameters<typeof buildAss>[3]) => buildAss([], 480, 854, look).match(/^Style: .*$/m)![0].split(',');
  assert.deepEqual(style().slice(7, 11), ['1', '3', '1', '2']);
  assert.deepEqual(style({ style: 'box', position: 'bottom' }).slice(7, 11), ['3', '3', '0', '2']);
  assert.deepEqual(style({ style: 'outline', position: 'top' }).slice(7, 11), ['1', '3', '1', '8']);
  assert.deepEqual(style({ style: 'box', position: 'top' }).slice(7, 11), ['3', '3', '0', '8']);
});

test('hideFilter (unit 33): none is empty; blur keeps the size with an even strip; crop keeps the side away from the band', () => {
  const band = { top: 0.78, height: 0.12 };
  assert.deepEqual(hideFilter(480, 854, { hide: 'none', band }), { filter: '', outW: 480, outH: 854 });
  assert.deepEqual(hideFilter(480, 854, {}), { filter: '', outW: 480, outH: 854 });
  assert.deepEqual(hideFilter(480, 854, { hide: 'blur', band }), {
    filter: 'split[hs0][hs1];[hs1]crop=480:102:0:666,boxblur=17:2[hs2];[hs0][hs2]overlay=0:666',
    outW: 480,
    outH: 854,
  });
  assert.match(hideFilter(480, 854, { hide: 'blur', band: { top: 0.5, height: 0.03 } }).filter, /boxblur=5:2/);
  assert.deepEqual(hideFilter(480, 854, { hide: 'crop', band }), { filter: 'crop=480:666:0:0', outW: 480, outH: 666 });
  assert.deepEqual(hideFilter(480, 854, { hide: 'crop', band: { top: 0.12, height: 0.12 } }), { filter: 'crop=480:650:0:204', outW: 480, outH: 650 });
  assert.throws(() => hideFilter(480, 40, { hide: 'crop', band: { top: 0.3, height: 0.5 } }), /almost no picture/);
});

test('hideFilter (unit 35): cover keeps W×H and the same strip as blur, in three looks', () => {
  const band = { top: 0.78, height: 0.12 };
  const solid = hideFilter(480, 854, { hide: 'cover', cover: 'solid', band });
  assert.deepEqual(solid, { filter: 'drawbox=x=0:y=666:w=iw:h=102:color=black@0.92:t=fill', outW: 480, outH: 854 });
  const frosted = hideFilter(480, 854, { hide: 'cover', cover: 'frosted', band });
  assert.equal(frosted.filter, 'split[hs0][hs1];[hs1]crop=480:102:0:666,boxblur=17:2,eq=brightness=-0.3[hs2];[hs0][hs2]overlay=0:666');
  const soft = hideFilter(480, 854, { hide: 'cover', cover: 'frostedSoft', band });
  assert.deepEqual([soft.outW, soft.outH], [480, 854]);
  assert.match(soft.filter, /crop=480:222:0:606,boxblur=17:2,eq=brightness=-0\.3,format=yuva420p\[hb\];color=c=black:s=480x222:/);
  assert.match(soft.filter, /lum='255\*min\(clip\(Y\/60,0,1\),clip\(\(221-Y\)\/60,0,1\)\)'\[hm\];\[hb\]\[hm\]alphamerge\[hs2\];\[hs0\]\[hs2\]overlay=0:606$/);
  assert.equal(hideFilter(480, 854, { hide: 'cover', band }).filter, soft.filter);
  const low = hideFilter(480, 850, { hide: 'cover', cover: 'frostedSoft', band: { top: 0.88, height: 0.12 } });
  assert.match(low.filter, /crop=480:162:0:688,/);
  assert.match(low.filter, /lum='255\*min\(clip\(Y\/60,0,1\),1\)'/);
});

test('buildAss (unit 35): with blur or cover every line is centred on the strip; otherwise unchanged', () => {
  const cues = [{ startMs: 0, endMs: 1000, text: 'មួយ\nពីរ' }, { startMs: 1000, endMs: 2000, text: 'បី' }];
  const band = { top: 0.78, height: 0.12 };
  for (const hide of ['blur', 'cover'] as const) {
    const dialogues = buildAss(cues, 480, 854, { style: 'outline', position: 'top', hide, band }).match(/^Dialogue: .*$/gm)!;
    assert.equal(dialogues.length, 2);
    for (const d of dialogues) assert.ok(d.includes(',Default,{\\an5\\pos(240,717)}'), d);
  }
  assert.ok(buildAss(cues, 480, 854, { style: 'outline', position: 'bottom', hide: 'blur', band: { top: 0.97, height: 0.03 } }).includes('{\\an5\\pos(240,808)}'));
  const plain = { style: 'outline', position: 'bottom' } as const;
  assert.equal(buildAss(cues, 480, 854, { ...plain, hide: 'none', band }), buildAss(cues, 480, 854, plain));
  assert.ok(!buildAss(cues, 480, 666, { ...plain, hide: 'crop', band }, 854).includes('\\pos'));
});

test('after a crop (unit 33) the text keeps the size of the full picture; the frame is the cropped one', () => {
  const ass = buildAss([], 480, 666, { style: 'outline', position: 'bottom' }, 854);
  assert.ok(ass.includes('PlayResY: 666'));
  assert.ok(ass.includes('Style: Default,Kantumruy Pro,31,'));
  assert.equal(maxClustersFor(480, 666, 854), maxClustersFor(480, 854));
});

test('wrapKhmer balanced: a break where a phrase ends (a space in Khmer) wins over a slightly more even one', () => {
  assert.deepEqual(wrapKhmer(SHORTISH[2]!, 23, true), ['ម្តាយរបស់ខ្ញុំឈឺធ្ងន់ណាស់', 'ខ្ញុំត្រូវការលុយដើម្បីព្យាបាលគាត់']);
  assert.deepEqual(wrapKhmer(SHORTISH[0]!, 23, true), ['លោកម្ចាស់ សូមកុំខឹងនឹងនាងអី', 'នាងមិនបានដឹងរឿងនេះទេ']);
});

test('buildAss after a blur-fill: lines sit on the centred picture, not the blur (owner, 2026-10-28)', () => {
  const cues = [{ startMs: 0, endMs: 1000, text: 'មួយ' }];
  const blur = buildAss(cues, 1280, 2274, { style: 'outline', position: 'bottom', hide: 'blur', band: { top: 0.8, height: 0.1 } }, 2274, 720);
  assert.ok(blur.includes('{\\an5\\pos(640,1389)}'), blur);
  const mv = (ass: string) => Number(ass.match(/^Style: .*$/m)![0].split(',').at(-1));
  assert.equal(mv(buildAss(cues, 1280, 2274, { style: 'outline', position: 'bottom' }, 2274, 720)), 777 + 86);
  assert.equal(mv(buildAss(cues, 1280, 2274, { style: 'outline', position: 'bottom', raised: true }, 2274, 720)), 777 + 86);
});

test('buildAss raised: bottom lines on a vertical frame sit above the platforms caption zone; nothing else moves', () => {
  const mv = (ass: string) => Number(/^Style: .*,(\d+)$/m.exec(ass)![1]);
  const c = [{ startMs: 0, endMs: 1000, text: 'សួស្តី' }];
  assert.equal(mv(buildAss(c, 1080, 1920)), 230);
  assert.equal(mv(buildAss(c, 1080, 1920, { style: 'outline', position: 'bottom', raised: true })), 422);
  assert.equal(mv(buildAss(c, 1920, 1080, { style: 'outline', position: 'bottom', raised: true })), 130);
  assert.equal(mv(buildAss(c, 1080, 1920, { style: 'outline', position: 'top', raised: true })), 230);
});

test('untangle: a line ends where the next begins, so two lines are never on screen together', () => {
  const c = (startMs: number, endMs: number, text: string): Cue => ({ startMs, endMs, text });
  assert.deepEqual(untangle([c(2000, 4000, 'b'), c(500, 3000, 'a'), c(4000, 5000, 'c')]), [c(500, 2000, 'a'), c(2000, 4000, 'b'), c(4000, 5000, 'c')]);
  assert.deepEqual(untangle([c(1000, 3000, 'a'), c(1000, 2000, 'b'), c(3500, 4000, 'c')]), [c(1000, 3000, 'a b'), c(3500, 4000, 'c')]);
  const fine = [c(0, 1000, 'a'), c(1000, 2000, 'b')];
  assert.deepEqual(untangle(fine), fine);
  assert.deepEqual(untangle([]), []);
});

test('buildAss: a backslash in the text cannot break a line or add a hard space (\\n, \\N, \\h are ASS codes)', () => {
  const ass = buildAss([{ startMs: 0, endMs: 1000, text: 'មួយ\\nពីរ\\Nបី\\hបួន a\\b' }], 480, 854);
  const line = /^Dialogue: .*$/m.exec(ass)![0];
  assert.equal(line, 'Dialogue: 0,0:00:00.00,0:00:01.00,Default,មួយ ពីរ បី បួន a b');
  // Our own line breaks (from the wrap) are still real breaks.
  assert.match(buildAss([{ startMs: 0, endMs: 1000, text: 'មួយ\nពីរ' }], 480, 854), /Default,មួយ\\Nពីរ$/m);
});

test('holdForReading: a fast or short line stays up long enough to read, into the pause, never into the next line', () => {
  const c = (startMs: number, endMs: number, text: string): Cue => ({ startMs, endMs, text });
  const eight = 'សួស្តីលោកម្ចាស់';
  assert.ok((width(eight) * 1000) / 17 < 800);
  assert.deepEqual(holdForReading([c(0, 400, eight), c(5000, 6000, 'ក')]), [c(0, 800, eight), c(5000, 6000, 'ក')]);
  assert.deepEqual(holdForReading([c(0, 400, eight), c(600, 2000, 'ក')])[0], c(0, 600, eight));
  const long = SHORTISH[0]!.replace(/\s/g, '');
  const need = Math.round((width(long) * 1000) / 17);
  assert.deepEqual(holdForReading([c(1000, 2000, long)]), [c(1000, 1000 + need, long)]);
  const fine = [c(0, 3000, eight), c(3000, 4000, 'ក')];
  assert.deepEqual(holdForReading(fine), fine);
  assert.deepEqual(holdForReading([c(0, 3000, eight), c(3140, 5000, 'ក')])[0], c(0, 3140, eight));
  assert.deepEqual(holdForReading([c(0, 3000, eight), c(3250, 5000, 'ក')])[0], c(0, 3000, eight));
});

test('hideFilter (unit 48): no blurStrength is exactly the old filter; a strength sets the radius, under the same cap', () => {
  const band = { top: 0.78, height: 0.12 };
  assert.equal(hideFilter(480, 854, { hide: 'blur', band }).filter, 'split[hs0][hs1];[hs1]crop=480:102:0:666,boxblur=17:2[hs2];[hs0][hs2]overlay=0:666');
  assert.match(hideFilter(480, 854, { hide: 'blur', band, blurStrength: 0.13 }).filter, /boxblur=13:2/);
  assert.match(hideFilter(480, 854, { hide: 'blur', band, blurStrength: 0.25 }).filter, /boxblur=24:2/);
  assert.match(hideFilter(480, 854, { hide: 'cover', cover: 'frosted', band, blurStrength: 0.25 }).filter, /boxblur=17:2/);
});

test('hideFilter (unit 50): zoom keeps W×H, scales by 1/(top - 0.01), anchored away from the strip; far from an edge it refuses', () => {
  const z = hideFilter(1080, 1920, { hide: 'zoom', band: { top: 0.85, height: 0.08 } });
  assert.deepEqual(z, { filter: 'scale=1286:2286:flags=lanczos,crop=1080:1920:102:0', outW: 1080, outH: 1920 });
  const top = hideFilter(1080, 1920, { hide: 'zoom', band: { top: 0.02, height: 0.1 } });
  assert.match(top.filter, /^scale=1242:2208:flags=lanczos,crop=1080:1920:\d+:288$/);
  assert.throws(() => hideFilter(1080, 1920, { hide: 'zoom', band: { top: 0.5, height: 0.08 } }), /too far from the edge/);
});

test('buildAss (unit 49): glow on a blur strip adds a soft dark layer under each line; anything else is unchanged', () => {
  const cues: Cue[] = [{ startMs: 0, endMs: 1000, text: 'សួស្តី' }, { startMs: 1000, endMs: 2000, text: 'លា' }];
  const band = { top: 0.8, height: 0.06 };
  const plain = buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom', hide: 'blur', band });
  const glow = buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom', hide: 'blur', band, glow: true });
  const events = (a: string) => a.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(events(plain).length, 2);
  assert.equal(events(glow).length, 4);
  assert.equal(events(glow)[0], 'Dialogue: 0,0:00:00.00,0:00:01.00,Default,{\\an5\\pos(540,1593)\\bord24\\3c&H000000&\\3a&H70&\\1a&HFF&\\blur14}សួស្តី');
  assert.equal(events(glow)[1], events(plain)[0]!.replace('Dialogue: 0,', 'Dialogue: 1,'));
  assert.equal(buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom', hide: 'cover', band, glow: true }), buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom', hide: 'cover', band }));
  assert.equal(buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom', glow: true }), buildAss(cues, 1080, 1920, { style: 'outline', position: 'bottom' }));
});

test('hideOnly zoom (unit 50) on a real clip: the white bar in the strip is gone and the frame keeps its shape (scaled to 1080 wide)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zoom-'));
  try {
    const [src, out] = [path.join(dir, 'in.mp4'), path.join(dir, 'out.mp4')];
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x404040:s=360x640:d=1', '-vf', 'drawbox=x=40:y=550:w=280:h=38:color=white:t=fill', '-pix_fmt', 'yuv420p', src]);
    await hideOnly(src, out, { hide: 'zoom', band: { top: 0.85, height: 0.08 } });
    assert.deepEqual(await probeSize(out), { width: 1080, height: 1920 });
    const gray = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 8e6 });
    assert.equal(gray.length, 1080 * 1920);
    assert.ok(gray.reduce((m, v) => Math.max(m, v), 0) < 120, 'no white left anywhere in the picture');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pictureFilter: flip is hflip after the hide filter, so the strip stays in source coordinates', () => {
  assert.equal(pictureFilter(480, 854, { flip: true }).filter, 'hflip');
  assert.equal(pictureFilter(480, 854, {}).filter, '');
  const f = pictureFilter(480, 854, { flip: true, hide: 'cover', cover: 'solid', band: { top: 0.8, height: 0.1 } }).filter;
  assert.ok(f.startsWith('drawbox=') && f.endsWith(',hflip'), f);
});

test('fxFilter: no effects is empty; blur-fill makes a 9:16 frame only from a wide picture; the border goes last', () => {
  assert.deepEqual(fxFilter(1280, 720, undefined), { filter: '', outW: 1280, outH: 720, filled: false });
  const wide = fxFilter(1280, 720, { fill: true, grade: 'auto', border: 'gold' });
  assert.deepEqual([wide.outW, wide.outH, wide.filled], [1280, 2274, true]);
  assert.ok(wide.filter.startsWith('eq=gamma=1.12') && wide.filter.endsWith('color=0xd4af37:t=24'), wide.filter);
  const more = fxFilter(1280, 720, { punch: 'big', grade: 'sepia', bars: true }).filter;
  assert.ok(more.startsWith('scale=1408:792,crop=1280:720,colorchannelmixer') && more.includes('drawbox=x=0:y=0:w=iw:h=90'), more);
  const bold = fxFilter(1280, 720, { tilt: 'big', fade: true }).filter;
  assert.ok(bold.startsWith('scale=1398:786,rotate=0.05236:ow=iw:oh=ih:c=black,crop=1280:720') && bold.endsWith('fade=t=in:st=0:d=0.5'), bold);
  assert.ok(fxFilter(1280, 720, { deband: true, grade: 'auto' }).filter.startsWith('deband=') && fxFilter(1280, 720, { deband: true, grade: 'auto' }).filter.includes(',eq=gamma'), 'deband runs before the lift');
  assert.deepEqual(fxFilter(720, 1280, { fill: true }), { filter: '', outW: 720, outH: 1280, filled: false });
});

test('fxFilter: landscape makes a 16:9 frame only from a tall picture, and the real ffmpeg filter runs', () => {
  const tall = fxFilter(720, 1280, { landscape: true, border: 'white' });
  assert.deepEqual([tall.outW, tall.outH, tall.filled], [2274, 1280, false]);
  assert.deepEqual(fxFilter(1280, 720, { landscape: true }), { filter: '', outW: 1280, outH: 720, filled: false });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landscape-'));
  const [src, out] = [path.join(dir, 'in.mp4'), path.join(dir, 'out.mp4')];
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=360x640:d=1:r=10', '-pix_fmt', 'yuv420p', src]);
  const f = fxFilter(360, 640, { landscape: true });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', f.filter, out]);
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim();
  assert.equal(size, `${f.outW},${f.outH}`);
});

test('upscale: the short side goes to 1080 (Facebook HD); a picture already that big is left alone', () => {
  assert.deepEqual(upscale(576, 1024), { filter: 'scale=1080:1920:flags=lanczos', W: 1080, H: 1920, k: 1.875 });
  assert.equal(upscale(480, 854).H, 1922); // Even, never odd
  assert.equal(upscale(960, 720).W, 1440);
  assert.deepEqual(upscale(1080, 1920), { filter: '', W: 1080, H: 1920, k: 1 });
});

test('Subtitles only puts the line just below the Chinese strip, or just above it when two lines do not fit', () => {
  const cues = [{ startMs: 0, endMs: 1000, text: 'មួយ' }, { startMs: 1000, endMs: 2000, text: 'ពីរ' }];
  const look = (top: number, height: number) => ({ style: 'outline' as const, position: 'bottom' as const, hide: 'none' as const, band: { top, height }, beside: true as const });
  const below = buildAss(cues, 1080, 1920, look(0.6, 0.1));
  for (const d of below.split('\n').filter((l) => l.startsWith('Dialogue:'))) assert.ok(d.includes(',Default,{\\an8\\pos(540,1365)}'), d);
  assert.ok(buildAss(cues, 1080, 1920, look(0.78, 0.12)).includes(',Default,{\\an2\\pos(540,1475)}'));
  assert.ok(buildAss(cues, 1080, 1920, { ...look(0.6, 0.1), beside: undefined }).includes(',Default,មួយ'));
  const o = structuredClone(defaultOptions);
  assert.equal(lookOf(o).beside, undefined);
  o.voice.off = true;
  assert.equal(lookOf(o).beside, true);
});

test('frameCap caps faster than 30 fps at 30, unless keep60; 29.97, 24 and an unknown rate are left alone', () => {
  assert.equal(frameCap(60, undefined), 'fps=30');
  assert.equal(frameCap(59.94, undefined), 'fps=30');
  assert.equal(frameCap(50, undefined), 'fps=30');
  assert.equal(frameCap(30, undefined), '');
  assert.equal(frameCap(29.97, undefined), '');
  assert.equal(frameCap(24, undefined), '');
  assert.equal(frameCap(60, true), '');
  assert.equal(frameCap(0, undefined), '');
});

test('a real burn makes 60 fps in into 30 out, keeps 60 with keep60, and never raises 24', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fps-'));
  try {
    const srt = path.join(dir, 'km.srt');
    fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,800\nសួស្តី\n');
    const clip = (rate: number) => {
      const f = path.join(dir, `in${rate}.mp4`);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=320x568:rate=${rate}:duration=2`, '-f', 'lavfi', '-i', 'anullsrc=duration=2', '-shortest', '-pix_fmt', 'yuv420p', f]);
      return f;
    };
    const look = { style: 'outline', position: 'bottom' } as const;
    const [in60, in24] = [clip(60), clip(24)];
    await burn(in60, srt, path.join(dir, 'a.mp4'), look);
    assert.equal(Math.round(await probeFps(path.join(dir, 'a.mp4'))), 30);
    await burn(in60, srt, path.join(dir, 'b.mp4'), { ...look, keep60: true });
    assert.equal(Math.round(await probeFps(path.join(dir, 'b.mp4'))), 60);
    await burn(in24, srt, path.join(dir, 'c.mp4'), look);
    assert.equal(Math.round(await probeFps(path.join(dir, 'c.mp4'))), 24);
    assert.equal(await probeFps(path.join(dir, 'missing.mp4')), 0); // Unreadable: 0, never a throw
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hideOnly: a copy when nothing changes, the logo when it is on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hideonly-'));
  try {
    const src = path.join(dir, 'in.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x404040:s=360x640:r=30:d=1', '-pix_fmt', 'yuv420p', src]);
    const same = path.join(dir, 'same.mp4');
    await hideOnly(src, same, {});
    assert.ok(fs.readFileSync(same).equals(fs.readFileSync(src)));
    const fill = path.join(dir, 'fill.mp4');
    await hideOnly(src, fill, { fx: { fill: true } });
    assert.ok(fs.readFileSync(fill).equals(fs.readFileSync(src)));
    const logo = path.join(dir, 'logo.mp4');
    const png = path.join(dir, 'logo.png');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=200x80', '-frames:v', '1', png]);
    await hideOnly(src, logo, { logo: 'top-right' }, undefined, png);
    const frame = (f: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=360:640', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 8e6 });
    const [a, b] = [frame(src), frame(logo)];
    let diff = 0;
    for (let y = 0; y < 120; y++) for (let x = 240; x < 360; x++) diff += Math.abs(a[y * 360 + x]! - b[y * 360 + x]!);
    assert.ok(diff / (120 * 120) > 5, `top-right corner barely changed (${(diff / 14400).toFixed(1)})`);
    const big = path.join(dir, 'big.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=2,noise=alls=20:allf=t', '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', big]);
    const rate = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=bit_rate', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());
    assert.ok(rate(big) > capBps(), `test source should be over the cap (${rate(big)})`);
    const capped = path.join(dir, 'capped.mp4');
    await hideOnly(big, capped, {});
    assert.ok(rate(capped) <= capBps() * 1.25, `re-encoded part ${rate(capped)} bit/s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('burn: the Thai guard names the SRT line, not the line after hidden ones', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thai-'));
  try {
    const srt = path.join(dir, 'km.srt');
    const t = (n: number) => `00:00:0${n},000 --> 00:00:0${n},800`;
    fs.writeFileSync(srt, [1, 2, 3, 4].map((n) => `${n}\n${t(n)}\nសួស្តី\n`).join('\n') + `\n5\n${t(5)}\nสวัสดี\n`);
    const edit: PartEdit = { lineCount: 5, lines: { '2': { hidden: true } }, saved: 'x' };
    const vid = path.join(dir, 'in.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=1', '-pix_fmt', 'yuv420p', vid]);
    await assert.rejects(burn(vid, srt, path.join(dir, 'o.mp4'), undefined, edit), /line 5 has Thai/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('chunkPlan: 3 ranges that cover the part with no gap or overlap, joins a quarter frame before a frame; single pass for cuts, speeds, short parts, an unknown rate and Windows', () => {
  const plan = chunkPlan(1621.4, 30, null, 'darwin');
  assert.ok('ranges' in plan);
  assert.equal(plan.ranges.length, 3);
  assert.equal(plan.ranges[0]![0], 0);
  assert.equal(plan.ranges[2]![1], 1621.4);
  for (let i = 1; i < 3; i++) {
    assert.equal(plan.ranges[i]![0], plan.ranges[i - 1]![1]);
    const frames: number = plan.ranges[i]![0] * 30;
    assert.ok(Math.abs(frames - Math.round(frames) + 0.25) < 1e-9, `join ${plan.ranges[i]![0]} is not a quarter frame before a frame`);
    assert.ok(Math.abs(plan.ranges[i]![0] - (1621.4 * i) / 3) < 0.05);
  }
  const edit = (more: Partial<PartEdit>): PartEdit => ({ lineCount: 1, lines: {}, saved: 'x', ...more });
  assert.ok('single' in chunkPlan(600, 30, edit({ cuts: [{ start: 1000, end: 2000 }] }), 'darwin'));
  assert.ok('single' in chunkPlan(600, 30, edit({ speeds: [{ start: 1000, end: 2000, speed: 2 }] }), 'darwin'));
  assert.ok('ranges' in chunkPlan(600, 30, edit({ cuts: [], speeds: [] }), 'darwin'));
  assert.ok('single' in chunkPlan(59.9, 30, null, 'darwin'));
  assert.ok('single' in chunkPlan(NaN, 30, null, 'darwin'));
  assert.ok('single' in chunkPlan(600, 0, null, 'darwin'));
  assert.ok('single' in chunkPlan(1621.4, 30, null, 'win32')); // Pins the Windows PC's single pass
});

test('chunkArgs: -ss/-copyts before the movie input, -to on the output, picture only, the last chunk runs to the end', () => {
  const args = ['-i', '/m/in.mp4', '-i', '/app/logo.png', '-filter_complex', '[0:v]null[v]', '-map', '[v]', '-map', '0:a?'];
  assert.deepEqual(chunkArgs(args, 20, 40, false), ['-ss', '20.000', '-copyts', '-i', '/m/in.mp4', '-i', '/app/logo.png', '-filter_complex', '[0:v]null[v]', '-map', '[v]', '-to', '40.000']);
  assert.deepEqual(chunkArgs(['-i', 'in.mp4', '-vf', 'null'], 40, 60, true), ['-ss', '40.000', '-copyts', '-i', 'in.mp4', '-vf', 'null']);
});

test('burnInChunks: a failing chunk returns false, writes no output and leaves no chunk files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chunks-'));
  try {
    const seen: string[][] = [];
    const encode = async (out: string, a: string[]) => {
      seen.push(a);
      fs.writeFileSync(path.join(dir, out), 'x');
      if (out.endsWith('chunk1.mp4')) throw new Error('boom');
    };
    const ok = await burnInChunks(path.join(dir, 'in.mp4'), ['-i', 'in.mp4', '-vf', 'null'], path.join(dir, 'out.mp4'), [[0, 30], [30, 60], [60, 90]], { cwd: dir }, encode);
    assert.equal(ok, false);
    assert.equal(seen.length, 3);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The join must not change which source frames fps=30 keeps: a join between two 30 fps frames made the chunk after it
// take the odd frames of a 60 fps source (25 dB against the single pass instead of a lossy re-encode's 40+).
test('burnInChunks on the Mac: 60 fps through fps=30 gives the same frames as the single pass on both sides of each join', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chunkphase-'));
  try {
    const src = path.join(dir, 'in.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=192x108:rate=60:duration=61', '-pix_fmt', 'yuv420p', src]);
    const args = ['-i', src, '-vf', 'fps=30'];
    const plan = chunkPlan(61, 30, null, 'darwin');
    assert.ok('ranges' in plan);
    assert.ok(await burnInChunks(src, args, path.join(dir, 'chunked.mp4'), plan.ranges, { cwd: dir }));
    execFileSync('ffmpeg', ['-y', '-v', 'error', ...args, '-c:v', 'h264_videotoolbox', '-q:v', '75', path.join(dir, 'single.mp4')]);
    const count = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', path.join(dir, f)], { encoding: 'utf8' }).trim());
    assert.equal(count('chunked.mp4'), count('single.mp4'));
    const stats = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, 'single.mp4'), '-i', path.join(dir, 'chunked.mp4'), '-lavfi', 'psnr=stats_file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1e7 });
    const worst = Math.min(...[...stats.matchAll(/psnr_avg:([\d.]+|inf)/g)].map((m) => (m[1] === 'inf' ? Infinity : Number(m[1]))));
    assert.ok(worst > 32, `worst frame ${worst} dB against the single pass`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('burn on the Mac: 3 chunks give the single pass\'s frames and length, keep the sound, progress only rises', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chunkburn-'));
  try {
    const srt = path.join(dir, 'km.srt');
    fs.writeFileSync(srt, '1\n00:00:19,000 --> 00:00:22,000\nសួស្តី\n\n2\n00:00:39,000 --> 00:00:42,000\nលាហើយ\n');
    const src = path.join(dir, 'in.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x568:rate=10:duration=61', '-f', 'lavfi', '-i', 'sine=duration=61', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    const seen: number[] = [];
    const out = path.join(dir, 'ep01.mp4');
    await burn(src, srt, out, { style: 'outline', position: 'bottom' }, null, (d) => seen.push(d));
    const probe = (what: string, stream = 'v') => execFileSync('ffprobe', ['-v', 'error', '-select_streams', stream, '-count_frames', '-show_entries', what, '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim();
    assert.equal(Number(probe('stream=nb_read_frames')), 610);
    assert.ok(Math.abs(Number(probe('format=duration')) - 61) < 0.15, probe('format=duration'));
    assert.equal(probe('stream=codec_name', 'a'), 'aac');
    assert.ok(seen.length > 0 && seen.every((d, i) => d >= 0 && d <= 1 && (i === 0 || d >= seen[i - 1]!)), JSON.stringify(seen));
    assert.equal(seen[seen.length - 1], 1);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('chunk')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
