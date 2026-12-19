import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appleScript, makeNotifier, message, proxyEnv, validateProxy } from './notify.js';

test('message: done, failed with part and reason, queue finished', () => {
  assert.equal(message({ kind: 'done', title: 'Film', parts: 7 }), 'Done: Film (7 parts)');
  assert.equal(message({ kind: 'done', title: 'Film', parts: 1 }), 'Done: Film (1 part)');
  assert.equal(message({ kind: 'failed', title: 'Film', part: 'Part 3', reason: 'trans: no key' }), 'Failed: Film, Part 3: trans: no key');
  assert.equal(message({ kind: 'queue-empty' }), 'Queue finished');
});

test('quotes and backslashes cannot end the AppleScript string; long text is cut', () => {
  const s = appleScript('He said "hi" \\ bye');
  assert.equal(s, 'display notification "He said hi bye" with title "KhmerDub" sound name "Glass"');
  assert.ok(message({ kind: 'done', title: 'x'.repeat(500), parts: 1 }).length <= 200);
});

test('notifier: same text within 10 s sent once, off sends nothing but a test, a failing osascript marks blocked', async () => {
  let t = 0;
  let on = true;
  let code = 0;
  const sent: string[] = [];
  const n = makeNotifier({ enabled: async () => on, now: () => t, send: async (s) => (sent.push(s), code), platform: 'darwin' }); // The Mac's notifier; Windows: the W2 test below
  await n({ kind: 'queue-empty' });
  t = 9_000;
  await n({ kind: 'queue-empty' });
  assert.equal(sent.length, 1);
  t = 20_000;
  await n({ kind: 'queue-empty' });
  assert.equal(sent.length, 2);
  on = false;
  t = 40_000;
  await n({ kind: 'queue-empty' });
  assert.equal(sent.length, 2);
  await n({ kind: 'test' });
  assert.equal(sent.length, 3);
  code = 1;
  await n({ kind: 'test' });
  assert.equal(n.blocked(), true);
});

test('proxy must be empty or scheme://host:port; proxyEnv gives both variables only when one is saved', () => {
  for (const ok of ['', 'http://127.0.0.1:7890', 'https://proxy.example.com:443', 'socks5://u:p@10.0.0.2:1080']) assert.equal(validateProxy(ok), ok);
  assert.equal(validateProxy('  http://h:1  '), 'http://h:1');
  for (const bad of ['http://bad', '127.0.0.1:7890', 'ftp://h:21', 'http://h:1 x', 3]) assert.throws(() => validateProxy(bad), /proxy:/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  const file = path.join(dir, 'settings-ui.json');
  assert.deepEqual(proxyEnv(file), {});
  fs.writeFileSync(file, JSON.stringify({ notify: true, proxy: 'http://h:1' }));
  assert.deepEqual(proxyEnv(file), { HTTPS_PROXY: 'http://h:1', HTTP_PROXY: 'http://h:1' });
  fs.writeFileSync(file, '{bad');
  assert.deepEqual(proxyEnv(file), {});
});

test('notifier (unit W2): on Windows nothing is sent, not even a test, and the page is told it is Mac-only', async () => {
  const sent: string[] = [];
  const n = makeNotifier({ enabled: async () => true, send: async (s) => (sent.push(s), 0), platform: 'win32' });
  await n({ kind: 'test' });
  await n({ kind: 'queue-empty' });
  assert.deepEqual(sent, []);
  assert.equal(n.supported, false);
  assert.equal(n.blocked(), false);
  assert.equal(makeNotifier({ enabled: async () => true, send: async () => 0, platform: 'darwin' }).supported, true);
});
