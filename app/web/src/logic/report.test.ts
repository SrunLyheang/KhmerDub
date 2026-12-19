import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byPart, counts, openPlaces, words, type ReportData, type ReportEntry } from './report.js';

const e = (ep: string, key: string, over: Partial<ReportEntry['issue']> = {}, rest: Partial<ReportEntry> = {}): ReportEntry => ({
  issue: { key, ep, kind: 'sync', flag: 'overflow', severe: false, start: 5, ...over }, seen: 't', ...rest,
});
const data: ReportData = {
  parts: [{ id: 'ep01', title: 'Part 1', status: 'done' }, { id: 'ep02', title: 'Part 2', status: 'done' }],
  entries: [
    e('ep01', 'a', { start: 9 }),
    e('ep01', 'b', { start: 20, severe: true }),
    e('ep01', 'c', {}, { fixedAt: 'x', by: 'auto' }),
    e('ep02', 'd', { kind: 'clips', flag: 'missingClips', value: 3, severe: true }, { fixedAt: 'x', by: 'you' }),
  ],
};

test('counts and the open / fixed filter', () => {
  assert.deepEqual(counts(data.entries), { open: 2, fixed: 2 });
  assert.deepEqual(byPart(data, 'open').map((g) => [g.part.id, g.entries.map((x) => x.issue.key)]), [['ep01', ['b', 'a']]]);
  assert.deepEqual(byPart(data, 'fixed').map((g) => g.part.id), ['ep01', 'ep02']);
  assert.deepEqual(byPart(data, 'all')[0]!.entries.map((x) => x.issue.key), ['b', 'a', 'c']);
});

test('the new problems are said in words', () => {
  assert.match(words(data.entries[3]!).why, /3 lines have no Khmer voice clip/);
  assert.equal(words(e('ep01', 'x', { flag: 'thai' })).title, 'Thai or Chinese letters in a Khmer line');
});

test('open problems become places: one line with two flags is one place, fixed ones are left out', () => {
  const list = [
    e('ep01', 'p', { line: 4, flag: 'overflow' }),
    e('ep01', 'q', { line: 4, flag: 'longPause' }),
    e('ep02', 'r', { line: 4, flag: 'thai', kind: 'translation' }),
    e('ep01', 's', { start: 30, flag: 'missingSpeech' }),
    e('ep01', 't', { line: 9 }, { fixedAt: 'x' }),
  ];
  assert.deepEqual(openPlaces(list), [['overflow', 'longPause'], ['thai'], ['missingSpeech']]);
});
