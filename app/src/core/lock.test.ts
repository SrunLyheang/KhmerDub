import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireLock, lockHolder } from './lock.js';

const tmpLock = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lock-')), '.lock');

test('second acquire fails while the first holds the lock, and works after release', () => {
  const file = tmpLock();
  const release = acquireLock(file);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[0], String(process.pid));
  assert.throws(() => acquireLock(file), new RegExp(`another job is running \\(pid ${process.pid}\\)`));
  release();
  assert.equal(fs.existsSync(file), false);
  acquireLock(file)();
});

test('a lock whose pid is dead is taken over', () => {
  const file = tmpLock();
  const deadPid = spawnSync(process.execPath, ['-e', '']).pid; // A process that has already finished (no `true` on Windows,
  fs.writeFileSync(file, String(deadPid));
  const release = acquireLock(file);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[0], String(process.pid));
  release();
});

test('a lock file with garbage in it counts as stale', () => {
  const file = tmpLock();
  fs.writeFileSync(file, 'not a pid');
  acquireLock(file)();
});

test('a lock from an earlier boot is stale even when its pid is alive (pid reuse)', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lock-boot-')), '.lock');
  fs.writeFileSync(file, `${process.pid}\n${Date.now() - 86_400_000}`);
  assert.equal(lockHolder(file), null);
  const release = acquireLock(file);
  assert.equal(lockHolder(file), process.pid);
  release();
});
