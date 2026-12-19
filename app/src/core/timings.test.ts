import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { partStartedAt, readTimings, recordTiming, stageRates, stageSums, summarizeTimings, timeLeft, type TimingEntry } from './timings.js';

const e = (ep: string | null, stage: string, sec: number, videoSec: number): TimingEntry => ({ ep, stage, sec, videoSec, at: '' });

const t = (ep: string, stage: string, sec: number, videoSec: number, iso: string): TimingEntry => ({ ep, stage, sec, videoSec, at: iso });
const fresh = [t('1', 'prepare', 0, 100, '2026-10-01T00:00:00Z'), t('1', 'recogn', 30, 100, '2026-10-01T00:00:30Z'), t('1', 'dubbing', 50, 100, '2026-10-01T00:01:20Z'), t('1', 'copy', 0, 100, '2026-10-01T00:01:20Z')];
const remake = [t('1', 'prepare', 0, 100, '2026-10-02T00:00:00Z'), t('1', 'recogn', 1, 100, '2026-10-02T00:00:01Z'), t('1', 'dubbing', 19, 100, '2026-10-02T00:00:20Z'), t('1', 'copy', 0, 100, '2026-10-02T00:00:20Z')];

test('stageRates: fresh parts and re-made parts (cached recognition) are timed apart; unfinished passes do not count', () => {
  const r = stageRates(stageSums([...fresh, ...remake, t('2', 'prepare', 0, 100, '2026-10-03T00:00:00Z'), t('2', 'recogn', 900, 100, '2026-10-03T00:15:00Z')]))!;
  assert.deepEqual([...r.fresh], [['prepare', 0], ['recogn', 0.3], ['dubbing', 0.5], ['copy', 0]]);
  assert.deepEqual([...r.cached], [['prepare', 0], ['recogn', 0.01], ['dubbing', 0.19], ['copy', 0]]);
  assert.equal(stageRates(stageSums(remake)), undefined);
});

test('timeLeft: stages done this run come off; elapsed comes off the current stage only; a re-made part uses cached rates', () => {
  const r = stageRates(stageSums([...fresh, ...remake]))!;
  const start = Date.parse('2026-10-05T00:00:00Z');
  const run = [t('9', 'prepare', 0, 200, '2026-10-05T00:00:00Z'), t('9', 'recogn', 60, 200, '2026-10-05T00:01:00Z')];
  const now = Date.parse('2026-10-05T00:01:40Z');
  const a = timeLeft(r, run, [{ id: '9', videoSec: 200, running: true }, { id: '10', videoSec: 100, running: false }], start, now);
  assert.equal(a.sec, 60 + 80);
  assert.ok(Math.abs(a.done - (200 * 0.625) / 300) < 1e-9);
  // Overrunning dubbing holds at the floor instead of eating later stages.
  assert.equal(timeLeft(r, run, [{ id: '9', videoSec: 200, running: true }], start, Date.parse('2026-10-05T01:00:00Z')).sec, 15);
  assert.equal(timeLeft(r, fresh, [{ id: '1', videoSec: 100, running: false }], start, now).sec, 20);
});

test('timeLeft: a re-made part whose current stage overruns its cached time is timed fresh from there', () => {
  const r = stageRates(stageSums([...fresh, ...remake]))!;
  const start = Date.parse('2026-10-05T00:00:00Z');
  const run = [t('1', 'prepare', 0, 100, '2026-10-05T00:00:00Z'), t('1', 'recogn', 1, 100, '2026-10-05T00:00:01Z')];
  const part = [{ id: '1', videoSec: 100, running: true }];
  assert.equal(timeLeft(r, run, part, start, Date.parse('2026-10-05T00:00:11Z')).sec, 15);
  assert.equal(timeLeft(r, run, part, start, Date.parse('2026-10-05T00:00:31Z')).sec, 20);
});

test('summarizeTimings: the last run of an episode stage wins', () => {
  const { rows, totalSec } = summarizeTimings([e('ep01', 'recogn', 40, 600), e('ep01', 'recogn', 2, 600)]);
  assert.deepEqual(rows.map((r) => [r.stage, r.sec]), [['recogn', 2]]);
  assert.equal(totalSec, 2);
});

test('summarizeTimings: seconds per video minute and share across episodes', () => {
  const { rows } = summarizeTimings([e('ep01', 'recogn', 30, 600), e('ep02', 'recogn', 30, 600), e('ep01', 'burn', 20, 600)]);
  const recogn = rows.find((r) => r.stage === 'recogn')!;
  assert.equal(recogn.sec, 60);
  assert.equal(recogn.perVideoMin, 3);
  assert.equal(recogn.share, 0.75);
});

test('summarizeTimings: job-level rows use the whole source length', () => {
  const { rows } = summarizeTimings([e(null, 'download', 12, 1200), e(null, 'cut', 30, 1200), e('ep01', 'recogn', 10, 600)]);
  assert.deepEqual(rows.map((r) => r.stage), ['download', 'cut', 'recogn']);
  assert.equal(rows[1]!.perVideoMin, 1.5);
});

test('recordTiming appends lines that readTimings reads back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timings-'));
  recordTiming('local-0000000a', { ep: 'ep01', stage: 'burn', sec: 1.234, videoSec: 60 }, dir);
  recordTiming('local-0000000a', { ep: null, stage: 'cut', sec: 3, videoSec: 60 }, dir);
  const lines = readTimings('local-0000000a', dir);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.sec, 1.2);
  assert.match(lines[0]!.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(lines[1]!.ep, null);
  assert.deepEqual(readTimings('local-0000000b', dir), []);
});

test('partStartedAt: last line of another part since the run started', () => {
  const at = (ep: string | null, iso: string): TimingEntry => ({ ep, stage: 's', sec: 1, videoSec: 60, at: iso });
  const start = Date.parse('2026-10-28T10:00:00Z');
  const lines = [at('ep01', '2026-10-27T09:00:00Z'), at(null, '2026-10-28T10:05:00Z'), at('ep01', '2026-10-28T10:20:00Z'), at('ep02', '2026-10-28T10:30:00Z')];
  assert.equal(partStartedAt(lines, 'ep02', start), Date.parse('2026-10-28T10:20:00Z'));
  assert.equal(partStartedAt(lines.slice(0, 1), 'ep02', start), start);
});
