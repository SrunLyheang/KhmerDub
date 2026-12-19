import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGoingLive, isSending } from './schedule.js';

const base = { id: 'a', platforms: [], title: '', partTitle: '', error: null, uploaded: null, shortFailed: false, videoId: 'v', ep: 'ep01' } as const;
const processing = [{ platform: 'tiktok', username: 'u', status: 'processing', url: null, error: null, draft: false }] as never;

test('a scheduled post Zernio is publishing at its time gets no card', () => {
  assert.equal(isSending({ ...base, state: 'scheduled', immediate: false, results: processing }), false);
});

test('a "Post now" post and the full video still show while processing', () => {
  assert.equal(isSending({ ...base, state: 'posted', immediate: true, results: processing }), true);
  assert.equal(isSending({ ...base, state: 'sending', results: processing }), true);
});

test('a scheduled post Zernio is publishing gets the going-live card; a "Post now" post does not', () => {
  assert.equal(isGoingLive({ ...base, immediate: false, results: processing }), true);
  assert.equal(isGoingLive({ ...base, immediate: true, results: processing }), false);
  assert.equal(isGoingLive({ ...base, results: processing }), false);
});
