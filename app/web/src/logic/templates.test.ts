import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../../../src/render/templates.js';
import { defaultOptions, validateOptions } from '../../../src/render/options.js';
import { LOOK_TILES, lookOf, withLook, type LookValue } from './templates.js';

const base = () => structuredClone(defaultOptions);

test('seven looks, in the order of the picker, and the page names match the server table', () => {
  assert.deepEqual(LOOK_TILES.map((t) => t.value), ['classic', 'darkBox', 'pop', 'dramaBox', 'gold', 'neon', 'rose']);
  for (const t of LOOK_TILES) if (t.value !== 'classic' && t.value !== 'darkBox') assert.equal(t.label, TEMPLATES[t.value].name);
});

test('withLook / lookOf round trip for all seven values, and every result is a valid job option', () => {
  for (const t of LOOK_TILES) {
    const o = withLook(base(), t.value);
    assert.equal(lookOf(o.subtitles), t.value);
    assert.deepEqual(validateOptions(o), o);
    assert.equal(withLook(o, t.value).subtitles.template, o.subtitles.template);
  }
});

test('withLook: Dark box clears the template; a template sets the Outline style; Classic leaves no template key', () => {
  const gold = withLook(base(), 'gold');
  assert.deepEqual([gold.subtitles.style, gold.subtitles.template], ['outline', 'gold']);
  const box = withLook(gold, 'darkBox');
  assert.deepEqual([box.subtitles.style, 'template' in box.subtitles], ['box', false]);
  assert.equal(withLook(box, 'pop').subtitles.style, 'outline');
  const classic = withLook(gold, 'classic');
  assert.ok(!('template' in classic.subtitles));
  assert.deepEqual(classic, base()); // Back where it started, key for key
  const touched: LookValue[] = ['gold', 'neon', 'darkBox', 'classic'];
  let o = base();
  for (const v of touched) o = withLook(o, v);
  assert.deepEqual(o, base());
});
