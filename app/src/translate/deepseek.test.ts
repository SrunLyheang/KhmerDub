import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askJson } from './deepseek.js';

test('askJson sends thinking off (unit 140: the model thinks first by default, 5-12x slower)', async () => {
  const bodies: Record<string, unknown>[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const out = await askJson<{ ok: boolean }>({ key: 'sk-test-000000000000000000', fetch: f }, [{ role: 'user', content: 'hi' }], () => []);
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(bodies.map((b) => b.thinking), [{ type: 'disabled' }]);
});
