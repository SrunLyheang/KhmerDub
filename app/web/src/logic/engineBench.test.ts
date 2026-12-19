import assert from 'node:assert/strict';
import { test } from 'node:test';
import { benchLine } from './engineBench.js';

test('benchLine: states the measured numbers for Chinese and English, nothing for the rest', () => {
  assert.equal(benchLine('funasr', 'Fun-ASR-Nano-2512', 'zh-cn'), 'Test on Chinese speech: 7.9% of characters wrong, 12 s to hear 1 min of audio (40 short clips, this Mac).');
  assert.equal(benchLine('faster-whisper', 'large-v3-turbo', 'en'), 'Test on English speech: 4.6% of words wrong, 27 s to hear 1 min of audio (40 short clips, this Mac).');
  assert.equal(benchLine('funasr', 'Fun-ASR-Nano-2512', 'auto'), null);
  assert.equal(benchLine('funasr', 'Fun-ASR-Nano-2512', 'zh-tw'), null);
  assert.equal(benchLine('qwen-asr', '1.7B', 'zh-cn'), null);
  assert.equal(benchLine('funasr', 'paraformer-zh', 'zh-cn'), null);
});
