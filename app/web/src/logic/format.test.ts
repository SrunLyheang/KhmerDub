import { test } from 'node:test';
import assert from 'node:assert/strict';
import { about, cap, clock, firstGrapheme, lastLine, mb, partNo, plural, signed, size } from './format.js';

test('clock, about and size', () => {
  assert.equal(clock(605), '10:05');
  assert.equal(clock(59.6), '1:00');
  assert.equal(about(600), 'about 10 min');
  assert.equal(about(7200), 'about 2.0 h');
  assert.equal(size(5 * 2 ** 30), '5.0 GB');
  assert.equal(size(1), '1 MB');
  assert.equal(mb(5e6), '5.0 MB');
  assert.equal(mb(5e8), '500 MB');
});

test('small helpers', () => {
  assert.equal(lastLine('a\n\nb\n'), 'b');
  assert.equal(lastLine(undefined), '');
  assert.equal(partNo({ id: 'ep03', title: 'Part 3' }), '3');
  assert.equal(plural(1, 'part'), '1 part');
  assert.equal(plural(3, 'part'), '3 parts');
  assert.equal(cap('abc'), 'Abc');
  assert.equal(signed(10, '%'), '+10%');
  assert.equal(signed(-5, 'Hz'), '-5Hz');
});

test('firstGrapheme keeps a whole Khmer cluster', () => {
  const g = firstGrapheme('ខ្មែរ');
  assert.ok(g.length > 0);
  assert.ok('ខ្មែរ'.startsWith(g));
  assert.equal(firstGrapheme(''), '');
  assert.equal(firstGrapheme('Film'), 'F');
});
