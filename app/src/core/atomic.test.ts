import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renameRetrying, renameRetryingSync, swapFile, SWAP_WAITS_MS, writeJsonAtomic, writeTextAtomic } from './atomic.js';

test('two writes at once both finish, one wins, and no temporary file is left', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
  const f = path.join(dir, 'x.json');
  await Promise.all([writeJsonAtomic(f, { a: 1 }), writeJsonAtomic(f, { a: 2 }), writeJsonAtomic(f, { a: 3 })]);
  assert.ok([1, 2, 3].includes((JSON.parse(fs.readFileSync(f, 'utf8')) as { a: number }).a));
  assert.deepEqual(fs.readdirSync(dir), ['x.json']);
  const t = path.join(dir, 'y.txt');
  await Promise.all([writeTextAtomic(t, 'one\n'), writeTextAtomic(t, 'two\n')]);
  assert.match(fs.readFileSync(t, 'utf8'), /^(one|two)\n$/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['x.json', 'y.txt']);
});

// On Windows a rename can fail for a moment while antivirus or the indexer holds the file.
const busy = (code: string, times: number) => {
  let calls = 0;
  const rename = async () => {
    calls++;
    if (calls <= times) throw Object.assign(new Error(code), { code });
  };
  return { rename, calls: () => calls };
};

test('renameRetrying: on Windows a busy file is tried again, up to 5 more times', async () => {
  const ok = busy('EPERM', 3);
  await renameRetrying('a', 'b', 'win32', ok.rename, 0);
  assert.equal(ok.calls(), 4);
  const never = busy('EBUSY', 99);
  await assert.rejects(renameRetrying('a', 'b', 'win32', never.rename, 0), /EBUSY/);
  assert.equal(never.calls(), 6);
});

test('renameRetrying: on the Mac, and for other errors, it fails at once as before', async () => {
  const mac = busy('EPERM', 1);
  await assert.rejects(renameRetrying('a', 'b', 'darwin', mac.rename, 0), /EPERM/);
  assert.equal(mac.calls(), 1);
  const missing = busy('ENOENT', 1);
  await assert.rejects(renameRetrying('a', 'b', 'win32', missing.rename, 0), /ENOENT/);
  assert.equal(missing.calls(), 1);
});

const busySync = (code: string, times: number) => {
  let calls = 0;
  const rename = () => {
    calls++;
    if (calls <= times) throw Object.assign(new Error(code), { code });
  };
  return { rename, calls: () => calls };
};

test('renameRetryingSync: on Windows a busy file is tried again, up to 5 more times', () => {
  const ok = busySync('EPERM', 3);
  renameRetryingSync('a', 'b', 'win32', ok.rename, 0);
  assert.equal(ok.calls(), 4);
  const never = busySync('EACCES', 99);
  assert.throws(() => renameRetryingSync('a', 'b', 'win32', never.rename, 0), /EACCES/);
  assert.equal(never.calls(), 6);
});

test('renameRetryingSync: on the Mac, and for other errors, it fails at once as before', () => {
  const mac = busySync('EPERM', 1);
  assert.throws(() => renameRetryingSync('a', 'b', 'darwin', mac.rename, 0), /EPERM/);
  assert.equal(mac.calls(), 1);
  const missing = busySync('ENOENT', 1);
  assert.throws(() => renameRetryingSync('a', 'b', 'win32', missing.rename, 0), /ENOENT/);
  assert.equal(missing.calls(), 1);
});

test('swapFile: on Windows a busy video is tried again for about 10 s, then a plain message names the file', async () => {
  assert.ok(SWAP_WAITS_MS.reduce((a, b) => a + b, 0) >= 9000);
  const zero = SWAP_WAITS_MS.map(() => 0);
  const ok = busy('EBUSY', 6);
  await swapFile('ep01.mp4.part.mp4', 'ep01.mp4', 'win32', ok.rename, zero);
  assert.equal(ok.calls(), 7);
  const never = busy('EPERM', 99);
  await assert.rejects(swapFile('x/ep01.mp4.part.mp4', 'x/ep01.mp4', 'win32', never.rename, zero), (e: NodeJS.ErrnoException) => /Windows would not replace ep01\.mp4: another program has it open/.test(e.message) && e.code === 'EPERM');
  assert.equal(never.calls(), SWAP_WAITS_MS.length + 1);
});

test('swapFile: on the Mac, and for other errors, one plain rename as before; a real rename works', async () => {
  const mac = busy('EPERM', 1);
  await assert.rejects(swapFile('a', 'b', 'darwin', mac.rename), /EPERM/);
  assert.equal(mac.calls(), 1);
  const missing = busy('ENOENT', 1);
  await assert.rejects(swapFile('a', 'b', 'win32', missing.rename), /ENOENT/);
  assert.equal(missing.calls(), 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-'));
  try {
    fs.writeFileSync(path.join(dir, 'v.mp4.part.mp4'), 'new');
    fs.writeFileSync(path.join(dir, 'v.mp4'), 'old');
    await swapFile(path.join(dir, 'v.mp4.part.mp4'), path.join(dir, 'v.mp4'));
    assert.deepEqual(fs.readdirSync(dir), ['v.mp4']);
    assert.equal(fs.readFileSync(path.join(dir, 'v.mp4'), 'utf8'), 'new');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
