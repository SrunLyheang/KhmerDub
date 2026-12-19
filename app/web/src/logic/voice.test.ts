import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutError, saveBlocker, savedLine } from './voice.js';
import { parseCut } from '../../../src/translate/voice.js';

test('From/To on the page says what the server says', () => {
  for (const [f, t] of [['', ''], ['1.5', '9'], ['-1', ''], ['x', ''], ['5', '5'], ['6', '2']] as const) {
    let server: string | null = null;
    try {
      parseCut(f, t);
    } catch (e) {
      server = (e as Error).message;
    }
    assert.equal(cutError(f, t) === null, server === null, `${f}-${t}`);
  }
});

test('Save needs a pending clip, words and the tick', () => {
  const p = { seconds: 6, guess: '' };
  assert.match(saveBlocker(null, 'x', true)!, /Upload/);
  assert.match(saveBlocker(p, '  ', true)!, /exactly/);
  assert.match(saveBlocker(p, 'x'.repeat(1001), true)!, /1000/);
  assert.match(saveBlocker(p, 'សួស្តី', false)!, /own voice/);
  assert.equal(saveBlocker(p, 'សួស្តី', true), null);
});

test('the saved line', () => {
  const now = new Date('2026-11-27T10:00:00');
  assert.equal(savedLine({ seconds: 6.24, words: 'x', savedAt: '2026-11-27T08:00:00' }, now), '6.2 s · saved today');
  assert.equal(savedLine({ seconds: 5, words: 'x', savedAt: '2026-11-20T08:00:00' }, now), '5.0 s · saved 20 Nov');
});
