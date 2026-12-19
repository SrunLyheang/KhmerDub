import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLinks } from './links.js';

test('parseLinks names the site, flags bad lines and repeats, and counts blank lines', () => {
  const r = parseLinks('https://youtu.be/dQw4w9WgXcQ\n\njunk\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://m.bilibili.com/video/BV1GJ411x7h7\nhttps://b23.tv/AbCdEf\n');
  assert.deepEqual(r.map((x) => [x.line, x.status]), [[1, 'ok'], [3, 'bad'], [4, 'dup'], [5, 'ok'], [6, 'bad']]);
  assert.equal((r[2] as { of: number }).of, 1);
  assert.deepEqual(r[3], { line: 5, text: 'https://m.bilibili.com/video/BV1GJ411x7h7', status: 'ok', id: 'bilibili-BV1GJ411x7h7', site: 'Bilibili' });
  assert.match((r[4] as { why: string }).why, /short share link/);
});
