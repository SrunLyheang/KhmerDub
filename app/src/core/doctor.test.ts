import assert from 'node:assert/strict';
import test from 'node:test';
import { doctorSetup, runChecks } from './doctor.js';

const passing = { name: 'tool', check: async () => 'installed' };

test('doctor prints the fix and keeps checking after a failure', async () => {
  const lines: string[] = [];
  const failing = { name: 'missing', check: async () => { throw new Error('Install it'); } };
  assert.equal(await runChecks([failing, passing], line => lines.push(line)), 1);
  assert.deepEqual(lines, [
    'FAIL  missing: Install it',
    'ok    tool: installed',
    '1 problem(s). Fix them in order, then run doctor again.',
  ]);
});

test('doctor returns zero when every check passes', async () => {
  const lines: string[] = [];
  assert.equal(await runChecks([passing], line => lines.push(line)), 0);
  assert.deepEqual(lines, ['ok    tool: installed', 'All good. Start with: npm run serve']);
});

test('doctor uses Homebrew and bin/python on macOS and Windows paths and fixes on Windows', () => {
  assert.deepEqual(doctorSetup('darwin'), {
    ffmpeg: 'Run brew install ffmpeg', ytdlp: 'Run brew install yt-dlp', python: 'bin/python',
  });
  assert.deepEqual(doctorSetup('win32'), {
    ffmpeg: 'Put ffmpeg 8.1 on PATH', ytdlp: 'Run winget install yt-dlp.yt-dlp', python: 'Scripts/python.exe',
  });
});
