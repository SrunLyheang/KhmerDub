import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mmss, planCuts, planOptsFrom, planWithLadder, PlanError, DEFAULT_PLAN_OPTS, MERGE_FACTOR, type Cut } from './plan.js';
import { levelKey, type Level, type Silence } from '../media/silence.js';

const sil = (mid: number, dur = 1): Silence => ({ start: mid - dur / 2, end: mid + dur / 2, duration: dur });
const min = (m: number) => m * 60;
const ends = (cuts: Cut[]) => cuts.map((c) => Math.round(c.end));

test('38-minute video: cuts land in silences and episodes stay within the limits', () => {
  const cuts = planCuts(min(38), [sil(870, 0.8), sil(910, 1.2), sil(1740, 1)]);
  assert.deepEqual(ends(cuts), [910, 1740, min(38)]);
  for (const c of cuts.slice(0, -1)) assert.ok(c.end - c.start >= min(10) && c.end - c.start <= min(20));
  assert.equal(cuts[0]!.start, 0);
  assert.equal(cuts[1]!.start, cuts[0]!.end);
  assert.equal(cuts[0]!.silence!.cutAt, cuts[0]!.end);
  assert.equal(cuts.at(-1)!.silence, undefined);
});

test('a remainder of 5 minutes or more is its own episode', () => {
  assert.deepEqual(ends(planCuts(min(26), [sil(min(18))])), [min(18), min(26)]);
});

test('a remainder under 5 minutes is merged into the previous episode', () => {
  const cuts = planCuts(min(20) + 50, [sil(min(16))]);
  assert.deepEqual(cuts, [{ start: 0, end: min(20) + 50 }]);
});

test('merging past maxMergedMin throws', () => {
  const opts = { ...DEFAULT_PLAN_OPTS, maxMergedMin: 20.5 };
  assert.throws(() => planCuts(min(20) + 50, [sil(min(16))], opts), PlanError);
});

test('no silence in the window throws a PlanError naming the window', () => {
  assert.throws(
    () => planCuts(min(40), [sil(min(5)), sil(min(25))]),
    (e: unknown) => e instanceof PlanError && e.message.includes('10:00') && e.message.includes('20:00'),
  );
});

test('prefers a cut that leaves a long enough rest', () => {
  assert.deepEqual(ends(planCuts(min(25), [sil(min(19), 2), sil(min(10.5), 1)])), [min(19), min(25)]);
  assert.deepEqual(ends(planCuts(min(24), [sil(min(19.5), 2), sil(min(10.5), 1)])), [min(10.5), min(24)]);
});

test('relaxes the rest rule when no cut leaves enough', () => {
  assert.equal(Math.round(planCuts(min(21), [sil(min(17), 1)])[0]!.end), min(21));
  assert.deepEqual(ends(planCuts(min(21), [sil(min(17), 1)], { ...DEFAULT_PLAN_OPTS, minRestMin: 3 })), [min(17), min(21)]);
});

test('the longest silence wins', () => {
  assert.equal(Math.round(planCuts(min(25), [sil(min(12), 0.6), sil(min(17), 3), sil(min(19), 1)])[0]!.end), min(17));
});

test('a tie goes to the cut closest to 15 minutes', () => {
  assert.equal(Math.round(planCuts(min(25), [sil(min(11), 1), sil(min(14), 1), sil(min(19), 1)])[0]!.end), min(14));
});

test('short videos are one episode', () => {
  for (const m of [3, 12, 20]) assert.deepEqual(planCuts(min(m), []), [{ start: 0, end: min(m) }]);
});

test('custom options split a short test video', () => {
  const opts = { minMin: 1, maxMin: 2, minRestMin: 0.5, maxMergedMin: 3 };
  assert.deepEqual(ends(planCuts(min(5), [sil(90), sil(200)], opts)), [90, 200, min(5)]);
});

test('presets: each window gives episodes inside it, and the merge limit follows maxMin', () => {
  const preset = (minMin: number, maxMin: number, minRestMin: number) => ({ minMin, maxMin, minRestMin, maxMergedMin: maxMin * MERGE_FACTOR });
  const medium = planCuts(min(24), [sil(min(7)), sil(min(14)), sil(min(21))], preset(5, 10, 2.5));
  assert.deepEqual(ends(medium), [min(7), min(14), min(24)]);
  for (const c of medium) assert.ok(c.end - c.start <= min(10));
  assert.ok(planCuts(min(12), [sil(min(4)), sil(min(8))], preset(3, 5, 1.5)).length >= 3);
  assert.deepEqual(ends(planCuts(min(9) + 30, [sil(min(4)), sil(min(8.5))], preset(3, 5, 1.5))), [min(4), min(9) + 30]);
  // And is refused when folding would break the limit.
  assert.throws(() => planCuts(min(9) + 30, [sil(min(4)), sil(min(8.5))], { ...preset(3, 5, 1.5), maxMergedMin: 5 }), PlanError);
});

test('planOptsFrom: a window brings its own rest and merge limit; bad input is rejected', () => {
  assert.deepEqual(planOptsFrom(DEFAULT_PLAN_OPTS, '3,5'), { minMin: 3, maxMin: 5, minRestMin: 1.5, maxMergedMin: 6.25 });
  assert.equal(planOptsFrom(DEFAULT_PLAN_OPTS, '3,5', '1').minRestMin, 1);
  assert.deepEqual(planOptsFrom(DEFAULT_PLAN_OPTS), DEFAULT_PLAN_OPTS);
  for (const bad of ['10', '10,', ',20', 'a,b', '20,10', '-5,10', '10,20,30', '']) {
    assert.throws(() => planOptsFrom(DEFAULT_PLAN_OPTS, bad), /--window/, `window ${JSON.stringify(bad)}`);
  }
  assert.throws(() => planOptsFrom(DEFAULT_PLAN_OPTS, undefined, '10'), /rest/);
  assert.throws(() => planOptsFrom(DEFAULT_PLAN_OPTS, undefined, 'abc'), /rest/);
});

const L1: Level = { noiseDb: -35, minDur: 0.5 };
const L2: Level = { noiseDb: -30, minDur: 0.5 };
const L3: Level = { noiseDb: -25, minDur: 0.3 };

const fakeDetector = (byLevel: Record<string, Silence[]>) => {
  const asked: string[] = [];
  return { asked, get: async (l: Level) => (asked.push(levelKey(l)), byLevel[levelKey(l)] ?? []) };
};

test('ladder: the strictest level that works is used and later levels are never asked for', async () => {
  const d = fakeDetector({ [levelKey(L1)]: [sil(min(15))], [levelKey(L2)]: [sil(min(16))] });
  const r = await planWithLadder(min(26), [L1, L2, L3], d.get);
  assert.equal(r.level, L1);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(d.asked, [levelKey(L1)]);
});

test('ladder: steps down when a level finds no usable silence', async () => {
  const d = fakeDetector({ [levelKey(L2)]: [sil(min(15))] });
  const r = await planWithLadder(min(26), [L1, L2, L3], d.get);
  assert.equal(r.level, L2);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0]!.level, L1);
  assert.match(r.failed[0]!.reason, /10:00 and 20:00/);
  assert.deepEqual(d.asked, [levelKey(L1), levelKey(L2)]);
  assert.equal(r.silenceCount, 1);
});

test('ladder: when every level fails the error names each one', async () => {
  const d = fakeDetector({});
  await assert.rejects(
    planWithLadder(min(26), [L1, L2, L3], d.get),
    (e: unknown) => e instanceof PlanError && [L1, L2, L3].every((l) => e.message.includes(levelKey(l))),
  );
});

test('ladder: an unexpected error is not swallowed', async () => {
  await assert.rejects(planWithLadder(min(26), [L1, L2], async () => { throw new Error('ffmpeg exploded'); }), /ffmpeg exploded/);
});

test('mmss', () => {
  assert.equal(mmss(0), '00:00');
  assert.equal(mmss(65.9), '01:05');
  assert.equal(mmss(7175), '119:35');
});

test('two parts: a 40 % to 60 % window gives exactly one cut, at a silence near the middle', () => {
  const D = min(38);
  const opts = planOptsFrom(DEFAULT_PLAN_OPTS, `${(D * 0.4) / 60},${(D * 0.6) / 60}`);
  const cuts = planCuts(D, [sil(min(5)), sil(min(17)), sil(min(20), 2), sil(min(30))], opts);
  assert.deepEqual(ends(cuts), [min(20), D]);
});
