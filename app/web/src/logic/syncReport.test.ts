import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditWords, explain, inPart, items, nextSteps, tally, type SyncReport } from './syncReport.js';

const rep: SyncReport = {
  lines: 10,
  counts: { overflow: 2, longPause: 1, missingSpeech: 1 },
  severe: 2,
  flagged: [
    { line: 7, start: 30, end: 33, flags: ['overflow'], detail: { overflow: 1.68 } },
    { line: 3, start: 10, end: 14, flags: ['overflow', 'longPause'], detail: { overflow: 0.6, longPause: 2.4 } },
  ],
  missingSpeech: [{ start: 20, end: 27 }],
};

test('lines and gaps come in time order, severe when a number reaches a second', () => {
  const list = items(rep);
  assert.deepEqual(list.map((i) => i.key), ['l3', 'g20', 'l7']);
  assert.deepEqual(list.map((i) => i.severe), [true, true, true]);
  const small = items({ ...rep, flagged: [{ line: 1, start: 0, end: 1, flags: ['overflow'], detail: { overflow: 0.6 } }], missingSpeech: [] });
  assert.equal(small[0]!.severe, false);
});

test('places per problem are counted, most first', () => {
  assert.deepEqual(tally(items(rep)), [['overflow', 2], ['longPause', 1], ['missingSpeech', 1]]);
});

test('a flag is said in words with its number', () => {
  assert.match(explain('overflow', 1.68).why, /1\.7 s longer/);
  assert.doesNotMatch(explain('overflow', 1.68).why, /pushes every line/);
  assert.match(explain('overflow', 1.68).why, /Voice off its place/);
  assert.match(explain('drift', -0.8).why, /earlier/);
  assert.match(explain('missingSpeech', undefined, { start: 70, end: 77 }).why, /7\.0 s/);
  assert.equal(explain('unheard-of', 1).title, 'unheard-of');
});

test('a place is timed in the part: a line by its cue, a gap by its source time less the part start', () => {
  assert.deepEqual(inPart({ start: 330, end: 333 }, { start: 30500, end: 33000 }, 300), { start: 30.5, end: 33 });
  assert.deepEqual(inPart({ start: 320, end: 327 }, undefined, 300), { start: 20, end: 27 });
  assert.deepEqual(inPart({ start: 20, end: 27 }, undefined), { start: 20, end: 27 });
});

test('the part note drops the file name and says places, other notes kept', () => {
  assert.equal(auditWords('30 sync flags in 98 lines, 17 over a second off (see sync-report.json)'), '30 places where the voice is off, in 98 lines, 17 over a second off');
  assert.equal(auditWords('Cliffhanger skipped: no key · 1 sync flags in 2 lines (see sync-report.json)'), 'Cliffhanger skipped: no key · 1 place where the voice is off, in 2 lines');
});

test('what to do: places grouped by their fix, the Khmer first, a place counted once per step', () => {
  assert.deepEqual(nextSteps(items(rep).map((i) => i.problems.map((p) => p.flag))), [
    { kind: 'shorten', places: 2 },
    { kind: 'remake', places: 1 },
    { kind: 'listen', places: 1 },
  ]);
  assert.deepEqual(nextSteps([['overflow', 'drift'], ['thai'], ['cliffhangerSkipped']]), [
    { kind: 'shorten', places: 1 },
    { kind: 'write', places: 1 },
    { kind: 'other', places: 1 },
  ]);
  assert.deepEqual(nextSteps([]), []);
});
