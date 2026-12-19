import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOptions } from '../../../src/render/options.js';
import { GROUP_STEPS, effectOf, splitLength, stepTag, type LookGroup } from './lookEffects.js';
import { LENGTH_LABELS, withTarget, zoomFactor } from './options.js';
import { STEPS } from './status.js';

const opts = () => structuredClone(defaultOptions);
const GROUPS = Object.keys(GROUP_STEPS) as LookGroup[];

test('every group has a sentence, for Khmer and for English', () => {
  for (const target of ['km', 'en'] as const) {
    const o = withTarget(opts(), target);
    o.subtitles.burn = true;
    for (const g of GROUPS) assert.ok(effectOf(g, o).length > 10, `${g} / ${target}`);
    const name = target === 'km' ? 'Khmer' : 'English';
    for (const g of ['target', 'subtitles', 'voice'] as const) assert.match(effectOf(g, o), new RegExp(name), g);
  }
});

test('every group points at real steps', () => {
  for (const g of GROUPS) for (const i of GROUP_STEPS[g]) assert.ok(STEPS[i], `${g} step ${i}`);
  assert.equal(stepTag('speech'), 'Recognise · Translate');
  assert.equal(stepTag('length'), 'Prepare');
});

test('hiding the Chinese text says where the strip is and how it is hidden', () => {
  const o = opts();
  o.subtitles.band = { top: 0.78, height: 0.12 };
  o.subtitles.hide = 'none';
  assert.match(effectOf('hide', o), /left as it is/);
  o.subtitles.hide = 'blur';
  assert.match(effectOf('hide', o), /78–90 %.*blurred/);
  o.subtitles.hide = 'cover';
  o.subtitles.cover = 'frosted';
  assert.match(effectOf('hide', o), /frosted bar covers the strip at 78–90 %/);
  o.subtitles.hide = 'zoom';
  const z = zoomFactor(o.subtitles.band);
  assert.match(effectOf('hide', o), z === null ? /close to the top or bottom/ : new RegExp(`zooms in ${Math.round((z - 1) * 100)} %`));
});

test('subtitles: off, on a strip, and the extras', () => {
  const o = opts();
  o.subtitles.burn = false;
  assert.match(effectOf('subtitles', o), /No Khmer text is added/);
  o.subtitles.burn = true;
  o.subtitles.hide = 'none';
  o.subtitles.position = 'top';
  o.subtitles.style = 'box';
  o.subtitles.balanced = true;
  assert.match(effectOf('subtitles', o), /on a dark box, at the top\. Also: rows are kept even/);
  o.subtitles.hide = 'cover';
  assert.match(effectOf('subtitles', o), /on the hidden strip/);
});

test('part length: a preset, YouTube Shorts, two parts, one part', () => {
  const o = opts();
  o.episodes = { minMin: 5, maxMin: 10, minRestMin: 2.5 };
  assert.equal(effectOf('length', o), 'Each part runs 5–10 min, cut at a pause.');
  o.episodes = { minMin: 2.5, maxMin: 3, minRestMin: 1 };
  assert.match(effectOf('length', o), /YouTube as a Short/);
  o.episodes = { ...o.episodes, twoParts: true };
  assert.match(effectOf('length', o), /two parts/);
  o.episodes = { minMin: 5, maxMin: 10, minRestMin: 2.5, onePart: true };
  assert.match(effectOf('length', o), /one part, not cut/);
});

test('voice: one voice or a voice per speaker', () => {
  const o = opts();
  o.voice.mode = 'single';
  assert.match(effectOf('voice', o), /reads every Khmer line/);
  o.voice.mode = 'auto';
  assert.match(effectOf('voice', o), /Men and women get different Khmer voices/);
});

test('sound lists only what is on', () => {
  const o = opts();
  o.audio.separateVocals = false;
  delete o.audio.music;
  delete o.audio.loudness;
  o.audio.ttsSpeedup = false;
  o.audio.slowVideo = false;
  assert.equal(effectOf('sound', o), "The film's background music is not kept.");
  o.audio.loudness = true;
  o.audio.slowVideo = true;
  assert.match(effectOf('sound', o), /-14 LUFS\). The video is slowed/);
});

test('black bars', () => {
  const o = opts();
  delete o.subtitles.crop;
  assert.match(effectOf('bars', o), /black bars included/);
  o.subtitles.crop = { x: 0, y: 0.25, w: 1, h: 0.5 };
  assert.match(effectOf('bars', o), /comes out wide/);
});

test('splitLength keeps the name and the range of every length label', () => {
  for (const label of Object.values(LENGTH_LABELS)) {
    const { name, range } = splitLength(label);
    assert.ok(name.length > 0 && /min$/.test(range), label);
  }
  assert.deepEqual(splitLength('YouTube Shorts up to 3 min'), { name: 'YouTube Shorts', range: 'up to 3 min' });
  assert.deepEqual(splitLength('Short 3–5 min'), { name: 'Short', range: '3–5 min' });
  assert.deepEqual(splitLength('Whatever'), { name: 'Whatever', range: '' });
});

test('the subtitles sentence names the look; Classic and Dark box keep today\'s words', () => {
  const o = opts();
  o.subtitles.burn = true;
  o.subtitles.hide = 'none';
  o.subtitles.position = 'bottom';
  assert.equal(effectOf('subtitles', o), 'The Khmer lines are burned into every part with a dark outline, at the bottom.');
  o.subtitles.style = 'box';
  assert.equal(effectOf('subtitles', o), 'The Khmer lines are burned into every part on a dark box, at the bottom.');
  o.subtitles.style = 'outline';
  o.subtitles.template = 'pop';
  assert.equal(effectOf('subtitles', o), 'The Khmer lines are burned into every part in Bold Pop (yellow, thick dark edge), at the bottom.');
  for (const [id, name] of [['dramaBox', 'Drama Box'], ['gold', 'Gold Luxe'], ['neon', 'Neon Glow'], ['rose', 'Rose Romance']] as const) {
    o.subtitles.template = id;
    assert.match(effectOf('subtitles', o), new RegExp(`in ${name} \\(`));
  }
});
