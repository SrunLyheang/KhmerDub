import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATALOG_URL, downloadedFile, fetchForMoods, fileNameFor, loadDownloaded, MAX_BYTES, usable } from './fetchMusic.js';
import { freeTracks, musicLabels } from './music.js';

const result = (over: Record<string, unknown> = {}) => ({
  title: 'Rainy Farewell', filename: 'Rainy Farewell.mp3', length: '00:02:00', feel: 'Somber, Calming',
  description: 'A slow piano piece.', isrc: 'USUAN1', ...over,
});
const fileOf = (title: string) => `https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(`${title}.mp3`)}`;

test('usable: the mood\'s feel or words, an mp3, 60-600 s, not seen before (by id or title); CC BY 4.0 Kevin MacLeod', () => {
  const got = usable([
    result(),
    result({ isrc: '2', feel: 'Bright, Bouncy' }),
    result({ isrc: '3', title: 'Love Theme', filename: 'Love Theme.mp3', feel: 'Relaxed', description: 'A sad farewell.' }),
    result({ isrc: '4', filename: 'x.wav' }),
    result({ isrc: '5', length: '00:00:30' }),
    result({ isrc: '6', length: '00:11:00' }),
    result({ isrc: 'seen' }),
    result({ isrc: '7', title: 'Heartbreaking' }),
    result({ isrc: '8', title: '' }),
    null,
  ], 'sad', new Set(['seen', 'heartbreaking']));
  assert.deepEqual(got.map((f) => f.id), ['USUAN1', '3']);
  assert.deepEqual(got[0], { id: 'USUAN1', title: 'Rainy Farewell', creator: 'Kevin MacLeod', license: 'by', licenseVersion: '4.0', sourceUrl: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1', fileUrl: fileOf('Rainy Farewell'), provider: 'incompetech', ext: 'mp3' });
  assert.deepEqual(usable([result({ feel: 'Relaxed', description: 'A love song.' })], 'romantic', new Set()).length, 1, 'romantic: words, he has no such feel');
  assert.deepEqual(usable({}, 'sad', new Set()), []);
  assert.deepEqual(usable('nonsense', 'sad', new Set()), []);
});

test('names: title - creator (licence), safe characters, at most 100', () => {
  assert.equal(fileNameFor({ title: 'Rainy Farewell', creator: 'Jane Doe', license: 'by', ext: 'mp3' }), 'Rainy Farewell - Jane Doe (CC BY).mp3');
  assert.equal(fileNameFor({ title: 'a/b:c*?', creator: '..x', license: 'cc0', ext: 'ogg' }), 'a b c - x (CC0).ogg');
  const long = fileNameFor({ title: 'x'.repeat(300), creator: 'y', license: 'cc0', ext: 'mp3' });
  assert.ok(long.length <= 100 && long.endsWith(' (CC0).mp3'));
});

function fakeNet(results: unknown[], files: Record<string, Buffer | 'fail'>, log: string[] = []) {
  return (async (input: string | URL) => {
    const u = String(input);
    log.push(u);
    if (u === CATALOG_URL) return new Response(JSON.stringify(results), { headers: { 'content-type': 'application/json' } });
    const body = files[u];
    if (!body || body === 'fail') return new Response('nope', { status: 404 });
    return new Response(new Uint8Array(body));
  }) as unknown as typeof fetch;
}
const mp3 = (sec: number) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp3-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=f=330:d=${sec}`, '-b:a', '32k', '-c:a', 'libmp3lame', path.join(dir, 'x.mp3')]);
  return fs.readFileSync(path.join(dir, 'x.mp3'));
};

test('fetch: downloads up to 2 per mood, checks each file, records it, and it counts as free', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-'));
  fs.writeFileSync(path.join(dir, 'Mine.mp3'), 'the owner\'s file');
  const good = mp3(65);
  const net = fakeNet(
    [
      result({ isrc: 'bad', title: 'Not Audio', filename: 'Not Audio.mp3' }),
      result({ isrc: 'short', title: 'Too Short', filename: 'Too Short.mp3' }),
      result({ isrc: 'a', title: 'First', filename: 'First.mp3' }),
      result({ isrc: 'b', title: 'Second', filename: 'Second.mp3' }),
      result({ isrc: 'c', title: 'Third', filename: 'Third.mp3' }),
    ],
    { [fileOf('Not Audio')]: Buffer.from('<html>not a song</html>'), [fileOf('Too Short')]: mp3(10), [fileOf('First')]: good, [fileOf('Second')]: good, [fileOf('Third')]: good },
  );
  const r = await fetchForMoods(['sad'], { dir, fetch: net });
  assert.deepEqual(r.added, ['First - Kevin MacLeod (CC BY).mp3', 'Second - Kevin MacLeod (CC BY).mp3'], 'two per mood: Third is left');
  assert.match(r.failed.join('\n'), /Not Audio: the file is not audio/);
  assert.match(r.failed.join('\n'), /Too Short: the track is 10 s long/);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.part')), [], 'no half files left');
  assert.equal(fs.readFileSync(path.join(dir, 'Mine.mp3'), 'utf8'), 'the owner\'s file', 'the owner\'s files are untouched');
  const rec = loadDownloaded(dir);
  assert.deepEqual(Object.keys(rec).sort(), ['First - Kevin MacLeod (CC BY).mp3', 'Second - Kevin MacLeod (CC BY).mp3']);
  assert.deepEqual({ ...rec['First - Kevin MacLeod (CC BY).mp3']!, at: 'x' }, { id: 'a', title: 'First', creator: 'Kevin MacLeod', license: 'by', licenseVersion: '4.0', sourceUrl: 'https://incompetech.com/music/royalty-free/index.html?isrc=a', fileUrl: fileOf('First'), provider: 'incompetech', at: 'x' });
  assert.deepEqual(freeTracks(dir).sort(), ['First - Kevin MacLeod (CC BY).mp3', 'Second - Kevin MacLeod (CC BY).mp3']);
  assert.ok(!musicLabels(dir).free.includes('Mine.mp3'));

  // Again: the two are known (by id), so the next one is taken, never the same file twice.
  const again = await fetchForMoods(['sad'], { dir, fetch: net, perMood: 1 });
  assert.deepEqual(again.added, ['Third - Kevin MacLeod (CC BY).mp3']);
});

test('fetch: a failed search, a missing file and an oversized file are reported, nothing is thrown', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-'));
  const down = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
  assert.match((await fetchForMoods(['calm'], { dir, fetch: down })).failed[0]!, /calm: the search failed \(incompetech answered 503\)/);
  const big = (async (u: string) => (String(u) === CATALOG_URL ? new Response(JSON.stringify([result({ feel: 'Calming' })])) : new Response('x', { headers: { 'content-length': String(MAX_BYTES + 1) } }))) as unknown as typeof fetch;
  assert.match((await fetchForMoods(['calm'], { dir, fetch: big })).failed.join(), /over 25 MB/);
  const gone = fakeNet([result({ feel: 'Calming' })], { [fileOf('Rainy Farewell')]: 'fail' });
  const r = await fetchForMoods(['calm'], { dir, fetch: gone });
  assert.match(r.failed.join(), /answered 404/);
  assert.match(r.failed.join(), /calm: no usable free track was found/);
  assert.equal(fs.existsSync(downloadedFile(dir)), false);
  fs.writeFileSync(downloadedFile(dir), JSON.stringify({ 'x.mp3': { license: 'by-nc', title: 't', sourceUrl: 's' } }));
  assert.deepEqual(loadDownloaded(dir), {}, 'a licence that is not CC0 / CC BY is never free');
});

test('fetch (unit 91): budgetMs caps the whole call; a slow file is cut off, what came in is kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-'));
  const good = mp3(65);
  const fast = fakeNet([], { [fileOf('Quick')]: good });
  // The second file never arrives on its own: only the time limit's abort ends it.
  const net = (async (input: string | URL, init?: RequestInit) => {
    const u = String(input);
    if (u === CATALOG_URL) return new Response(JSON.stringify([result({ isrc: 'q', title: 'Quick', filename: 'Quick.mp3', feel: 'Calming' }), result({ isrc: 's', title: 'Slow', filename: 'Slow.mp3', feel: 'Calming' })]));
    if (u === fileOf('Quick')) return fast(u);
    return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason)));
  }) as unknown as typeof fetch;
  const t0 = Date.now();
  const r = await fetchForMoods(['calm'], { dir, fetch: net, budgetMs: 300 });
  assert.ok(Date.now() - t0 < 2000, `returned in ${Date.now() - t0} ms`);
  assert.deepEqual(r.added, ['Quick - Kevin MacLeod (CC BY).mp3']);
  assert.match(r.failed.join(), /calm: Slow:/);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.part')), [], 'no half files left');
});
