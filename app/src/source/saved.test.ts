import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addLinks, dropStarted, isStarted, removeLink } from './saved.js';

const none = () => false;

test('addLinks: one entry per video whatever the link form; bad, saved and started links are skipped', () => {
  const { list, skipped } = addLinks([], ['https://youtu.be/aaaaaaaaaaa', ' https://www.youtube.com/watch?v=aaaaaaaaaaa ', 'nope', '', 'https://youtu.be/bbbbbbbbbbb'], (id) => id === 'bbbbbbbbbbb');
  assert.deepEqual(list.map((s) => [s.videoId, s.url, s.site]), [['aaaaaaaaaaa', 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'YouTube']]);
  assert.deepEqual(skipped.map((s) => s.why.slice(0, 13)), ['already saved', 'not a URL: "n', 'already in Li']);
});

test('dropStarted and removeLink keep the order of the rest', () => {
  const { list } = addLinks([], ['https://youtu.be/aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb', 'https://youtu.be/ccccccccccc'], none);
  assert.deepEqual(dropStarted(list, (id) => id === 'bbbbbbbbbbb').map((s) => s.videoId), ['aaaaaaaaaaa', 'ccccccccccc']);
  assert.deepEqual(removeLink(list, 'aaaaaaaaaaa').map((s) => s.videoId), ['bbbbbbbbbbb', 'ccccccccccc']);
});

test('isStarted: a job counts, a preview-only load (unit 38) and no folder do not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-'));
  fs.mkdirSync(path.join(dir, 'aaaaaaaaaaa'));
  fs.writeFileSync(path.join(dir, 'aaaaaaaaaaa', 'progress.json'), '{"videoId":"aaaaaaaaaaa"}');
  fs.mkdirSync(path.join(dir, 'bbbbbbbbbbb'));
  fs.writeFileSync(path.join(dir, 'bbbbbbbbbbb', 'progress.json'), '{"loaded":true}');
  assert.equal(isStarted('aaaaaaaaaaa', dir), true);
  assert.equal(isStarted('bbbbbbbbbbb', dir), false);
  assert.equal(isStarted('ccccccccccc', dir), false);
  fs.rmSync(dir, { recursive: true });
});
