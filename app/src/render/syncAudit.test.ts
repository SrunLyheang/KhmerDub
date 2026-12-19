import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAudit, trimReport } from './syncAudit.js';

const dirWith = (body?: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  if (body !== undefined) fs.writeFileSync(path.join(d, 'sync-report.json'), body);
  return d;
};

test('a report with a summary gives the note and how many lines are over a second off', () => {
  const d = dirWith(JSON.stringify({ summary: '3 sync flags in 90 lines, 1 over a second off (see sync-report.json)', severe: 1 }));
  assert.deepEqual(readAudit(d), { audit: '3 sync flags in 90 lines, 1 over a second off (see sync-report.json)', auditSevere: 1 });
});

test('a clean report (empty summary), no report and a broken report all give no note', () => {
  assert.deepEqual(readAudit(dirWith(JSON.stringify({ summary: '', severe: 0 }))), {});
  assert.deepEqual(readAudit(dirWith()), {});
  assert.deepEqual(readAudit(dirWith('{not json')), {});
});

test('trimReport drops flags and speech past the cut and counts again', () => {
  const rep = {
    lines: 4, counts: { overflow: 2, missingSpeech: 1 }, severe: 2, summary: 'x',
    flagged: [{ line: 1, flags: ['overflow'], detail: { overflow: 0.4 } }, { line: 4, flags: ['overflow'], detail: { overflow: 2 } }],
    missingSpeech: [{ start: 50, end: 53 }],
  };
  const t = trimReport(rep, 2, 40);
  assert.deepEqual([t.lines, t.severe, t.counts, t.flagged.length, t.missingSpeech.length], [2, 0, { overflow: 1 }, 1, 0]);
  assert.equal(t.summary, '1 sync flags in 2 lines (see sync-report.json)');
});
