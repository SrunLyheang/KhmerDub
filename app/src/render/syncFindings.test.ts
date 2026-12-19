import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditSplit, driftSteps, flagTable, overflowLines, rank, render, shift, type Job, type SyncReport, type TimingRow } from './syncFindings.js';

const row = (line: number, start: number, dur: number, src_start: number, src_end: number, km_letters: number): TimingRow =>
  ({ line, start, end: Math.round((start + dur) * 100) / 100, dur, km_letters, src_start, src_end });
const timing: TimingRow[] = [
  row(19, 43.4, 3.72, 43.4, 45.44, 27), row(20, 47.12, 1.68, 47.12, 48.64, 13),
  row(42, 124.98, 4.55, 124.98, 127.16, 37), row(43, 131.71, 0.67, 131.71, 132.21, 6),
  row(93, 290.64, 4.98, 290.62, 293.78, 33), row(94, 295.62, 2.06, 295.6, 297.4, 18),
];
const report: SyncReport = {
  lines: 98,
  counts: { overflow: 3, longPause: 8, lateStart: 2, missingSpeech: 3 },
  severe: 17,
  flagged: [
    { line: 19, flags: ['overflow'], detail: { overflow: 1.68 } },
    { line: 42, flags: ['overflow'], detail: { overflow: 2.37 } },
    { line: 43, flags: ['lateStart'], detail: { lateStart: 0.9 } },
    { line: 93, flags: ['overflow'], detail: { overflow: 1.82 } },
  ],
  missingSpeech: [{ start: 70, end: 77.03 }],
};
const job: Job = { id: 'job4', slowVideo: false, timing, report };

test('the flag table sums the seconds and names the worst place', () => {
  const t = Object.fromEntries(flagTable(report).map((r) => [r.flag, r]));
  assert.deepEqual([t.overflow!.count, t.overflow!.seconds, t.overflow!.over1s, t.overflow!.worst, t.overflow!.worstSeconds], [3, 5.87, 3, 'line 42', 2.37]);
  assert.deepEqual([t.missingSpeech!.seconds, t.missingSpeech!.worst], [7.03, '70-77.03 s']);
  assert.equal(flagTable(report)[0]!.flag, 'missingSpeech', 'most seconds first');
});

test('13 flags after recognition and 17 more after align are one run', () => {
  assert.deepEqual(auditSplit({ ...report, counts: { longPause: 8, lateStart: 2, missingSpeech: 3, overflow: 17 } }), { text: 13, mix: 17 });
});

test('real overflow lines end inside their slot: they run past the line but push nothing', () => {
  const o = Object.fromEntries(overflowLines(job).map((l) => [l.line, l]));
  assert.deepEqual([o[19]!.window, o[19]!.clip, o[19]!.slot, o[19]!.runPast, o[19]!.pushed], [2.04, 3.72, 3.72, 1.68, 0]);
  assert.deepEqual([o[42]!.slot, o[42]!.runPast, o[42]!.pushed], [6.73, 2.37, 0]);
  assert.deepEqual([o[93]!.slot, o[93]!.runPast, o[93]!.pushed], [4.98, 1.82, 0]);
  assert.deepEqual(shift(job), { comparable: true, max: 0.02, last: 0.02, overflow: 3, pushing: 0, pushedSeconds: 0 });
});

test('a report that says how much the clip was sped up shows it; an older one shows nothing', () => {
  const withSpeed: Job = { ...job, report: { ...report, flagged: [{ ...report.flagged[0]!, speedup: 1.9 }, report.flagged[1]!] } };
  assert.deepEqual(overflowLines(withSpeed).map((o) => [o.line, o.speedup]), [[19, 1.9], [42, null]]);
});

test('a clip longer than its slot is counted as a push', () => {
  const pushing: Job = { ...job, timing: [row(19, 43.4, 4.5, 43.4, 45.44, 27), row(20, 48.0, 1.68, 47.12, 48.64, 13)], report: { ...report, flagged: [report.flagged[0]!] } };
  assert.deepEqual([overflowLines(pushing)[0]!.pushed, shift(pushing).pushing, shift(pushing).max], [0.78, 1, 0.88]);
});

test('with slow video the source slot says nothing, so push is not told', () => {
  const slow: Job = { ...job, slowVideo: true };
  assert.deepEqual([overflowLines(slow)[0]!.pushed, shift(slow).comparable, shift(slow).pushing, shift(slow).pushedSeconds], [null, false, null, null]);
});

test('the ranking adds a flag across jobs, most seconds first', () => {
  const r = rank([job, { ...job, id: 'job2', report: { ...report, flagged: [report.flagged[0]!], missingSpeech: [] } }]);
  assert.deepEqual(r.find((x) => x.flag === 'overflow'), { flag: 'overflow', places: 4, seconds: 7.55, over1s: 4, jobs: 2 });
  assert.deepEqual(r.map((x) => x.flag), ['overflow', 'missingSpeech', 'lateStart']);
});

const pushReport: SyncReport = {
  lines: 194,
  counts: { overflow: 2, drift: 6 },
  severe: 6,
  flagged: [
    { line: 158, flags: ['overflow'], detail: { overflow: 1.18 } },
    { line: 159, flags: ['drift'], detail: { drift: 1.41 } },
    { line: 160, flags: ['overflow', 'drift'], detail: { overflow: 0.52, drift: 1.41 } },
    { line: 175, flags: ['drift'], detail: { drift: 1.41 } },
    { line: 176, flags: ['drift'], detail: { drift: 1.41 } },
    { line: 177, flags: ['drift'], detail: { drift: 1.64 } },
  ],
  missingSpeech: [],
};

test('drift steps are the pushes: one per jump, not one per late line', () => {
  assert.deepEqual(driftSteps(pushReport), [
    { line: 159, drift: 1.41, step: 1.41, cause: 158, causeOverflow: 1.18 },
    { line: 177, drift: 1.64, step: 0.23, cause: 176, causeOverflow: null },
  ]);
  assert.deepEqual(driftSteps(report), [], 'no drift, no step');
});

test('a bare report with no timing still gets its flag and drift tables', () => {
  const bare: Job = { id: 'bare', slowVideo: false, timing: null, report: pushReport };
  assert.deepEqual([overflowLines(bare), shift(bare).max], [[], 0]);
  const md = render([job, bare]);
  assert.match(md, /\| bare \| 159 \| 1\.41 \| 1\.41 \| 158 \| 1\.18 \| 6 \|/);
  assert.doesNotMatch(md.split('### Does an overflowing')[1]!, /\| bare \|/, 'timing tables leave the bare job out');
});
