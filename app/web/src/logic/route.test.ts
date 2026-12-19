import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hrefOf, parseRoute, type Route } from './route.js';

const table: [string, Route][] = [
  ['#home', { name: 'home' }],
  ['#new', { name: 'new', step: 'source' }],
  ['#new/look', { name: 'new', step: 'look' }],
  ['#new/start', { name: 'new', step: 'start' }],
  ['#library', { name: 'library' }],
  ['#schedule', { name: 'schedule' }],
  ['#schedule/aaaaaaaaaaa', { name: 'schedule', videoId: 'aaaaaaaaaaa' }],
  ['#analytics', { name: 'analytics' }],
  ['#best-times', { name: 'bestTimes' }],
  ['#movie/aaaaaaaaaaa', { name: 'movie', id: 'aaaaaaaaaaa' }],
  ['#movie/aaaaaaaaaaa/settings', { name: 'movieSettings', id: 'aaaaaaaaaaa' }],
  ['#movie/aaaaaaaaaaa/clip/2', { name: 'clipEdit', id: 'aaaaaaaaaaa', n: 2 }],
  ['#movie/aaaaaaaaaaa/edit/ep03', { name: 'partEdit', id: 'aaaaaaaaaaa', ep: 'ep03' }],
  ['#movie/aaaaaaaaaaa/lines/ep01', { name: 'lines', id: 'aaaaaaaaaaa', ep: 'ep01' }],
  ['#movie/aaaaaaaaaaa/check/ep02', { name: 'check', id: 'aaaaaaaaaaa', ep: 'ep02' }],
  ['#movie/aaaaaaaaaaa/sync/ep01', { name: 'sync', id: 'aaaaaaaaaaa', ep: 'ep01' }],
  ['#movie/aaaaaaaaaaa/report', { name: 'report', id: 'aaaaaaaaaaa' }],
  ['#movie/aaaaaaaaaaa/post/ep01', { name: 'post', id: 'aaaaaaaaaaa', ep: 'ep01' }],
  ['#movie/local-0a0b0c0d-r2', { name: 'movie', id: 'local-0a0b0c0d-r2' }],
  ['#settings', { name: 'settings' }],
  ['#settings/keys', { name: 'settings', section: 'keys' }],
  ['#settings/disk', { name: 'settings', section: 'disk' }],
];

test('routes parse and print both ways', () => {
  for (const [hash, route] of table) {
    assert.deepEqual(parseRoute(hash), route, hash);
    assert.equal(hrefOf(route), hash, hash);
  }
});

test('no hash, #now and anything unknown are Home', () => {
  for (const h of ['', '#', '#now', '#home', '#nope', '#new/x', '#settings/x', '#library/x', '#schedule/short', '#schedule/aaaaaaaaaaa/x', '#movie', '#movie/../x', '#movie/short', '#movie/aaaaaaaaaaa/lines/ep1', '#movie/aaaaaaaaaaa/check/ep1', '#movie/aaaaaaaaaaa/check/ep01/x', '#movie/aaaaaaaaaaa/other', '#movie/aaaaaaaaaaa/clip/6', '#movie/aaaaaaaaaaa/clip/x', '#movie/aaaaaaaaaaa/edit/3', '#movie/aaaaaaaaaaa/edit/ep01/x']) {
    assert.deepEqual(parseRoute(h), { name: 'home' }, h);
  }
});
