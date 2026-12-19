import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOptions, validateOptions } from './options.js';
import { buildAss, lookOf } from './subtitles.js';

const overlay = { text: 'ភាគ {n}', x: 0.5, y: 0.1, size: 'big', colour: 'yellow', box: true } as const;
const withText = (o: unknown) => {
  const d = structuredClone(defaultOptions) as { subtitles: Record<string, unknown> };
  d.subtitles.overlay = o;
  return d;
};

test('options: a movie text is kept, a bad one is refused, none leaves the options as before', () => {
  assert.deepEqual(validateOptions(withText(overlay)).subtitles.overlay, overlay);
  assert.equal('overlay' in validateOptions(structuredClone(defaultOptions)).subtitles, false);
  assert.throws(() => validateOptions(withText({ ...overlay, text: '  ' })), /subtitles\.overlay: 1 to 200 characters/);
  assert.throws(() => validateOptions(withText({ ...overlay, x: 1.2 })), /subtitles\.overlay: x must be/);
  assert.throws(() => validateOptions(withText({ ...overlay, text: 'ตอน 1' })), /Thai/); // Never Thai in a Khmer job
  assert.throws(() => validateOptions(withText({ ...overlay, start: 0 })), /unknown field start/);
});

test('burn: the text is on every part the whole time, {n} the part number', () => {
  const o = validateOptions(withText(overlay));
  const ass = (part?: number) => buildAss([{ startMs: 0, endMs: 2000, text: 'សួស្តី' }], 1080, 1920, lookOf(o, part));
  assert.match(ass(3), /Dialogue: 5,0:00:00\.00,10:00:00\.00,Box,\{\\an5\\pos\(540,192\)[^}]*\}ភាគ 3\n/);
  assert.match(ass(), /ភាគ 1\n/);
  assert.doesNotMatch(buildAss([{ startMs: 0, endMs: 2000, text: 'សួស្តី' }], 1080, 1920, lookOf(defaultOptions, 3)), /Dialogue: 5/);
});
