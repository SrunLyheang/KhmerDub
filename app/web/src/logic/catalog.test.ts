import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_MODELS as S_MODELS, ENGINE_LANGUAGES as SERVER_ENGINE_LANGUAGES, ENGINES as S_ENGINES, LANGUAGES as S_LANGUAGES, TRANSLATORS as S_TRANSLATORS, defaultOptions } from '../../../src/render/options.js';
import { KEY_NAMES as S_KEYS } from '../../../src/core/keys.js';
import { ENGINE_LANGUAGES, ENGINE_MODELS, ENGINES, KEY_LABELS, KEY_NAMES, KEY_SITES, LANGUAGES, TRANSLATORS, keyFor } from './catalog.js';

const sorted = (xs: readonly string[]) => [...xs].sort();

test('the page offers exactly what the server accepts', () => {
  assert.deepEqual(sorted(ENGINES.map((e) => e.value)), sorted(S_ENGINES));
  assert.deepEqual(sorted(TRANSLATORS.map((e) => e.value)), sorted(S_TRANSLATORS));
  assert.deepEqual(sorted(LANGUAGES.map((e) => e.value)), sorted(S_LANGUAGES.filter((l) => l !== 'zh-tw')));
  assert.deepEqual(ENGINE_LANGUAGES, SERVER_ENGINE_LANGUAGES);
  assert.deepEqual([...KEY_NAMES], [...S_KEYS]);
  assert.deepEqual(ENGINE_MODELS, S_MODELS);
});

test('every value has a label and every key has a site', () => {
  for (const x of [...ENGINES, ...TRANSLATORS, ...LANGUAGES]) assert.ok(x.label.length > 0, x.value);
  for (const k of KEY_NAMES) {
    assert.ok(KEY_LABELS[k], k);
    assert.match(KEY_SITES[k], /^https:\/\//);
  }
});

test('keyFor: the translator key, the speech engine key, DeepSeek for the AI line fix', () => {
  const o = structuredClone(defaultOptions);
  assert.deepEqual(keyFor(o), ['deepseek']);
  o.translation.engine = 'google';
  assert.deepEqual(keyFor(o), []);
  o.recognition.engine = 'gemini-asr';
  assert.deepEqual(keyFor(o), ['gemini']);
  o.recognition.llmCorrection = true;
  assert.deepEqual(keyFor(o), ['gemini', 'deepseek']);
  o.translation.engine = 'deepseek';
  assert.deepEqual(keyFor(o), ['deepseek', 'gemini']);
});
