import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LEVELS, loadSilences, parseSilenceLog, type Silence } from './silence.js';

const ID = 'abcdefghijk';

async function setup() {
  const jobsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'silence-test-'));
  await fs.mkdir(path.join(jobsDir, ID));
  const cacheFile = path.join(jobsDir, ID, 'silences.json');
  let calls = 0;
  const found: Silence[] = [{ start: 1, end: 2, duration: 1 }];
  const detect = async () => (calls++, found);
  return { jobsDir, cacheFile, detect, found, calls: () => calls };
}

test('parses start/end pairs from ffmpeg output', () => {
  const lines = [
    '[silencedetect @ 0x6000] silence_start: 12.5',
    '[silencedetect @ 0x6000] silence_end: 14 | silence_duration: 1.5',
    'size=N/A time=00:00:30.00 bitrate=N/A speed= 300x',
    '[silencedetect @ 0x6000] silence_start: 20',
    '[silencedetect @ 0x6000] silence_end: 20.75 | silence_duration: 0.75',
  ];
  assert.deepEqual(parseSilenceLog(lines, 100), [
    { start: 12.5, end: 14, duration: 1.5 },
    { start: 20, end: 20.75, duration: 0.75 },
  ]);
});

test('a silence that runs to the end of the file is closed at the duration', () => {
  const lines = ['[silencedetect @ 0x1] silence_start: 95.5'];
  assert.deepEqual(parseSilenceLog(lines, 100), [{ start: 95.5, end: 100, duration: 4.5 }]);
});

test('malformed lines are ignored', () => {
  const lines = [
    'silence_start: abc',
    '[silencedetect @ 0x1] silence_end: 5 | silence_duration: 2',
    '[silencedetect @ 0x1] silence_start: 10',
    'garbage | silence_duration:',
    '[silencedetect @ 0x1] silence_end: 11 | silence_duration: 1',
    '',
  ];
  assert.deepEqual(parseSilenceLog(lines, 100), [{ start: 10, end: 11, duration: 1 }]);
});

test('numbers in exponent form (5.2e-05) are read correctly', () => {
  const lines = ['silence_start: 5.2e-05', 'silence_end: 3.1 | silence_duration: 3.09995'];
  const [s] = parseSilenceLog(lines, 100);
  assert.ok(s!.start < 0.001 && s!.end === 3.1);
});

test('loadSilences: detects once, then serves the cache', async () => {
  const t = await setup();
  const opts = { jobsDir: t.jobsDir, detect: t.detect };
  assert.deepEqual(await loadSilences(ID, LEVELS[0]!, opts), t.found);
  assert.deepEqual(await loadSilences(ID, LEVELS[0]!, opts), t.found);
  assert.equal(t.calls(), 1);
  await loadSilences(ID, LEVELS[1]!, opts);
  assert.equal(t.calls(), 2);
});

test('loadSilences: --redetect ignores the cache', async () => {
  const t = await setup();
  const opts = { jobsDir: t.jobsDir, detect: t.detect };
  await loadSilences(ID, LEVELS[0]!, opts);
  await loadSilences(ID, LEVELS[0]!, { ...opts, redetect: true });
  assert.equal(t.calls(), 2);
});

test('loadSilences: an old-format (array) or corrupt cache file is rebuilt, not fatal', async () => {
  for (const bad of ['[{"start":1,"end":2,"duration":1}]', '{', '"hello"']) {
    const t = await setup();
    await fs.writeFile(t.cacheFile, bad);
    assert.deepEqual(await loadSilences(ID, LEVELS[0]!, { jobsDir: t.jobsDir, detect: t.detect }), t.found);
    assert.equal(t.calls(), 1);
    assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(t.cacheFile, 'utf8'))), ['-35dB/0.5s']);
  }
});

test('a slightly negative start is clamped to 0', () => {
  const lines = ['silence_start: -0.02', 'silence_end: 1.5 | silence_duration: 1.52'];
  assert.equal(parseSilenceLog(lines, 100)[0]!.start, 0);
});

import { parseSceneLog } from './silence.js';
test('parseSceneLog reads showinfo times only', () => {
  assert.deepEqual(parseSceneLog(['[Parsed_showinfo_2 @ 0x1] n: 0 pts: 1 pts_time:12.5 pos: 3', 'frame=1 pts_time:99', '[Parsed_showinfo_2 @ 0x1] n: 1 pts_time:40']), [12.5, 40]);
});
