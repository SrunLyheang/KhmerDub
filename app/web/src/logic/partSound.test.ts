import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Options } from '../api/types.js';
import { effective, fromLine, loopHint, loopMarks, trimSound } from './partSound.js';

const movie = { separateVocals: true, ttsSpeedup: true, slowVideo: true, backgroundVolume: 0.6, music: { file: 'Rain (No Copyright Music).mp3', volume: 0.15 } } as Options['audio'];

test('effective puts the part\'s changes over the movie settings', () => {
  assert.deepEqual(effective(movie, null), { background: 0.6, music: { file: 'Rain (No Copyright Music).mp3', volume: 0.15 }, loop: true });
  assert.deepEqual(effective(movie, { backgroundVolume: 1, music: { file: null, volume: 0.15 }, loop: false }), { background: 1, music: null, loop: false });
  assert.deepEqual(effective(movie, { music: { auto: true, volume: 0.2 } }).music, { auto: true, volume: 0.2 });
});

test('trimSound keeps only what differs (the server does the same)', () => {
  assert.equal(trimSound(movie, { backgroundVolume: 0.6, music: { file: 'Rain (No Copyright Music).mp3', volume: 0.15 } }), null);
  assert.deepEqual(trimSound(movie, { backgroundVolume: 0.6, music: { file: 'Rain (No Copyright Music).mp3', volume: 0.3 } }), { music: { file: 'Rain (No Copyright Music).mp3', volume: 0.3 } });
  assert.deepEqual(trimSound(movie, { music: { file: null, volume: 0.15 }, loop: false }), { music: { file: null, volume: 0.15 } });
  assert.deepEqual(trimSound(movie, { loop: false }), { loop: false });
});

test('the top line says where the settings come from', () => {
  assert.equal(fromLine(movie, null, 'Part 2'), "From this movie's Look & sound settings: background 0.6×, Rain at 15%.");
  assert.equal(fromLine(movie, { loop: false }, 'Part 2'), 'Changed for Part 2 only. Other parts keep the movie settings.');
  assert.equal(fromLine({ ...movie, separateVocals: false, music: undefined }, null, 'Part 1'), "From this movie's Look & sound settings: no separated background, no added music.");
});

test('the loop hint and marks come from the real lengths', () => {
  assert.equal(loopHint(130, 298, true), 'This track is 2:10 long and the part is 4:58: it plays 3 times.');
  assert.equal(loopHint(130, 298, false), 'This track is 2:10 long and the part is 4:58: the last 2:48 has no music.');
  assert.equal(loopHint(200, 298, true), 'This track is 3:20 long and the part is 4:58: it plays twice.');
  assert.equal(loopHint(400, 298, false), 'This track is 6:40 long and the part is 4:58: it plays once and fades out at the end.');
  assert.equal(loopHint(0, 298, true), '');
  assert.deepEqual(loopMarks(130, 298, true), [{ at: 130000, kind: 'again' }, { at: 260000, kind: 'again' }]);
  assert.deepEqual(loopMarks(130, 298, false), [{ at: 130000, kind: 'end' }]);
  assert.deepEqual(loopMarks(149, 298, true), [{ at: 149000, kind: 'again' }]);
  assert.deepEqual(loopMarks(400, 298, true), []);
});
