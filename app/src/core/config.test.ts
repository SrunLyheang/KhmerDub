import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { libraryDirFor, localLlmEnv, openCommand, ROOT, settings, trashDirFor } from './config.js';

// Every Windows difference keeps the Mac's behaviour pinned.
test('library, Trash and the folder opener: the Mac as it always was, Windows its own', () => {
  assert.equal(libraryDirFor('darwin', '/Users/me'), path.join('/Users/me', 'Downloads', 'Khmer Episodes'));
  assert.equal(libraryDirFor('win32', '/Users/me'), path.join('/Users/me', 'Videos', 'Khmer Episodes'));
  assert.equal(trashDirFor('darwin', '/Users/me'), path.join('/Users/me', '.Trash'));
  assert.equal(trashDirFor('win32', '/Users/me'), path.join(ROOT, 'Trash'));
  assert.equal(openCommand('darwin'), 'open');
  assert.equal(openCommand('win32'), 'explorer');
});

test('localLlmEnv: Ollama on this Mac by default, the two variables the runner reads', () => {
  assert.deepEqual(localLlmEnv(), { MT_LOCALLLM_API: settings.localLlm.url, MT_LOCALLLM_MODEL: settings.localLlm.model });
  assert.equal(settings.localLlm.url, 'http://localhost:11434/v1');
  assert.deepEqual(localLlmEnv({ url: 'http://h:1/v1', model: 'qwen3:14b' }), { MT_LOCALLLM_API: 'http://h:1/v1', MT_LOCALLLM_MODEL: 'qwen3:14b' });
});
