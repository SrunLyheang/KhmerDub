import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peakMax, peaksInView, wavePeaks } from './wavePeaks.js';

test('wavePeaks keeps the loudest sample of either channel per slice', () => {
  const left = Float32Array.from([0.1, -0.5, 0, 0, 0.2, 0.2, 0, 0, 0, 0.9]);
  const right = Float32Array.from([0, 0, 0, -0.3, 0, 0.4, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(wavePeaks([left, right], 10, 5)).map((v) => +v.toFixed(2)), [0.5, 0.3, 0.4, 0, 0.9]);
  assert.equal(wavePeaks([], 10, 5).length, 0);
  assert.equal(wavePeaks([new Float32Array(3)], 10, 5).length, 2);
});

test('peaksInView takes the loudest peak under each column and is 0 past the end', () => {
  const peaks = Float32Array.from([0.1, 0.8, 0.2, 0.3]);
  assert.deepEqual(Array.from(peaksInView(peaks, 0, 2000, 2, 2)).map((v) => +v.toFixed(2)), [0.8, 0.3]);
  // Zoomed in further than one peak a column: neighbouring columns show the same peak, never nothing.
  assert.deepEqual(Array.from(peaksInView(peaks, 0, 500, 4, 2)).map((v) => +v.toFixed(2)), [0.1, 0.1, 0.1, 0.1]);
  assert.deepEqual(Array.from(peaksInView(peaks, 1000, 4000, 3, 2)).map((v) => +v.toFixed(2)), [0.3, 0, 0]);
  assert.deepEqual(Array.from(peaksInView(peaks, -1000, 1000, 2, 2)).map((v) => +v.toFixed(2)), [0.1, 0.8]);
  assert.equal(peaksInView(peaks, 100, 100, 5, 2).every((v) => v === 0), true);
  assert.deepEqual(Array.from(peaksInView(Float32Array.from([0, 1]), 0, 750, 1, 2)), [1]);
});

test('peakMax is never 0', () => {
  assert.equal(peakMax(Float32Array.from([0.2, 0.6])).toFixed(1), '0.6');
  assert.equal(peakMax(new Float32Array(4)), 1);
});
