import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyEnv, loadKeys, publicKeys, removeKey, saveKey, savedKey, testKey } from './keys.js';

const FAKE = 'sk-test-0000000000000000000000000000';
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')), 'keys.json');

test('saveKey: file is 0600, trimmed, dated; public view and errors never carry the key', () => {
  const file = tmpFile();
  saveKey('deepseek', `  ${FAKE}  `, file, new Date('2026-10-17T15:04:00.000Z'));
  // Windows has no Unix mode bits (Node always reports 0666 there); the file gets the user folder's access rules.
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(loadKeys(file).deepseek!.key, FAKE);
  const pub = JSON.stringify(publicKeys(file));
  assert.deepEqual(JSON.parse(pub).deepseek, { saved: true, savedAt: '2026-10-17T15:04:00.000Z' });
  assert.deepEqual(JSON.parse(pub).gemini, { saved: false });
  assert.ok(!pub.includes(FAKE.slice(-8)));
  for (const bad of ['short', `${FAKE} with space`, 'x'.repeat(201), 42]) {
    assert.throws(() => saveKey('deepseek', bad, file), (e: Error) => /does not look like an API key/.test(e.message) && !e.message.includes(String(bad)));
  }
  assert.throws(() => saveKey('openai', FAKE, file), /name: must be one of deepseek/);
});

test('keyEnv only has saved keys; removeKey deletes it; a broken file means no keys', () => {
  const file = tmpFile();
  assert.deepEqual(keyEnv(file, {}), {});
  saveKey('deepseek', FAKE, file);
  assert.deepEqual(keyEnv(file, {}), { MT_DEEPSEEK_KEY: FAKE });
  removeKey('deepseek', file);
  assert.deepEqual(keyEnv(file, {}), {});
  assert.throws(() => removeKey('deepseek', file), /no key saved/);
  fs.writeFileSync(file, '{ broken');
  assert.deepEqual(loadKeys(file), {});
});

test('DeepSeek environment fallback reaches the runner and only its status reaches the page', () => {
  const file = tmpFile();
  const env = { DEEPSEEK_API_KEY: FAKE };
  assert.equal(keyEnv(file, env).MT_DEEPSEEK_KEY, FAKE);
  assert.deepEqual(publicKeys(file, env).deepseek, { saved: false, fromEnv: true });
  saveKey('deepseek', FAKE + 'saved', file);
  assert.equal(keyEnv(file, env).MT_DEEPSEEK_KEY, FAKE + 'saved');
  assert.equal(publicKeys(file, env).deepseek.fromEnv, undefined);
});

test('testKey: 200 working, 401 refused, network error explained; the key goes only in the Authorization header', async () => {
  const file = tmpFile();
  saveKey('deepseek', FAKE, file);
  const seen: string[] = [];
  const fake = (status: number | Error) =>
    (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      if (status instanceof Error) throw status;
      return new Response('{}', { status });
    }) as unknown as typeof fetch;
  assert.equal(await testKey('deepseek', file, fake(200)), 'Working ✓');
  assert.match(await testKey('deepseek', file, fake(401)), /refused this key \(401\)/);
  const offline = await testKey('deepseek', file, fake(new Error(`fetch failed ${FAKE}`)));
  assert.match(offline, /No internet connection/);
  assert.ok(!offline.includes(FAKE));
  assert.equal(seen[0], `https://api.deepseek.com/v1/models Bearer ${FAKE}`);
});

test('each service has its env var and Test request; a service with no free test says so', async () => {
  const file = tmpFile();
  saveKey('gemini', FAKE, file);
  saveKey('zhipuai', FAKE, file);
  assert.deepEqual(Object.keys(keyEnv(file, {})).sort(), ['MT_GEMINI_KEY', 'MT_ZHIPUAI_KEY']);
  let seen = '';
  const ok = (async (url: string, init: RequestInit) => ((seen = `${url} ${JSON.stringify(init.headers)}`), new Response('{}'))) as unknown as typeof fetch;
  assert.equal(await testKey('gemini', file, ok), 'Working ✓');
  assert.match(seen, /generativelanguage\.googleapis\.com.*x-goog-api-key/);
  assert.match(await testKey('zhipuai', file, ok), /no free way to test/);
});

test('the Zernio key is kept for the server: never in the runner environment', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')), 'keys.json');
  saveKey('zernio', 'zk_' + 'z'.repeat(30), file);
  saveKey('deepseek', 'sk-' + 'd'.repeat(30), file);
  saveKey('zernio2', 'zk2_' + 'y'.repeat(30), file);
  assert.equal(savedKey('zernio2', file), 'zk2_' + 'y'.repeat(30));
  assert.deepEqual(Object.keys(keyEnv(file, {})), ['MT_DEEPSEEK_KEY']);
  assert.equal(savedKey('zernio', file), 'zk_' + 'z'.repeat(30));
});
