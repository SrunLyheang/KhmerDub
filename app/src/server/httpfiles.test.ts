import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { attachment, isVideoId, serveFile } from './httpfiles.js';

test('isVideoId: a real id passes; a path trick never does', () => {
  assert.equal(isVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isVideoId('bilibili-BV1GJ411x7h7'), true);
  assert.equal(isVideoId('../etc'), false);
  assert.equal(isVideoId(''), false);
});

test('attachment: an ASCII fallback plus the real name in UTF-8', () => {
  assert.equal(attachment('a "b".mp4'), `attachment; filename="a _b_.mp4"; filename*=UTF-8''a%20%22b%22.mp4`);
  assert.match(attachment('រឿង.mp4'), /^attachment; filename="___\.mp4"; filename\*=UTF-8''%E1%9E/);
});

function fakeRes() {
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c: Buffer) => chunks.push(c));
  const res = Object.assign(out, { status: 0, writeHead(s: number) { res.status = s; return res; } });
  const done = new Promise<string>((r) => out.on('finish', () => r(Buffer.concat(chunks).toString())));
  return { res, done };
}
const ask = async (file: string, range?: string) => {
  const { res, done } = fakeRes();
  serveFile({ headers: range ? { range } : {} } as http.IncomingMessage, res as unknown as http.ServerResponse, file);
  return { status: res.status, body: await done };
};

test('serveFile: suffix and open-ended ranges; a start past the end is 416', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-range-'));
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, '0123456789');
  assert.deepEqual(await ask(file), { status: 200, body: '0123456789' });
  assert.deepEqual(await ask(file, 'bytes=2-4'), { status: 206, body: '234' });
  assert.deepEqual(await ask(file, 'bytes=-3'), { status: 206, body: '789' });
  assert.deepEqual(await ask(file, 'bytes=-50'), { status: 206, body: '0123456789' });
  assert.deepEqual(await ask(file, 'bytes=7-'), { status: 206, body: '789' });
  assert.deepEqual(await ask(file, 'bytes=10-'), { status: 416, body: '' });
  assert.deepEqual(await ask(file, 'bytes=12-20'), { status: 416, body: '' });
  fs.rmSync(dir, { recursive: true, force: true });
});
