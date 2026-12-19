import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { failure, formatSelector, fullTitle, parseInfo, nextProgress, loadLine, fastDownloader, loginCookies, type LoadProgress } from './ytdlp.js';

test('fullTitle runs a cut TikTok title on to the end of its sentence', () => {
  assert.equal(fullTitle('I was dying. Th...', 'I was dying. Then I heard she was engaged. More. #fyp'), 'I was dying. Then I heard she was engaged.');
  assert.equal(fullTitle('Short film #a', 'Short film #a'), 'Short film #a');
  assert.equal(fullTitle('Other...', 'Different text.'), 'Other...');
  assert.equal(fullTitle('No end...', 'No end in sight #fyp #drama'), 'No end in sight');
  assert.equal(fullTitle('Long...', `Long ${'x'.repeat(300)}.`), 'Long...');
});

test('parseInfo accepts valid info', () => {
  assert.deepEqual(parseInfo('{"id":"dQw4w9WgXcQ","title":"T","duration":212,"extra":1}'), { id: 'dQw4w9WgXcQ', title: 'T', duration: 212 });
  assert.deepEqual(parseInfo('{"id":"4801046953597440","title":"T","duration":null}'), { id: '4801046953597440', title: 'T' });
  assert.deepEqual(parseInfo('{"id":"7","title":"T","duration":9,"width":1080,"height":1920}'), { id: '7', title: 'T', duration: 9, width: 1080, height: 1920 });
});

test('formatSelector limits the short side: width for a vertical video, height otherwise', () => {
  assert.equal(formatSelector(1080, { width: 1080, height: 1920 }), 'bv*[width<=1080]+ba[format_id!=audio]/bv[width<=1080]+b[width<=1080]/b[width<=1080]');
  assert.match(formatSelector(1080, { width: 1920, height: 1080 }), /^bv\*\[height<=1080\]/);
  assert.match(formatSelector(1080, {}), /^bv\*\[height<=1080\]/);
  assert.equal(formatSelector(undefined, { width: 1080, height: 1920 }), 'bv*+ba[format_id!=audio]/bv+b/b');
});

test('parseInfo rejects bad info', () => {
  for (const bad of [
    'nope',
    'null',
    '{"title":"T","duration":10}',
    '{"id":"x","title":"T","duration":-1}',
    '{"id":"dQw4w9WgXcQ","title":"T","duration":0}',
    '{"id":"dQw4w9WgXcQ","title":"T","duration":"10"}',
    '{"id":"dQw4w9WgXcQ","title":5,"duration":10}',
    '{"id":"","title":"T","duration":10}',
  ]) {
    assert.throws(() => parseInfo(bad), /yt-dlp info/, bad);
  }
});

test('failure gives a hint for the common yt-dlp problems', () => {
  assert.match(failure('x', ['WARNING: No supported JavaScript runtime could be found']).message, /brew install deno/);
  assert.match(failure('x', ['ERROR: Sign in to confirm you are not a bot']).message, /MT_COOKIES_BROWSER/);
  assert.match(failure('x', ['ERROR: Requested format is not available']).message, /yt-dlp -F/);
  assert.match(failure('x', ['ERROR: unable to download video data: HTTP Error 403: Forbidden']).message, /brew upgrade yt-dlp/);
  assert.match(failure('x', ['ERROR: [TikTok] 1: No video formats found!']).message, /screen-record/);
  assert.doesNotMatch(failure('x', ['ERROR: [youtube] 1: No video formats found']).message, /screen-record/);
  assert.match(failure('x', ['ERROR: [TikTok] 1: This post may not be comfortable for some audiences. Log in for access.']).message, /log in to TikTok/);
  assert.doesNotMatch(failure('x', ['something else']).message, /Hint/);
});

test('nextProgress follows picture, sound and merge; NA values are left out', () => {
  let p: LoadProgress = { stage: 'info', title: 'T' };
  const feed = (l: string) => (p = nextProgress(p, l));
  feed('[youtube] abc: Downloading webpage');
  assert.deepEqual(p, { stage: 'info', title: 'T' });
  feed('[download] Destination: x.f137.mp4');
  assert.equal(p.stage, 'video');
  feed('MTPROG 1048576 NA 10485760 524288.5 18');
  assert.deepEqual(p, { stage: 'video', title: 'T', downloaded: 1048576, total: 10485760, speed: 524288.5, eta: 18 });
  feed('MTPROG 2097152 4194304 NA NA NA');
  assert.deepEqual(p, { stage: 'video', title: 'T', downloaded: 2097152, total: 4194304 });
  feed('[download] Destination: x.f140.m4a');
  assert.deepEqual(p, { stage: 'audio', title: 'T' });
  feed('MTPROG 100 200 NA 50 2');
  assert.equal(p.stage, 'audio');
  feed('[Merger] Merging formats into "x.mp4"');
  assert.deepEqual(p, { stage: 'merging', title: 'T' });
  assert.deepEqual(nextProgress({ stage: 'video', title: 'T', downloaded: 9, total: 9 }, '[FixupM3u8] Fixing MPEG-TS in MP4 container of "x"'), { stage: 'merging', title: 'T' });
  assert.equal(nextProgress({ stage: 'info' }, 'MTPROG 5 NA NA NA NA').stage, 'video');
  assert.equal(nextProgress({ stage: 'info' }, 'MTPROG -1 x NA NA NA').downloaded, undefined);
});

test('loadLine reads the CLI job\'s MTLOAD lines and ignores the rest', () => {
  assert.deepEqual(loadLine('MTLOAD {"stage":"video","downloaded":5,"total":10}'), { stage: 'video', downloaded: 5, total: 10 });
  assert.equal(loadLine('download: done x'), null);
  assert.equal(loadLine('MTLOAD {bad'), null);
  assert.equal(loadLine('MTLOAD {}'), null);
});

test('fastDownloader: aria2c for Bilibili only, and only when installed', () => {
  assert.equal(fastDownloader('https://www.bilibili.com/video/BV1ES496XE8c', true)[1], 'aria2c');
  assert.equal(fastDownloader('https://b23.tv/abc', true)[1], 'aria2c');
  assert.deepEqual(fastDownloader('https://www.bilibili.com/video/BV1ES496XE8c', false), []);
  assert.deepEqual(fastDownloader('https://www.youtube.com/watch?v=dQw4w9WgXcQ', true), []);
});

test('nextProgress reads aria2c progress lines like MTPROG ones', () => {
  const p = nextProgress({ stage: 'video', title: 'T' }, '[#16de39 34MiB/76MiB(45%) CN:16 DL:1.9MiB ETA:1m21s]');
  assert.deepEqual(p, { stage: 'video', title: 'T', downloaded: 34 * 1024 ** 2, total: 76 * 1024 ** 2, speed: Math.round(1.9 * 1024 ** 2), eta: 81 });
  assert.deepEqual(nextProgress({ stage: 'info' }, '[#16de39 0B/76MiB(0%) CN:1]'), { stage: 'video', downloaded: 0, total: 76 * 1024 ** 2 });
});

test('loginCookies: cookies.txt when it exists, else the browser, else none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cookies-'));
  const file = path.join(dir, 'cookies.txt');
  assert.deepEqual(loginCookies(file, 'opera'), ['--cookies-from-browser', 'opera']);
  assert.deepEqual(loginCookies(file, ''), []);
  fs.writeFileSync(file, '# Netscape HTTP Cookie File\n');
  assert.deepEqual(loginCookies(file, 'opera'), ['--cookies', file]);
  assert.deepEqual(loginCookies(file, ''), ['--cookies', file]);
  fs.rmSync(dir, { recursive: true });
});
