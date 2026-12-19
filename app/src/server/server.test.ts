import { test } from 'node:test';
import type { LoadProgress } from '../source/ytdlp.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp, type JobHandle, type ServerDeps } from './server.js';
import { run } from '../core/proc.js';
import { listMusic } from '../music/music.js';
import { defaultOptions, defaultsFor, type Options } from '../render/options.js';
import { REVIEW_EXIT, TEST_PART_EXIT, writeProgress, YIELD_EXIT, type Progress } from '../core/progress.js';
import type { Look } from '../render/subtitles.js';
import type { PartEdit } from '../render/partEdit.js';

const ID = 'dQw4w9WgXcQ';
const URL = `https://www.youtube.com/watch?v=${ID}`;

const opts = (over: (o: Options) => void = () => {}): Options => {
  const o = structuredClone(defaultOptions);
  over(o);
  return o;
};
const SHORT_AUTO = opts((o) => {
  o.episodes = { minMin: 3, maxMin: 5, minRestMin: 1.5 };
  o.voice.role = 'km-KH-PisethNeural';
  o.voice.mode = 'auto';
  o.speakers.diarize = true;
});

const sample = (status: 'running' | 'done' = 'done'): Progress => ({
  videoId: ID, url: URL, title: 'Film', durationSec: 120, createdAt: '2026-10-17T00:00:00.000Z',
  options: structuredClone(defaultOptions),
  episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 120, file: 'episodes/ep01.mp4', status, stage: status === 'running' ? 'recogn' : undefined }],
});

async function boot(over: { emptyWeb?: boolean; locked?: boolean; burn?: (i: string, srt: string, o: string, look: Look, edit?: PartEdit | null) => Promise<unknown>; probeDuration?: ServerDeps['probeDuration']; findText?: ServerDeps['findText']; download?: ServerDeps['download']; blurStrength?: ServerDeps['blurStrength']; sample?: ServerDeps['sample']; killEnds?: boolean; fetch?: typeof fetch; musicDir?: string; speedUp?: ServerDeps['speedUp'] } = {}) {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-'));
  const started: string[][] = [];
  const libraryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-lib-'));
  const trashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-trash-'));
  const opened: string[] = [];
  let finish: (r: { code: number; tail: string[] }) => void = () => {};
  let lastJob: JobHandle | undefined;
  const notes: string[] = [];
  const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-web-'));
  if (!over.emptyWeb) {
    fs.mkdirSync(path.join(webDir, 'assets'));
    fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>t</title>');
    fs.writeFileSync(path.join(webDir, 'assets', 'main.js'), 'export {}');
    fs.writeFileSync(path.join(webDir, 'assets', 'main.css'), 'body{}');
    fs.writeFileSync(path.join(webDir, 'assets', '.hidden'), 'x');
    fs.writeFileSync(path.join(webDir, 'secret.txt'), 'x');
  }
  const app = createApp({
    webDir,
    jobsDir,
    presetsFile: path.join(jobsDir, 'presets.json'),
    settingsFile: path.join(jobsDir, 'settings.json'),
    uiSettingsFile: path.join(jobsDir, 'settings-ui.json'),
    modelsDir: path.join(jobsDir, 'models'),
    notifySend: async (script) => (notes.push(script), 0),
    notifyPlatform: 'darwin', // The notes below are the Mac's; Windows sends none (notify.test.ts)
    keysFile: path.join(jobsDir, 'keys.json'),
    glossaryFile: path.join(jobsDir, 'glossary.txt'),
    voiceDir: path.join(jobsDir, 'voice'), // Never the user's app/voice/
    logoFile: path.join(jobsDir, 'logo.png'), // Never the user's app/logo.png
    guessWords: async () => ({ text: 'សួស្តី ខ្ញុំ' }),
    burn: over.burn,
    probeDuration: over.probeDuration,
    findText: over.findText,
    blurStrength: over.blurStrength,
    sample: over.sample,
    download: over.download,
    musicDir: over.musicDir,
    speedUp: over.speedUp,
    fetch: over.fetch ?? ((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch),
    lockHolder: () => (over.locked ? 4242 : null),
    libraryDir,
    trashDir,
    openFolder: (d) => opened.push(d),
    spawnJob: (args): JobHandle => {
      started.push(args);
      return (lastJob = { done: new Promise((r) => (finish = r)), kill: () => void (over.killEnds && finish({ code: 130, tail: [] })) });
    },
  });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  app.server.unref(); // A test that fails before its server.close must not keep the file's process (and npm test) running
  const port = (app.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { app, jobsDir, libraryDir, trashDir, opened, started, notes, base, port, post, lastJob: () => lastJob!, finish: (r: { code: number; tail: string[] }) => finish(r) };
}

test('a request with a foreign Host header is refused', async () => {
  const s = await boot();
  const status = await new Promise<number>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: s.port, path: '/api/job', headers: { Host: 'evil.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on('error', reject);
  });
  assert.equal(status, 403);
  s.app.server.close();
});

test('logo: PUT saves a PNG, GET serves it, DELETE removes it; a non-PNG is refused', async () => {
  const s = await boot();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const put = (body: Buffer, type = 'image/png') => fetch(s.base + '/api/logo', { method: 'PUT', headers: { 'Content-Type': type }, body: new Blob([new Uint8Array(body)]) });
  assert.equal((await fetch(s.base + '/files/logo.png')).status, 404);
  assert.equal((await put(Buffer.from('GIF89a'))).status, 415);
  assert.equal((await put(png, 'image/jpeg')).status, 415);
  assert.equal((await put(Buffer.alloc(5_000_001))).status, 413);
  assert.equal((await put(png)).status, 200);
  assert.deepEqual(Buffer.from(await (await fetch(s.base + '/files/logo.png')).arrayBuffer()), png);
  assert.equal((await fetch(s.base + '/api/logo', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal(fs.existsSync(path.join(s.jobsDir, 'logo.png')), false);
  s.app.server.close();
});

test('a GET from another website is refused before any work; the own page, the address bar and curl still work', async () => {
  const s = await boot();
  const get = (p: string, site?: string) => fetch(s.base + p, { headers: site ? { 'Sec-Fetch-Site': site } : {} });
  for (const site of ['cross-site', 'same-site']) {
    const r = await get('/api/settings', site);
    assert.equal(r.status, 403, site);
    assert.equal(((await r.json()) as { error: string }).error, 'request from another site');
  }
  for (const site of ['same-origin', 'none', undefined]) assert.equal((await get('/api/settings', site)).status, 200, String(site));
  // A POST from another site is refused by the same check, even with a JSON body
  assert.equal((await s.post('/api/start', { url: URL, options: opts() }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.deepEqual(s.started, []);
  s.app.server.close();
});

test('start: bad link 400, wrong content type 415, foreign Origin 403, nothing started', async () => {
  const s = await boot();
  assert.equal((await s.post('/api/start', { url: 'https://example.com/x', options: opts() })).status, 400);
  const r = await fetch(s.base + '/api/start', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  assert.equal((await s.post('/api/start', { url: URL, options: opts() }, { Origin: 'http://evil.example' })).status, 403);
  assert.deepEqual(s.started, []);
  s.app.server.close();
});

test('start while a lock is held elsewhere queues the link and starts nothing', async () => {
  const s = await boot({ locked: true });
  const r = await (await s.post('/api/start', { url: URL, options: opts() })).json();
  assert.deepEqual([r.ok, r.started, r.added], [true, false, true]);
  assert.deepEqual(s.started, []);
  const job = await (await fetch(s.base + '/api/job')).json();
  assert.deepEqual(job.queue.items.map((i: { status: string }) => i.status), ['waiting']);
  assert.deepEqual((await (await fetch(s.base + '/api/settings')).json()).options, opts());
  s.app.server.close();
});

test('start runs the CLI with the chosen options; a second start of the same link adds nothing', async () => {
  const s = await boot();
  const r = await s.post('/api/start', { url: URL, options: SHORT_AUTO });
  assert.equal(r.status, 200);
  assert.equal(s.started.length, 1);
  const [cmd, url, flag, file] = s.started[0]!;
  assert.deepEqual([cmd, url, flag], ['run', URL, '--options']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file!, 'utf8')), SHORT_AUTO);

  const again = await (await s.post('/api/start', { url: URL, options: SHORT_AUTO })).json();
  assert.equal(again.added, false);
  assert.equal(s.started.length, 1);
  const job = await (await fetch(s.base + '/api/job')).json();
  assert.equal(job.running, true);
  assert.equal(typeof job.startedAt, 'number');
  assert.equal(job.load, undefined);
  s.lastJob().load = { stage: 'video', downloaded: 5, total: 10 };
  assert.deepEqual((await (await fetch(s.base + '/api/job')).json()).load, { videoId: job.videoId, stage: 'video', downloaded: 5, total: 10 });

  s.finish({ code: 1, tail: ['a', 'boom'] });
  await new Promise((r) => setTimeout(r, 20));
  const after = await (await fetch(s.base + '/api/job')).json();
  assert.equal(after.running, false);
  assert.equal(after.startedAt, undefined);
  assert.match(after.message, /boom/);
  assert.equal(after.queue.items[0].status, 'failed');
  s.app.server.close();
});

test('starting an existing job passes no options (it keeps its own)', async () => {
  const s = await boot();
  await writeProgress(sample(), s.jobsDir);
  const r = await (await s.post('/api/start', { url: URL, options: SHORT_AUTO })).json();
  assert.deepEqual([r.ok, r.videoId, r.existing, r.started], [true, ID, true, true]);
  assert.deepEqual(s.started[0], ['run', URL]);
  s.app.server.close();
});

const ID2 = 'aaaaaaaaaaa';
const ID3 = 'bbbbbbbbbbb';
const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const tick = () => new Promise((r) => setTimeout(r, 20));
// Waits for a condition instead of a fixed time: the exit handler's file reads can take longer while the whole suite
// runs.
const until = async (ok: () => boolean, ms = 2000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await tick();
};

test('queue: items run in order one at a time; a failure does not stop it; each keeps its own options', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID), options: opts() });
  await s.post('/api/start', { url: yt(ID2), options: SHORT_AUTO });
  await s.post('/api/start', { url: yt(ID3), options: opts() });
  assert.equal(s.started.length, 1);
  const queue = () => JSON.parse(fs.readFileSync(path.join(s.jobsDir, 'queue.json'), 'utf8'));
  s.finish({ code: 1, tail: ['forced failure'] });
  await until(() => s.started.length === 2);
  assert.equal(s.started.length, 2);
  assert.equal(s.started[1]![1], yt(ID2));
  assert.deepEqual(JSON.parse(fs.readFileSync(s.started[1]![3]!, 'utf8')), SHORT_AUTO);
  s.finish({ code: 0, tail: [] });
  await until(() => s.started.length === 3);
  assert.equal(s.started[2]![1], yt(ID3));
  s.finish({ code: 0, tail: [] });
  await until(() => queue().items[2]?.status === 'done');
  const q = queue();
  assert.deepEqual(q.items.map((i: { status: string }) => i.status), ['failed', 'done', 'done']);
  assert.equal(s.started.length, 3);
  s.app.server.close();
});

test('queue: Stop pauses the queue, the interrupted item runs first on Start queue; a restart keeps it paused', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID), options: opts() });
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  let killed = '';
  await s.post('/api/queue/pause', {});
  s.finish({ code: 130, tail: [] });
  await tick();
  assert.equal(s.started.length, 1);
  let job = await (await fetch(s.base + '/api/job')).json();
  assert.equal(job.queue.paused, true);
  assert.deepEqual(job.queue.items.map((i: { status: string }) => i.status), ['interrupted', 'waiting']);
  s.app.server.close();

  const started: string[][] = [];
  const app2 = createApp({ jobsDir: s.jobsDir, notifySend: async () => 0, uiSettingsFile: path.join(s.jobsDir, 'ui.json'), settingsFile: path.join(s.jobsDir, 'settings.json'), lockHolder: () => null, spawnJob: (args) => (started.push(args), { done: new Promise(() => {}), kill: () => (killed = 'x') }) });
  await new Promise<void>((r) => app2.server.listen(0, '127.0.0.1', r));
  const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`;
  job = await (await fetch(base2 + '/api/job')).json();
  assert.equal(job.queue.paused, true);
  assert.deepEqual(started, []);
  await fetch(base2 + '/api/queue/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(started[0]![1], yt(ID));
  assert.equal(killed, '');
  app2.server.close();
});

test('queue (unit W3): after a power cut, serve --resume-queue goes on by itself with the interrupted item first', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID), options: opts() });
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  assert.equal(s.started.length, 1);
  s.app.server.close(); // The plug is pulled: the job never reports, queue.json still says "running"
  await tick();
  const started: string[][] = [];
  const app2 = createApp({ jobsDir: s.jobsDir, resumeQueue: true, notifySend: async () => 0, uiSettingsFile: path.join(s.jobsDir, 'ui.json'), settingsFile: path.join(s.jobsDir, 'settings.json'), lockHolder: () => null, spawnJob: (args) => (started.push(args), { done: new Promise(() => {}), kill: () => {} }) });
  await new Promise<void>((r) => app2.server.listen(0, '127.0.0.1', r));
  const base2 = `http://127.0.0.1:${(app2.server.address() as AddressInfo).port}`;
  for (let i = 0; i < 40 && started.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(started[0]![1], yt(ID));
  const job = await (await fetch(base2 + '/api/job')).json();
  assert.equal(job.queue.paused, false);
  assert.deepEqual(job.queue.items.map((i: { status: string }) => i.status), ['running', 'waiting']);
  app2.server.close();
});

test('Resume on a stopped movie starts the paused queue again, with that movie first', async () => {
  const s = await boot();
  await writeProgress(sample('running'), s.jobsDir);
  await s.post('/api/start', { url: yt(ID), options: opts() });
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  await s.post('/api/queue/pause', {});
  s.finish({ code: 130, tail: [] });
  await tick();
  assert.equal(s.started.length, 1);
  assert.equal((await s.post('/api/resume', { videoId: ID })).status, 200);
  assert.equal(s.started.length, 2);
  assert.equal(s.started[1]![1], yt(ID));
  const job = await (await fetch(s.base + '/api/job')).json();
  assert.equal(job.queue.paused, false);
  s.app.server.close();
});

test('queue: move and remove only waiting items; clear finished', async () => {
  const s = await boot();
  for (const id of [ID, ID2, ID3]) await s.post('/api/start', { url: yt(id), options: opts() });
  let q = (await (await fetch(s.base + '/api/job')).json()).queue;
  const [running, second, third] = q.items as { id: string }[];
  assert.equal((await s.post('/api/queue/remove', { id: running!.id })).status, 400);
  assert.equal((await s.post('/api/queue/move', { id: third!.id, to: 1 })).status, 200);
  q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual(q.items.map((i: { videoId: string }) => i.videoId), [ID, ID3, ID2]);
  assert.equal((await s.post('/api/queue/remove', { id: second!.id })).status, 200);
  s.finish({ code: 0, tail: [] });
  await tick();
  await s.post('/api/queue/clear-finished', {});
  q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual(q.items.map((i: { videoId: string; status: string }) => [i.videoId, i.status]), [[ID3, 'running']]);
  s.app.server.close();
});

test('resume: unknown job 404, bad id 400, existing job runs run-job', async () => {
  const s = await boot();
  assert.equal((await s.post('/api/resume', { videoId: ID })).status, 404);
  assert.equal((await s.post('/api/resume', { videoId: '../x' })).status, 400);
  await writeProgress(sample(), s.jobsDir);
  assert.equal((await s.post('/api/resume', { videoId: ID })).status, 200);
  assert.deepEqual(s.started[0], ['run-job', ID]);
  s.app.server.close();
});

test('cancel and restore a part: only when idle, not for a done part, with clear errors', async () => {
  const s = await boot();
  const p = sample('done');
  p.episodes.push({ id: 'ep02', title: 'Part 2', start: 120, end: 240, file: 'episodes/ep02.mp4', status: 'failed', error: 'dubbing: boom' });
  await writeProgress(p, s.jobsDir);
  const cancel = (epId: string, cancelled: boolean, videoId = ID) => s.post('/api/cancel', { videoId, epId, cancelled });
  const status = async () => (await (await fetch(s.base + '/api/job')).json()).progress.episodes.map((e: { status: string }) => e.status);

  assert.equal((await cancel('ep01', true)).status, 400);
  assert.equal((await cancel('ep09', true)).status, 404);
  assert.equal((await cancel('ep02', false)).status, 400);
  assert.equal((await cancel('../x', true)).status, 400);
  assert.equal((await s.post('/api/cancel', { videoId: ID, epId: 'ep02' })).status, 400);

  assert.equal((await cancel('ep02', true)).status, 200);
  assert.deepEqual(await status(), ['done', 'cancelled']);
  assert.equal((await cancel('ep02', false)).status, 200);
  assert.deepEqual(await status(), ['done', 'pending']);

  const rest = (cancelled: boolean) => s.post('/api/cancel', { videoId: ID, all: true, cancelled });
  assert.equal((await rest(true)).status, 200);
  assert.deepEqual(await status(), ['done', 'cancelled']);
  assert.equal((await rest(false)).status, 200);
  assert.deepEqual(await status(), ['done', 'pending']);

  // Make: the listed parts get made, every other unfinished one is skipped, a done part is never touched.
  p.episodes.push({ id: 'ep03', title: 'Part 3', start: 240, end: 360, file: 'episodes/ep03.mp4', status: 'cancelled' });
  await writeProgress({ ...p, episodes: [p.episodes[0]!, { ...p.episodes[1]!, status: 'pending', error: undefined }, p.episodes[2]!] }, s.jobsDir);
  const make = (list: unknown) => s.post('/api/cancel', { videoId: ID, make: list });
  assert.equal((await make(['../x'])).status, 400);
  assert.equal((await make('ep01')).status, 400);
  assert.equal((await make(['ep01', 'ep03'])).status, 200);
  assert.deepEqual(await status(), ['done', 'cancelled', 'pending']);
  assert.equal((await make([])).status, 200);
  assert.deepEqual(await status(), ['done', 'cancelled', 'cancelled']);
  s.app.server.close();
});

test('part redo: a done part goes back to pending, its work folder is kept aside, the movie runs; refused when it cannot', async () => {
  const s = await boot();
  const p = sample('done');
  p.episodes.push({ id: 'ep02', title: 'Part 2', start: 120, end: 240, file: 'episodes/ep02.mp4', status: 'pending' });
  await writeProgress(p, s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  fs.mkdirSync(path.join(job, 'work', 'ep01'), { recursive: true });
  fs.mkdirSync(path.join(job, 'out', 'ep01'), { recursive: true });
  const redo = (ep: string, videoId = ID) => s.post('/api/part/redo', { videoId, ep });

  assert.equal((await redo('ep09')).status, 404);
  assert.equal((await redo('../x')).status, 400);
  assert.equal((await redo('ep02')).status, 409);
  const r = await redo('ep01');
  assert.equal(r.status, 200);
  const j = await (await fetch(s.base + '/api/job')).json();
  assert.equal(j.progress.episodes[0].status, 'pending');
  assert.equal(fs.existsSync(path.join(job, 'out', 'ep01')), false);
  assert.ok(fs.readdirSync(path.join(job, 'work')).some((d) => d.startsWith('ep01.before-')));
  assert.deepEqual(s.started[0], ['run-job', ID]);
  s.app.server.close();

  const t = await boot();
  await writeProgress({ ...sample('done'), testPart: 'waiting' }, t.jobsDir);
  assert.equal((await t.post('/api/part/redo', { videoId: ID, ep: 'ep01' })).status, 409);
  t.app.server.close();

  const u = await boot({ locked: true });
  await writeProgress(sample('done'), u.jobsDir);
  assert.equal((await u.post('/api/part/redo', { videoId: ID, ep: 'ep01' })).status, 409);
  u.app.server.close();
});

test('cancel is refused while a job is running', async () => {
  const s = await boot({ locked: true });
  await writeProgress(sample('running'), s.jobsDir);
  const r = await s.post('/api/cancel', { videoId: ID, epId: 'ep01', cancelled: true });
  assert.equal(r.status, 409);
  s.app.server.close();
});

test('/api/job shows the newest job, and a leftover "running" as pending when nothing runs', async () => {
  const s = await boot();
  assert.equal((await (await fetch(s.base + '/api/job')).json()).progress, null);
  await writeProgress(sample('running'), s.jobsDir);
  const j = await (await fetch(s.base + '/api/job')).json();
  assert.equal(j.videoId, ID);
  assert.equal(j.running, false);
  assert.equal(j.progress.episodes[0].status, 'pending');
  s.app.server.close();
});

test('files: only the four whitelisted names, with Range support; traversal and bad ids give 404', async () => {
  const s = await boot();
  const dir = path.join(s.jobsDir, ID, 'out', 'ep01');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ep01.mp4'), '0123456789');
  fs.writeFileSync(path.join(dir, 'km.srt'), 'srt');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'no');
  const get = (p: string, headers: Record<string, string> = {}) => fetch(s.base + p, { headers });

  const full = await get(`/files/${ID}/ep01/ep01.mp4`);
  assert.equal(full.status, 200);
  assert.equal(await full.text(), '0123456789');
  const part = await get(`/files/${ID}/ep01/ep01.mp4`, { Range: 'bytes=2-4' });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '234');
  assert.equal((await get(`/files/${ID}/ep01/km.srt`)).status, 200);
  assert.equal((await get(`/files/${ID}/ep01/secret.txt`)).status, 404);
  assert.equal((await get(`/files/${ID}/ep01/zh-cn.srt`)).status, 404);
  assert.equal((await get(`/files/${ID}/ep01/..%2F..%2Fprogress.json`)).status, 404);
  assert.equal((await get(`/files/..%2F../ep01/ep01.mp4`)).status, 404);
  assert.equal((await get(`/files/${ID}/ep02/ep02.mp4`)).status, 404);
  s.app.server.close();
});

test('the built page is served from dist/web; other paths are not', async () => {
  const s = await boot();
  for (const [p, type] of [['/', 'text/html'], ['/assets/main.js', 'text/javascript'], ['/assets/main.css', 'text/css']] as const) {
    const r = await fetch(s.base + p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', new RegExp(type));
  }
  for (const p of ['/assets/..%2Findex.html', '/assets/.hidden', '/assets/x/y.js', '/assets/missing.js', '/app.js', '/style.css', '/secret.txt']) {
    assert.equal((await fetch(s.base + p)).status, 404, p);
  }
  s.app.server.close();
});

test('with no built page, / says so (503)', async () => {
  const s = await boot({ emptyWeb: true });
  const r = await fetch(s.base + '/');
  assert.equal(r.status, 503);
  assert.match(await r.text(), /npm run serve/);
  s.app.server.close();
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).error === undefined;

test('sub-preview plain=1 skips the style checks and falls back to frame 0 (X-Preview-At)', { skip: !hasFfmpeg }, async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const q = (x: string) => fetch(`${s.base}/api/sub-preview?${x}`);
  assert.equal((await q(`videoId=${LOCAL}&plain=1&at=50`)).status, 500); // Source.mp4 is not a real video: fails too
  const src = path.join(s.jobsDir, LOCAL, 'source.mp4');
  const r0 = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=64x64', '-pix_fmt', 'yuv420p', src]);
  assert.equal(r0.status, 0);
  await writeProgress({ ...sample('done'), videoId: LOCAL, durationSec: 100 }, s.jobsDir);
  const r = await q(`videoId=${LOCAL}&plain=1&at=50`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal(r.headers.get('x-preview-at'), '0.0');
  await r.arrayBuffer();
  s.app.server.close();
});

test('previews of the same frame asked at once all succeed (they share temp files)', { skip: !hasFfmpeg }, async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const src = path.join(s.jobsDir, LOCAL, 'source.mp4');
  assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=480x854', '-pix_fmt', 'yuv420p', src]).status, 0);
  await writeProgress({ ...sample('done'), videoId: LOCAL, durationSec: 2 }, s.jobsDir);
  const one = () => fetch(`${s.base}/api/sub-preview?videoId=${LOCAL}&style=outline&position=bottom&at=1`).then(async (r) => (await r.arrayBuffer(), r.status));
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, one)), Array(8).fill(200));
  s.app.server.close();
});

test('the preview shows English sample lines with lang=en and Khmer ones without it', { skip: !hasFfmpeg }, async () => {
  const s = await boot();
  try {
    await finishedJob(s.jobsDir);
    const src = path.join(s.jobsDir, LOCAL, 'source.mp4');
    assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=480x854', '-pix_fmt', 'yuv420p', src]).status, 0);
    await writeProgress({ ...sample('done'), videoId: LOCAL, durationSec: 2 }, s.jobsDir);
    const ass = path.join(s.jobsDir, LOCAL, 'preview-outline-bottom.ass');
    const ask = async (extra: string) => {
      const r = await fetch(`${s.base}/api/sub-preview?videoId=${LOCAL}&style=outline&position=bottom&at=1${extra}`);
      await r.arrayBuffer();
      return [r.status, fs.readFileSync(ass, 'utf8')] as const;
    };
    const [enStatus, enAss] = await ask('&lang=en');
    assert.equal(enStatus, 200);
    assert.match(enAss, /Hello!/);
    assert.doesNotMatch(enAss, /សួស្តី/);
    const [kmStatus, kmAss] = await ask('');
    assert.equal(kmStatus, 200);
    assert.match(kmAss, /សួស្តី/);
  } finally {
    s.app.server.close();
  }
});

test('glossary read (missing file is empty) and replace (checked, normalised)', async () => {
  const s = await boot();
  assert.deepEqual(await (await fetch(`${s.base}/api/glossary`)).json(), { ok: true, text: '' });
  const put = (body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
    fetch(`${s.base}/api/glossary`, { method: 'PUT', headers, body: JSON.stringify(body) });
  const ok = await put({ text: ' 王总 = លោក\n\n  a=b  \n' });
  assert.deepEqual(await ok.json(), { ok: true, text: '王总=លោក\na=b\n' });
  assert.equal(fs.readFileSync(path.join(s.jobsDir, 'glossary.txt'), 'utf8'), '王总=លោក\na=b\n');
  assert.deepEqual(await (await fetch(`${s.base}/api/glossary`)).json(), { ok: true, text: '王总=លោក\na=b\n' });
  const bad = await put({ text: 'a=b=c' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /^line 1:/);
  assert.equal((await put({ text: 'a=b' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await put({ text: 5 })).status, 400);
  s.app.server.close();
});

test('GET /api/settings gives last-used options, defaults and presets', async () => {
  const s = await boot();
  const j = await (await fetch(s.base + '/api/settings')).json();
  assert.equal(j.ok, true);
  assert.deepEqual(Object.keys(j.options), Object.keys(defaultOptions));
  assert.deepEqual(j.defaults, defaultsFor(listMusic()));
  assert.deepEqual(j.presets.standard, { minMin: 10, maxMin: 20, minRestMin: 5 });
  s.app.server.close();
});

test('start with Custom 6-9 passes exactly those options', async () => {
  const s = await boot();
  const custom = opts((o) => (o.episodes = { minMin: 6, maxMin: 9, minRestMin: 3 }));
  assert.equal((await s.post('/api/start', { url: URL, options: custom })).status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.started[0]![3]!, 'utf8')), custom);
  s.app.server.close();
});

test('start with invalid options gives 400 naming the field, nothing started', async () => {
  const s = await boot();
  const bad: [unknown, RegExp][] = [
    [{ ...opts(), extra: 1 }, /options\.extra: unknown option/],
    [opts((o) => (o.voice.pitch = '5Hz')), /options\.voice\.pitch/],
    [opts((o) => (o.episodes = { minMin: 10, maxMin: 8, minRestMin: 5 })), /options\.episodes/],
    [opts((o) => (o.voice.mode = 'auto')), /options\.speakers\.diarize/],
    [undefined, /options: must be an object/],
  ];
  for (const [options, msg] of bad) {
    const r = await s.post('/api/start', { url: URL, options });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, msg);
  }
  await writeProgress(sample(), s.jobsDir);
  assert.equal((await s.post('/api/start', { url: URL, options: bad[1]![0] })).status, 400);
  assert.deepEqual(s.started, []);
  s.app.server.close();
});

test('start with a music track that is not in app/music gives 400 naming the field, nothing started', async () => {
  const s = await boot();
  const r = await s.post('/api/start', { url: URL, options: opts((o) => (o.audio.music = { file: 'no-such-track-zz.mp3', volume: 0.3 })) });
  assert.equal(r.status, 400);
  const message = (await r.json()).error as string;
  assert.match(message, /options\.audio\.music\.file/);
  assert.equal(message, 'options.audio.music.file: The music track "no-such-track-zz.mp3" is not in app/music/: add it there or pick another track (Look & sound → Sound).');
  assert.deepEqual(s.started, []);
  s.app.server.close();
});

import { probeSize } from '../media/ffprobe.js';
import { execFileSync, spawnSync } from 'node:child_process';
const CLIP = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-clip-')), 'clip.mp4');
spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', '-y', CLIP]);
const put = (base: string, q: string, body: Buffer, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/upload?${q}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'X-Options': JSON.stringify(opts()), ...headers }, body: Uint8Array.from(body) });

test('upload: bad X-Options 400 naming the field, wrong type 415, text file 400, nothing started or left', async () => {
  const s = await boot();
  const video = fs.readFileSync(CLIP);
  const bad = opts();
  (bad.episodes as { minMin: number }).minMin = 50;
  let r = await put(s.base, 'name=a.mp4&mode=cut', video, { 'X-Options': JSON.stringify(bad) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /^options\.episodes/);
  r = await put(s.base, 'name=a.mp4&mode=cut', video, { 'Content-Type': 'text/plain' });
  assert.equal(r.status, 415);
  r = await put(s.base, 'name=a.mp4&mode=both', video);
  assert.equal(r.status, 400);
  r = await put(s.base, 'name=notes.txt&mode=cut', Buffer.from('not a video'));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'not a video file');
  assert.deepEqual(s.started, []);
  assert.deepEqual(fs.readdirSync(s.jobsDir).filter((n) => n !== '.uploads'), []);
  s.app.server.close();
});

test('upload: a new file starts run-job; the same file again starts nothing and shows the existing job', async () => {
  const s = await boot();
  const video = fs.readFileSync(CLIP);
  const a = await (await put(s.base, 'name=film.mp4&mode=single', video)).json();
  assert.equal(a.ok, true);
  assert.equal(a.started, true);
  assert.deepEqual(s.started, [['run-job', a.videoId]]);
  s.finish({ code: 0, tail: [] });
  await new Promise((r) => setTimeout(r, 10));
  const b = await (await put(s.base, 'name=film.mp4&mode=cut', video)).json();
  assert.deepEqual([b.videoId, b.existing, b.started], [a.videoId, true, false]);
  assert.equal(s.started.length, 1);
  assert.equal((await (await fetch(s.base + '/api/job')).json()).videoId, a.videoId);
  s.app.server.close();
});

test('upload while a job runs is saved, not started', async () => {
  const s = await boot({ locked: true });
  const r = await (await put(s.base, 'name=film.mp4&mode=cut', fs.readFileSync(CLIP))).json();
  assert.deepEqual([r.ok, r.existing, r.started], [true, false, false]);
  assert.deepEqual(s.started, []);
  assert.ok(fs.existsSync(path.join(s.jobsDir, r.videoId, 'source.mp4')));
  s.app.server.close();
});

const LOCAL = 'local-0a0b0c0d';
async function finishedJob(jobsDir: string, videoId = LOCAL, title = 'Film') {
  const p = { ...sample('done'), videoId, url: `upload://${title}.mp4`, title };
  await writeProgress(p, jobsDir);
  const out = path.join(jobsDir, videoId, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(out, 'km.srt'), '1\n');
  fs.writeFileSync(path.join(jobsDir, videoId, 'source.mp4'), 'source');
  return p;
}

test('history lists jobs; reveal opens the library folder taken from progress.json', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const h = (await (await fetch(`${s.base}/api/history`)).json()) as { ok: boolean; jobs: { videoId: string; episodes: { status: string }[] }[] };
  assert.equal(h.ok, true);
  assert.deepEqual(h.jobs.map((j) => j.videoId), [LOCAL]);

  let r = await s.post('/api/reveal', { videoId: LOCAL });
  assert.equal(r.status, 404);
  const { linkEpisode } = await import('../library/library.js');
  await linkEpisode(LOCAL, 'ep01', s.jobsDir, s.libraryDir);
  r = await s.post('/api/reveal', { videoId: LOCAL });
  assert.equal(r.status, 200);
  assert.deepEqual(s.opened, [path.join(s.libraryDir, 'Film')]);
  assert.equal((await s.post('/api/reveal', { videoId: '../etc' })).status, 400);
  assert.equal((await s.post('/api/reveal', { videoId: 'local-ffffffff' })).status, 404);
  s.app.server.close();
});

test('delete moves the job and its library folder to the Trash, stopping it first when it runs', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const { linkEpisode } = await import('../library/library.js');
  await linkEpisode(LOCAL, 'ep01', s.jobsDir, s.libraryDir);

  await s.post('/api/resume', { videoId: LOCAL });
  const pending = s.post('/api/delete', { videoId: LOCAL });
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(fs.existsSync(path.join(s.jobsDir, LOCAL)), true);
  s.finish({ code: 130, tail: [] });
  const r = await pending;
  assert.equal(r.status, 200);
  assert.equal(fs.existsSync(path.join(s.jobsDir, LOCAL)), false);
  assert.deepEqual(fs.readdirSync(s.trashDir).sort(), ['Film', LOCAL]);
  assert.equal(fs.existsSync(path.join(s.trashDir, LOCAL, 'out', 'ep01', 'ep01.mp4')), true);
  const job = (await (await fetch(`${s.base}/api/job`)).json()) as { queue: { items: unknown[] } };
  assert.equal(job.queue.items.length, 0);
  s.app.server.close();
});

test('delete is refused while a command-line job holds the lock', async () => {
  const s = await boot({ locked: true });
  await finishedJob(s.jobsDir);
  assert.equal((await s.post('/api/delete', { videoId: LOCAL })).status, 409);
  assert.equal(fs.existsSync(path.join(s.jobsDir, LOCAL)), true);
  s.app.server.close();
});

test('rerun makes a new -r2 job with the given options and queues it; bad options change nothing', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const bad = await s.post('/api/rerun', { videoId: LOCAL, options: { nope: 1 } });
  assert.equal(bad.status, 400);
  assert.equal(fs.existsSync(path.join(s.jobsDir, `${LOCAL}-r2`)), false);

  const r = (await (await s.post('/api/rerun', { videoId: LOCAL, options: SHORT_AUTO })).json()) as { ok: boolean; videoId: string; started: boolean };
  assert.deepEqual([r.ok, r.videoId, r.started], [true, `${LOCAL}-r2`, true]);
  assert.deepEqual(s.started, [['run-job', `${LOCAL}-r2`]]);
  const p = JSON.parse(fs.readFileSync(path.join(s.jobsDir, `${LOCAL}-r2`, 'progress.json'), 'utf8'));
  assert.equal(p.title, 'Film (2)');
  assert.deepEqual(p.options, SHORT_AUTO);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.jobsDir, LOCAL, 'progress.json'), 'utf8')).episodes[0].status, 'done');
  s.app.server.close();
});

test('a finished rerun (exit 0) keeps the original and says so; a failed one says nothing about it (owner 2026-12-05)', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  await s.post('/api/rerun', { videoId: LOCAL, options: SHORT_AUTO });
  const file = path.join(s.jobsDir, `${LOCAL}-r2`, 'progress.json');
  const settle = () => new Promise((r) => setTimeout(r, 100));
  s.finish({ code: 1, tail: ['later part failed'] });
  await settle();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).replaces, LOCAL);

  await s.post('/api/resume', { videoId: `${LOCAL}-r2` });
  s.finish({ code: 0, tail: [] });
  await settle();
  assert.equal(fs.existsSync(path.join(s.jobsDir, LOCAL)), true); // Never moved to the Trash
  assert.deepEqual(fs.readdirSync(s.trashDir), []);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).replaces, undefined);
  assert.ok(s.notes.some((n) => n.includes('Render again finished: Film (2). The original Film is kept.')));
  assert.ok(!s.notes.some((n) => n.includes('Done: Film (2)'))); // That notice instead of the plain Done
  s.app.server.close();
});

test('thumb.jpg is 404 without a real source, and refuses bad ids', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir); // Source.mp4 is not a real video, so ffmpeg fails
  assert.equal((await fetch(`${s.base}/files/${LOCAL}/thumb.jpg`)).status, 404);
  assert.equal((await fetch(`${s.base}/files/..%2Fx/thumb.jpg`)).status, 404);
  s.app.server.close();
});

test('videos download under the movie title (UTF-8 name plus an ASCII fallback); srt files do not', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir, LOCAL, 'ស្នេហ៍ Love');
  const cd = (await fetch(`${s.base}/files/${LOCAL}/ep01/ep01.mp4`)).headers.get('content-disposition') ?? '';
  assert.match(cd, /^attachment; filename="[_ ]+Love[^"]*\.mp4"; filename\*=UTF-8''/);
  assert.ok(decodeURIComponent(cd.split("UTF-8''")[1]!).startsWith('ស្នេហ៍ Love'));
  assert.equal((await fetch(`${s.base}/files/${LOCAL}/ep01/km.srt`)).headers.get('content-disposition'), null);
  s.app.server.close();
});

test('sub-preview: unknown style or position 400, bad id or no video 404, a broken source fails', async () => {
  const s = await boot();
  const q = (x: string) => fetch(`${s.base}/api/sub-preview?${x}`).then((r) => r.status);
  assert.equal(await q(`videoId=${LOCAL}&style=blur&position=top`), 400);
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=middle`), 400);
  assert.equal(await q('videoId=..%2Fx&style=box&position=top'), 404);
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=top`), 404);
  await finishedJob(s.jobsDir); // Source.mp4 is not a real video, so ffmpeg fails
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=top`), 500);
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=top&hide=smudge`), 400);
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=top&hide=blur&bandTop=0.9&bandHeight=0.3`), 400);
  assert.equal(await q(`videoId=${LOCAL}&style=box&position=top&hide=cover&cover=glass`), 400);
  s.app.server.close();
});

test('find-text needs a source video, says when nothing is found, returns the strip, one at a time', async () => {
  let release: (v: Awaited<ReturnType<NonNullable<ServerDeps['findText']>>>) => void = () => {};
  let result: Awaited<ReturnType<NonNullable<ServerDeps['findText']>>> = null;
  let hold = false;
  let entered = false;
  const s = await boot({ findText: () => ((entered = true), hold ? new Promise((r) => (release = r)) : Promise.resolve(result)) });
  const find = () => s.post('/api/find-text', { videoId: LOCAL });
  assert.equal((await find()).status, 404);
  await writeProgress({ ...sample('done'), videoId: LOCAL }, s.jobsDir);
  assert.equal((await find()).status, 404);
  fs.writeFileSync(path.join(s.jobsDir, LOCAL, 'source.mp4'), 'source');
  assert.deepEqual(await (await find()).json(), { ok: false, error: 'No subtitle text found in 12 frames: set the strip by hand.' });
  result = { band: { top: 0.7, height: 0.1 }, frames: 8 };
  assert.deepEqual(await (await find()).json(), { ok: true, band: { top: 0.7, height: 0.1 }, frames: 8 });
  hold = true;
  entered = false;
  const first = find();
  while (!entered) await tick();
  hold = false;
  assert.equal((await find()).status, 409);
  release(result);
  assert.equal((await first).status, 200);
  s.app.server.close();
});

const send = (s: { base: string }, method: string, p: string, body: unknown) =>
  fetch(s.base + p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('a finished item notifies Done and Queue finished; a Stop (130) notifies nothing; off means silent', async () => {
  const s = await boot();
  await writeProgress(sample('done'), s.jobsDir);
  await s.post('/api/start', { url: yt(ID), options: opts() });
  s.finish({ code: 0, tail: [] });
  await tick();
  await tick();
  assert.deepEqual(s.notes.map((n) => /"([^"]*)"/.exec(n)![1]), ['Done: Film (1 part)', 'Queue finished']);

  s.notes.length = 0;
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  await s.post('/api/queue/pause', {});
  s.finish({ code: 130, tail: [] });
  await tick();
  assert.deepEqual(s.notes, []);

  assert.equal((await send(s, 'PUT', '/api/ui-settings', { notify: false })).status, 200);
  assert.equal((await (await fetch(s.base + '/api/ui-settings')).json()).notify, false);
  await send(s, 'POST', '/api/notify-test', {});
  assert.equal(s.notes.length, 1);
  assert.equal((await send(s, 'PUT', '/api/ui-settings', { notify: 'yes' })).status, 400);
  s.app.server.close();
});

test('presets save, list, need replace for the same name, delete; bad options name the field', async () => {
  const s = await boot();
  const list = async () => (await (await fetch(s.base + '/api/presets')).json()).presets.map((p: { name: string }) => p.name);
  assert.deepEqual(await list(), []);
  assert.equal((await send(s, 'PUT', '/api/presets', { name: 'Short drama', options: opts() })).status, 200);
  assert.equal((await send(s, 'PUT', '/api/presets', { name: 'short DRAMA', options: opts() })).status, 409);
  assert.equal((await send(s, 'PUT', '/api/presets', { name: 'short DRAMA', options: opts(), replace: true })).status, 200);
  assert.deepEqual(await list(), ['short DRAMA']);
  const bad = await send(s, 'PUT', '/api/presets', { name: 'X', options: { ...opts(), voice: 1 } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /options\.voice/);
  assert.equal((await send(s, 'DELETE', '/api/presets', { name: 'nope' })).status, 404);
  assert.equal((await send(s, 'DELETE', '/api/presets', { name: 'short DRAMA' })).status, 200);
  assert.deepEqual(await list(), []);
  assert.equal((await fetch(s.base + '/api/presets', { method: 'PUT', body: '{}' })).status, 415);
  s.app.server.close();
});

test('posted ticks via the route show in history; a part that is not done is refused', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  assert.equal((await send(s, 'POST', '/api/posted', { videoId: LOCAL, ep: 'ep01', posted: true })).status, 200);
  const h = await (await fetch(s.base + '/api/history')).json();
  assert.match(h.jobs[0].episodes[0].posted, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal((await send(s, 'POST', '/api/posted', { videoId: LOCAL, ep: 'ep02', posted: true })).status, 400);
  assert.equal((await send(s, 'POST', '/api/posted', { videoId: LOCAL, ep: 'ep01', posted: 'yes' })).status, 400);
  s.app.server.close();
});

test('a saved key never comes back out of any route; bad input is refused without echoing it', async () => {
  const s = await boot();
  const KEY = 'sk-test-1111111111111111111111111111';
  await finishedJob(s.jobsDir);
  assert.equal((await send(s, 'PUT', '/api/keys', { name: 'deepseek', key: KEY })).status, 200);
  for (const p of ['/api/keys', '/api/job', '/api/history', '/api/settings', '/api/presets', '/api/ui-settings']) {
    const body = await (await fetch(s.base + p)).text();
    assert.ok(!body.includes(KEY.slice(-8)), `${p} leaked the key`);
  }
  const keys = await (await fetch(s.base + '/api/keys')).json();
  assert.equal(keys.keys.deepseek.saved, true);
  assert.equal((await (await send(s, 'POST', '/api/keys/test', { name: 'deepseek' })).json()).result, 'Working ✓');
  const bad = await send(s, 'PUT', '/api/keys', { name: 'deepseek', key: 'sk test with spaces 0000000000' });
  assert.equal(bad.status, 400);
  assert.ok(!(await bad.text()).includes('with spaces'));
  assert.equal((await send(s, 'DELETE', '/api/keys', { name: 'deepseek' })).status, 200);
  assert.equal((await send(s, 'DELETE', '/api/keys', { name: 'deepseek' })).status, 404);
  s.app.server.close();
});

test('srt read and edit (text only), glossary append and duplicate, Approve resumes; queue moves on past review', async () => {
  const s = await boot();
  const two = sample();
  two.options.translation.review = true;
  two.episodes = [0, 1].map((i) => ({ ...two.episodes[0]!, id: `ep0${i + 1}`, title: `Part ${i + 1}`, status: 'review' as const, stage: undefined }));
  await writeProgress(two, s.jobsDir);
  const work = path.join(s.jobsDir, ID, 'work', 'ep01');
  fs.mkdirSync(work, { recursive: true });
  const srt = (a: string, b: string) => `1\n00:00:01,000 --> 00:00:02,500\n${a}\n\n2\n00:00:03,000 --> 00:00:04,000\n${b}\n`;
  fs.writeFileSync(path.join(work, 'km.srt'), srt('សួស្តី', ''));
  fs.writeFileSync(path.join(work, 'zh-cn.srt'), srt('你好', '再见'));
  const put = (body: unknown) => fetch(`${s.base}/api/srt`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const got = await (await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep01`)).json();
  assert.deepEqual(got.cues, [
    { n: 1, start: 1000, end: 2500, zh: '你好', km: 'សួស្តី' },
    { n: 2, start: 3000, end: 4000, zh: '再见', km: '' },
  ]);
  assert.equal((await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep09`)).status, 404);

  const cues = got.cues.map((c: { km: string }, i: number) => ({ ...c, km: i === 1 ? 'លាហើយ' : c.km }));
  const refused = [
    { cues: cues.slice(0, 1) },
    { cues: cues.map((c: object, i: number) => (i === 0 ? { ...c, end: 2600 } : c)) },
    { cues: got.cues },
  ];
  for (const r of refused) assert.equal((await put({ videoId: ID, ep: 'ep01', ...r })).status, 400);
  assert.equal(fs.readFileSync(path.join(work, 'km.srt'), 'utf8'), srt('សួស្តី', ''));
  const early = await s.post('/api/approve', { videoId: ID, ep: 'ep01' });
  assert.equal(early.status, 409);
  assert.match((await early.json()).error, /Part 1: line 2 is still empty/);
  assert.equal((await put({ videoId: ID, ep: 'ep01', cues })).status, 200);
  assert.equal(fs.readFileSync(path.join(work, 'km.srt'), 'utf8'), srt('សួស្តី', 'លាហើយ'));
  assert.equal(fs.existsSync(path.join(work, 'genders.json')), false);
  assert.equal((await put({ videoId: ID, ep: 'ep01', cues, genders: { '3': 'male' } })).status, 400);
  assert.equal((await put({ videoId: ID, ep: 'ep01', cues, genders: { '2': 'female' } })).status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(work, 'genders.json'), 'utf8')), { '2': 'female' });
  assert.deepEqual((await (await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep01`)).json()).genders, { '2': 'female' });
  // A damaged genders.json must not break the Lines page: no marks, and the reason on the console.
  fs.writeFileSync(path.join(work, 'genders.json'), '{bad');
  const logged = console.error;
  const errors: string[] = [];
  console.error = (...a: unknown[]) => void errors.push(a.join(' '));
  try {
    const broken = await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep01`);
    assert.equal(broken.status, 200);
    const body = await broken.json();
    assert.deepEqual(body.genders, {});
    assert.equal(body.cues.length, 2);
  } finally {
    console.error = logged;
  }
  assert.ok(errors.some((e) => /^genders\.json unreadable: /.test(e)), errors.join('|'));
  fs.writeFileSync(path.join(work, 'genders.json'), JSON.stringify({ '2': 'female' }));

  const g1 = await (await s.post('/api/glossary', { zh: ' 王总 ', km: 'លោកប្រធានវ៉ាង' })).json();
  const g2 = await (await s.post('/api/glossary', { zh: '王总', km: 'other' })).json();
  assert.deepEqual([g1.added, g2.added, g2.line], [true, false, '王总=លោកប្រធានវ៉ាង']);
  assert.equal((await s.post('/api/glossary', { zh: 'a=b', km: 'x' })).status, 400);
  assert.equal(fs.readFileSync(path.join(s.jobsDir, 'glossary.txt'), 'utf8'), '王总=លោកប្រធានវ៉ាង\n');

  assert.equal((await s.post('/api/approve', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.deepEqual(s.started.at(-1), ['run-job', ID]);
  assert.equal((await s.post('/api/approve', { videoId: ID, all: true })).status, 409);
  s.finish({ code: REVIEW_EXIT, tail: [] });
  await new Promise((r) => setTimeout(r, 50));
  const job = await (await fetch(`${s.base}/api/job`)).json();
  assert.equal(job.queue.items[0].status, 'review');
  assert.equal(s.notes.length > 0, true);
  assert.equal((await s.post('/api/approve', { videoId: ID, all: true })).status, 200);
  const p = JSON.parse(fs.readFileSync(path.join(s.jobsDir, ID, 'progress.json'), 'utf8'));
  assert.deepEqual(p.episodes.map((e: { status: string; reviewed?: boolean }) => [e.status, e.reviewed]), [['pending', true], ['pending', true]]);
  assert.equal((await s.post('/api/approve', { videoId: ID, ep: 'ep01' })).status, 409);
  s.app.server.close();
});

test('a finished part: edit writes both km.srt copies; re-burn replaces the video, trashes speed copies, relinks', async () => {
  let failBurn = false;
  const burns: string[][] = [];
  const s = await boot({
    burn: async (i, srt, o) => {
      burns.push([i, srt, o]);
      if (failBurn) throw new Error('ffmpeg burn failed');
      fs.writeFileSync(`${o}.part.mp4`, `burned ${fs.readFileSync(srt, 'utf8')}`);
      fs.renameSync(`${o}.part.mp4`, o);
    },
  });
  const p = sample('done');
  p.libraryFolder = 'Film';
  p.episodes.push({ ...p.episodes[0]!, id: 'ep02', title: 'Part 2', status: 'pending' });
  await writeProgress(p, s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  const srt = (t: string) => `1\n00:00:01,000 --> 00:00:02,000\n${t}\n`;
  for (const f of [path.join(out, 'km.srt'), path.join(work, 'km.srt')]) fs.writeFileSync(f, srt('ចាស់'));
  fs.writeFileSync(path.join(out, 'source.srt'), srt('旧'));
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'old video');
  fs.writeFileSync(path.join(out, 'ep01_1.25x.mp4'), 'old fast');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed, no subtitles');
  const put = (body: unknown) => fetch(`${s.base}/api/srt`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const cues = (await (await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep01`)).json()).cues;
  assert.deepEqual(cues, [{ n: 1, start: 1000, end: 2000, zh: '旧', km: 'ចាស់' }]);
  assert.equal((await put({ videoId: ID, ep: 'ep01', cues: [{ ...cues[0], km: 'ថ្មី' }] })).status, 200);
  assert.equal(fs.readFileSync(path.join(out, 'km.srt'), 'utf8'), srt('ថ្មី'));
  assert.equal(fs.readFileSync(path.join(work, 'km.srt'), 'utf8'), srt('ថ្មី'));

  failBurn = true;
  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 400);
  assert.equal(fs.readFileSync(path.join(out, 'ep01.mp4'), 'utf8'), 'old video');
  assert.equal(fs.existsSync(path.join(out, 'ep01_1.25x.mp4')), true);

  failBurn = false;
  const r = await (await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).json();
  assert.deepEqual([r.ok, r.trashed], [true, 1]);
  assert.deepEqual(burns.at(-1), [path.join(work, 'ep01.mp4'), path.join(out, 'km.srt'), path.join(out, 'ep01.mp4')]);
  assert.match(fs.readFileSync(path.join(out, 'ep01.mp4'), 'utf8'), /ថ្មី/);
  assert.equal(fs.existsSync(path.join(out, 'ep01_1.25x.mp4')), false);
  assert.deepEqual(fs.readdirSync(s.trashDir), ['ep01_1.25x.mp4']);
  assert.match(fs.readFileSync(path.join(s.libraryDir, 'Film', 'Part 01.mp4'), 'utf8'), /ថ្មី/);

  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep02' })).status, 409);
  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep09' })).status, 404);
  fs.rmSync(path.join(work, 'ep01.mp4'));
  const old = await s.post('/api/reburn', { videoId: ID, ep: 'ep01' });
  assert.equal(old.status, 409);
  assert.match((await old.json()).error, /made before line fixes/);
  s.app.server.close();
});

test('the part editor reads every line, saves times and looks to edit.json, and the re-burn gets them', async () => {
  const burns: { srt: string; edit: PartEdit | null | undefined }[] = [];
  const s = await boot({
    burn: async (_i, srt, o, _look, edit) => {
      burns.push({ srt, edit });
      fs.writeFileSync(o, 'burned');
    },
    probeDuration: async () => 10,
  });
  const p = sample('done');
  p.episodes.push({ ...p.episodes[0]!, id: 'ep02', title: 'Part 2', status: 'pending' });
  await writeProgress(p, s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(out, 'km.srt'), '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n\n2\n00:00:03,000 --> 00:00:04,000\nពីរ\n');
  fs.writeFileSync(path.join(out, 'source.srt'), '1\n00:00:01,000 --> 00:00:02,000\n一\n\n2\n00:00:03,000 --> 00:00:04,000\n二\n');
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed, no subtitles');
  const get = () => fetch(`${s.base}/api/part-edit?videoId=${ID}&ep=ep01`);
  const put = (body: unknown) => fetch(`${s.base}/api/part-edit`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const first = await (await get()).json();
  assert.deepEqual([first.durationSec, first.burn, first.edit, first.stale, first.preview], [10, true, null, false, 'dubbed.mp4']);
  assert.deepEqual(first.lines, [{ n: 1, start: 1000, end: 2000, zh: '一', km: 'មួយ' }, { n: 2, start: 3000, end: 4000, zh: '二', km: 'ពីរ' }]);
  assert.equal(await (await fetch(`${s.base}/files/${ID}/ep01/dubbed.mp4`)).text(), 'dubbed, no subtitles');

  assert.equal((await put({ videoId: ID, ep: 'ep01', lines: { '1': { end: 3500 } } })).status, 400);
  assert.equal((await put({ videoId: ID, ep: 'ep01', lines: { '2': { end: 10_500 } } })).status, 400);
  assert.equal((await put({ videoId: ID, ep: 'ep02', lines: {} })).status, 409);
  assert.equal((await put({ videoId: ID, ep: 'ep09', lines: {} })).status, 404);
  const saved = await (await put({ videoId: ID, ep: 'ep01', lines: { '2': { start: 3200, position: 'top', colour: 'yellow' } } })).json();
  assert.deepEqual(saved.edit.lines, { '2': { start: 3200, position: 'top', colour: 'yellow' } });
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'edit.json'), 'utf8')).lineCount, 2);
  assert.deepEqual((await (await get()).json()).edit, { lines: { '2': { start: 3200, position: 'top', colour: 'yellow' } }, splits: [], cuts: [], texts: [], speeds: [], captions: true, music: null, partSpeed: 1 });
  assert.equal(fs.readFileSync(path.join(out, 'km.srt'), 'utf8').includes('00:00:03,000'), true);

  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.deepEqual(burns.at(-1)!.edit!.lines, { '2': { start: 3200, position: 'top', colour: 'yellow' } });

  fs.writeFileSync(path.join(out, 'km.srt'), '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n');
  const stale = await (await get()).json();
  assert.deepEqual([stale.edit, stale.stale], [null, true]);
  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.equal(burns.at(-1)!.edit, null);

  fs.rmSync(path.join(work, 'ep01.mp4'));
  assert.equal((await get()).status, 409);
  s.app.server.close();
});

test('cuts, splits and texts are saved; the length stays the uncut one; readers get the cut lines; cliffhanger refused; redo trashes the list', async () => {
  const burns: (PartEdit | null | undefined)[] = [];
  let videoSec = 10;
  const s = await boot({ burn: async (_i, _srt, o, _l, edit) => (burns.push(edit), fs.writeFileSync(o, 'burned')), probeDuration: async () => videoSec });
  await writeProgress(sample('done'), s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n\n2\n00:00:03,000 --> 00:00:04,000\nពីរ\n\n3\n00:00:06,000 --> 00:00:07,000\nបី\n';
  fs.writeFileSync(path.join(out, 'km.srt'), srt);
  fs.writeFileSync(path.join(out, 'source.srt'), srt);
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed');
  const put = (body: Record<string, unknown>) => fetch(`${s.base}/api/part-edit`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId: ID, ep: 'ep01', lines: {}, ...body }) });
  const text = { id: 1, start: 0, end: 2000, text: 'ភាគ ២', x: 0.5, y: 0.2, size: 'big', colour: 'yellow', box: true };

  assert.equal((await put({ cuts: [{ start: 2500, end: 12_000 }] })).status, 400);
  assert.equal((await put({ texts: [{ ...text, text: 'สวัสดี' }] })).status, 400);
  const saved = await (await put({ splits: [2500, 5000], cuts: [{ start: 2500, end: 5000 }], texts: [text] })).json();
  assert.deepEqual([saved.edit.length, saved.edit.cuts, saved.edit.splits, saved.edit.texts.length], [10_000, [{ start: 2500, end: 5000 }], [2500, 5000], 1]);
  videoSec = 7.5;
  const got = await (await fetch(`${s.base}/api/part-edit?videoId=${ID}&ep=ep01`)).json();
  assert.equal(got.durationSec, 10);
  assert.deepEqual(got.edit.cuts, [{ start: 2500, end: 5000 }]);
  assert.equal((await put({ cuts: [{ start: 2500, end: 5000 }], texts: [text] })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'edit.json'), 'utf8')).length, 10_000);
  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.deepEqual(burns.at(-1)!.cuts, [{ start: 2500, end: 5000 }]);
  assert.equal(burns.at(-1)!.texts![0]!.text, 'ភាគ ២');

  fs.writeFileSync(path.join(job, 'clips.json'), JSON.stringify({ made: 'x', count: 1, length: 'auto', cta: '', clips: [{ n: 1, ep: 'ep01', file: 'ep01_clip1.mp4', start: 0, end: 7, from: 1, to: 3, hook: '', reason: '' }] }));
  const ed = await (await fetch(`${s.base}/api/clip?videoId=${ID}&n=1`)).json();
  assert.deepEqual(ed.lines.map((l: { n: number; start: number }) => [l.n, l.start]), [[1, 1], [3, 3.5]]);
  assert.ok(fs.existsSync(path.join(out, 'km_edited.srt')));
  assert.match(fs.readFileSync(path.join(out, 'km.srt'), 'utf8'), /00:00:03,000/);

  const cliff = await s.post('/api/cliffhanger', { videoId: ID, ep: 'ep01' });
  assert.equal(cliff.status, 409);
  assert.match((await cliff.json()).error, /end it in the editor/);

  assert.equal((await s.post('/api/part/redo', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.equal(fs.existsSync(path.join(out, 'edit.json')), false);
  assert.deepEqual(fs.readdirSync(s.trashDir), [`${ID} ep01`]);
  assert.ok(fs.existsSync(path.join(s.trashDir, `${ID} ep01`, 'edit.json')));
  s.app.server.close();
});

test('speeds are saved and checked, the re-burn gets them, readers get the sped-up lines, cliffhanger refused', async () => {
  const burns: (PartEdit | null | undefined)[] = [];
  const s = await boot({ burn: async (_i, _srt, o, _l, edit) => (burns.push(edit), fs.writeFileSync(o, 'burned')), probeDuration: async () => 10 });
  await writeProgress(sample('done'), s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(out, 'km.srt'), '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n\n2\n00:00:03,000 --> 00:00:04,000\nពីរ\n\n3\n00:00:06,000 --> 00:00:07,000\nបី\n');
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed');
  const put = (body: Record<string, unknown>) => fetch(`${s.base}/api/part-edit`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId: ID, ep: 'ep01', lines: {}, ...body }) });

  assert.equal((await put({ speeds: [{ start: 2000, end: 4000, speed: 4.5 }] })).status, 400);
  assert.equal((await put({ speeds: [{ start: 2000, end: 12_000, speed: 2 }] })).status, 400);
  assert.equal((await put({ cuts: [{ start: 0, end: 8500 }], speeds: [{ start: 8500, end: 10_000, speed: 2 }] })).status, 400);
  const saved = await (await put({ splits: [2000, 4000], speeds: [{ start: 2000, end: 4000, speed: 2 }] })).json();
  assert.deepEqual(saved.edit.speeds, [{ start: 2000, end: 4000, speed: 2 }]);
  assert.deepEqual((await (await fetch(`${s.base}/api/part-edit?videoId=${ID}&ep=ep01`)).json()).edit.speeds, [{ start: 2000, end: 4000, speed: 2 }]);
  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.deepEqual(burns.at(-1)!.speeds, [{ start: 2000, end: 4000, speed: 2 }]);

  fs.writeFileSync(path.join(job, 'clips.json'), JSON.stringify({ made: 'x', count: 1, length: 'auto', cta: '', clips: [{ n: 1, ep: 'ep01', file: 'ep01_clip1.mp4', start: 0, end: 7, from: 1, to: 3, hook: '', reason: '' }] }));
  const ed = await (await fetch(`${s.base}/api/clip?videoId=${ID}&n=1`)).json();
  assert.deepEqual(ed.lines.map((l: { n: number; start: number }) => [l.n, l.start]), [[1, 1], [2, 2.5], [3, 5]]);

  const cliff = await s.post('/api/cliffhanger', { videoId: ID, ep: 'ep01' });
  assert.equal(cliff.status, 409);
  assert.match((await cliff.json()).error, /sped-up pieces/);
  s.app.server.close();
});

test('the part strip route refuses a bad kind, an unknown part, and a video ffmpeg cannot read', async () => {
  const s = await boot({ probeDuration: async () => 10 });
  await writeProgress(sample('done'), s.jobsDir);
  const [out, work] = [path.join(s.jobsDir, ID, 'out', 'ep01'), path.join(s.jobsDir, ID, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(out, 'km.srt'), '1\n00:00:01,000 --> 00:00:02,000\nមួយ\n');
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'not a video');
  const strip = (q: string) => fetch(`${s.base}/api/part-strip?videoId=${ID}&${q}`);
  assert.equal((await strip('ep=ep01&kind=x')).status, 400);
  assert.equal((await strip('ep=ep09&kind=wave')).status, 404);
  assert.equal((await strip('ep=ep01&kind=wave')).status, 409);
  assert.deepEqual((await (await fetch(`${s.base}/api/part-edit?videoId=${ID}&ep=ep01`)).json()).strip, { step: 2, count: 5, waveWidth: 2000 });
  s.app.server.close();
});

test('download panel: subtitles at a speed, names, bad asks, no voice track', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const out = path.join(s.jobsDir, LOCAL, 'out', 'ep01');
  fs.writeFileSync(path.join(out, 'km.srt'), '1\n00:00:02,000 --> 00:00:04,000\nសួស្តី\n');
  const get = (q: string, method = 'GET') => fetch(`${s.base}/files/${LOCAL}/ep01/download?${q}`, { method });

  const srt = await get('file=srt&speed=2.00');
  assert.equal(srt.status, 200);
  assert.equal(await srt.text(), '1\n00:00:01,000 --> 00:00:02,000\nសួស្តី\n');
  assert.match(srt.headers.get('content-disposition') ?? '', /Film \(2x\)\.km\.srt/);
  const video = await get('file=video&speed=1', 'HEAD');
  assert.equal(video.status, 200);
  assert.match(video.headers.get('content-disposition') ?? '', /filename="Film\.mp4"/);

  assert.equal((await get('file=exe')).status, 404);
  assert.equal((await get('file=video&speed=3.00')).status, 404);
  assert.equal((await fetch(`${s.base}/files/${LOCAL}/ep09/download?file=srt`)).status, 404);
  const voice = await get('file=voice&speed=1.25');
  assert.equal(voice.status, 409);
  assert.match(await voice.text(), /no music-free voice track/);
  assert.match(decodeURIComponent((await get('file=voice&speed=1.25', 'HEAD')).headers.get('x-error') ?? ''), /no music-free voice track/);

  assert.equal((await get('file=video&speed=1&music=0', 'HEAD')).status, 200);
  fs.writeFileSync(path.join(out, 'sound.json'), JSON.stringify({ music: { file: 'calm.mp3', volume: 0.2 } }));
  assert.equal((await get('file=video&speed=1&music=0', 'HEAD')).status, 409);
  fs.rmSync(path.join(out, 'sound.json'));

  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'speed' })).status, 200);
  assert.deepEqual(fs.readdirSync(s.trashDir), ['ep01_srt_2.00x.srt']);
  s.app.server.close();
});

test('free-space: speed copies and work files go to the Trash; refused while running, queued or not done', async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const out = path.join(s.jobsDir, LOCAL, 'out', 'ep01');
  fs.writeFileSync(path.join(out, 'ep01_1.25x.mp4'), 'fast'.repeat(2048));
  fs.mkdirSync(path.join(s.jobsDir, LOCAL, 'work', 'ep01'), { recursive: true });

  let d = (await (await fetch(`${s.base}/api/disk`)).json()) as { ok: boolean; freeBytes: number; totalBytes: number; speedCopyBytes: number; perMovie: Record<string, { bytes: number }> };
  assert.equal(d.ok, true);
  assert.ok(d.freeBytes > 0 && d.speedCopyBytes > 0 && d.perMovie[LOCAL]!.bytes > 0);

  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'nope' })).status, 400);
  await s.post('/api/resume', { videoId: LOCAL });
  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'speed' })).status, 409);
  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'work' })).status, 409);
  const all = (await (await s.post('/api/free-space', { what: 'all-speed' })).json()) as { moved: number; skipped: string[] };
  assert.deepEqual(all, { ok: true, moved: 0, skipped: ['Film'] });
  s.finish({ code: 0, tail: [] });
  await new Promise((res) => setTimeout(res, 20));

  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'speed' })).status, 200);
  assert.deepEqual(fs.readdirSync(s.trashDir), ['ep01_1.25x.mp4']);
  d = (await (await fetch(`${s.base}/api/disk`)).json()) as typeof d;
  assert.equal(d.speedCopyBytes, 0);

  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'work' })).status, 200);
  assert.deepEqual(fs.readdirSync(s.trashDir).sort(), ['Film - work files', 'ep01_1.25x.mp4']);
  assert.equal(fs.existsSync(path.join(out, 'ep01.mp4')), true);
  s.app.server.close();
});

test('free-space work files are refused for a movie that is not done', async () => {
  const s = await boot();
  await writeProgress({ ...sample('done'), videoId: LOCAL, episodes: [{ ...sample('done').episodes[0]!, status: 'failed' }] }, s.jobsDir);
  fs.writeFileSync(path.join(s.jobsDir, LOCAL, 'source.mp4'), 'source');
  assert.equal((await s.post('/api/free-space', { videoId: LOCAL, what: 'work' })).status, 409);
  assert.equal(fs.existsSync(path.join(s.jobsDir, LOCAL, 'source.mp4')), true);
  s.app.server.close();
});

const readP = (jobsDir: string, id: string) => JSON.parse(fs.readFileSync(path.join(jobsDir, id, 'progress.json'), 'utf8'));

test('load downloads a link as a loaded job (not queued, not the Now job); Start gives it the page options', async () => {
  let release: () => void = () => {};
  let s: Awaited<ReturnType<typeof boot>>;
  const fake = async (url: string, options?: Options, onProgress?: (p: LoadProgress) => void) => {
    onProgress?.({ stage: 'video', title: 'Film', downloaded: 5, total: 10 });
    await new Promise<void>((r) => (release = r));
    const id = url.slice(-11);
    fs.mkdirSync(path.join(s.jobsDir, id), { recursive: true });
    fs.writeFileSync(path.join(s.jobsDir, id, 'source.mp4'), 'source');
    if (options) await writeProgress({ ...sample(), episodes: [], videoId: id, url, options }, s.jobsDir);
  };
  s = await boot({ download: fake });
  assert.equal((await s.post('/api/load', { url: 'https://example.com/x', options: opts() })).status, 400);
  const first = s.post('/api/load', { url: URL, options: opts() });
  await tick();
  const again = s.post('/api/load', { url: URL, options: opts() });
  assert.equal((await s.post('/api/load', { url: yt(ID2), options: opts() })).status, 409);
  assert.equal((await s.post('/api/start', { url: URL, options: opts() })).status, 409);
  assert.deepEqual(s.started, []);
  const live = await (await fetch(`${s.base}/api/load/progress`)).json();
  assert.deepEqual(live, { ok: true, progress: { videoId: ID, stage: 'video', title: 'Film', downloaded: 5, total: 10 } });
  release();
  const r = await (await first).json();
  assert.deepEqual(await (await fetch(`${s.base}/api/load/progress`)).json(), { ok: true, progress: null });
  assert.deepEqual([r.ok, r.videoId, r.loaded, r.title], [true, ID, true, 'Film']);
  const r2 = await (await again).json();
  assert.deepEqual([r2.ok, r2.videoId, r2.title], [true, ID, 'Film']);
  assert.equal(readP(s.jobsDir, ID).loaded, true);
  s.app.server.close();

  s = await boot({ download: fake });
  const l = s.post('/api/load', { url: URL, options: opts() });
  await tick();
  release();
  assert.equal((await (await l).json()).loaded, true);
  assert.deepEqual(s.started, []);
  assert.equal((await (await fetch(s.base + '/api/job')).json()).videoId, null);
  const h = await (await fetch(s.base + '/api/history')).json();
  assert.equal(h.jobs[0].loaded, true);
  const st = await (await s.post('/api/start', { url: URL, options: SHORT_AUTO })).json();
  assert.deepEqual([st.existing, st.started], [false, true]);
  assert.deepEqual(s.started[0], ['run', URL]);
  const p = readP(s.jobsDir, ID);
  assert.equal(p.loaded, undefined);
  assert.deepEqual(p.options, SHORT_AUTO);
  // Queued or running: loading it again is refused.
  assert.equal((await s.post('/api/load', { url: URL, options: opts() })).status, 409);
  s.app.server.close();
});

test('Queue downloads links one by one in the background, waits for the strip & crop check, Continue renders it', async () => {
  const BAD = 'bbbbbbbbbbb';
  const calls: string[] = [];
  const gates = new Map<string, () => void>();
  let s: Awaited<ReturnType<typeof boot>>;
  const fake = async (url: string, options?: Options, onProgress?: (p: LoadProgress) => void) => {
    const id = url.slice(-11);
    calls.push(id);
    onProgress?.({ stage: 'video', title: 'Film', downloaded: 3, total: 10 });
    await new Promise<void>((r) => gates.set(id, r));
    if (id === BAD) throw new Error('ERROR: [youtube] bbbbbbbbbbb: Video unavailable');
    fs.mkdirSync(path.join(s.jobsDir, id), { recursive: true });
    fs.writeFileSync(path.join(s.jobsDir, id, 'source.mp4'), 'source');
    if (options) await writeProgress({ ...sample(), episodes: [], videoId: id, url, options }, s.jobsDir);
  };
  const rows = async () => ((await (await fetch(s.base + '/api/job')).json()) as { queue: { items: { id: string; videoId: string; status: string; fetchPct?: number | null; error?: string; options?: Options }[] } }).queue.items;
  s = await boot({ download: fake });
  assert.equal((await s.post('/api/quick-queue', { urls: ['https://example.com/x'], options: opts() })).status, 400);
  assert.equal((await s.post('/api/quick-queue', { urls: [], options: opts() })).status, 400);
  const r = await (await s.post('/api/quick-queue', { urls: [URL, yt(BAD)], options: opts() })).json();
  assert.deepEqual([r.ok, r.added, r.skipped], [true, 2, 0]);
  await tick();
  assert.deepEqual(calls, [ID]);
  let q = await rows();
  assert.deepEqual(q.map((i) => [i.videoId, i.status, i.fetchPct]), [[ID, 'download', 30], [BAD, 'download', undefined]]);
  assert.equal((await s.post('/api/start', { url: URL, options: opts() })).status, 409);
  assert.equal((await (await s.post('/api/quick-queue', { urls: [URL], options: opts() })).json()).skipped, 1);
  gates.get(ID)!();
  await tick();
  assert.deepEqual(calls, [ID, BAD]);
  gates.get(BAD)!();
  await tick();
  q = await rows();
  assert.deepEqual(q.map((i) => [i.videoId, i.status]), [[ID, 'look'], [BAD, 'failed']]);
  assert.match(q[1]!.error!, /Video unavailable/);
  assert.deepEqual(q[0]!.options, opts());
  assert.equal(readP(s.jobsDir, ID).loaded, true);
  assert.deepEqual(s.started, []);
  const retry = await (await s.post('/api/queue/retry', { id: q[1]!.id })).json();
  assert.deepEqual([retry.ok, retry.started], [true, false]);
  await tick();
  assert.deepEqual(calls, [ID, BAD, BAD]);
  assert.equal((await s.post('/api/queue/remove', { id: q[1]!.id })).status, 200);
  await tick();
  assert.deepEqual((await rows()).map((i) => i.videoId), [ID]);
  const st = await (await s.post('/api/start', { url: URL, options: SHORT_AUTO })).json();
  assert.deepEqual([st.existing, st.started], [false, true]);
  assert.deepEqual(s.started[0], ['run', URL]);
  assert.deepEqual(readP(s.jobsDir, ID).options, SHORT_AUTO);
  assert.deepEqual((await rows()).map((i) => [i.videoId, i.status]), [[ID, 'running']]);
  s.app.server.close();
});

test('the line waits for a preview load of the same video instead of downloading it twice', async () => {
  let release: () => void = () => {};
  let n = 0;
  let s: Awaited<ReturnType<typeof boot>>;
  const fake = async (url: string, options?: Options) => {
    n++;
    if (n === 1) await new Promise<void>((r) => (release = r));
    const id = url.slice(-11);
    fs.mkdirSync(path.join(s.jobsDir, id), { recursive: true });
    if (options) await writeProgress({ ...sample(), episodes: [], videoId: id, url, options }, s.jobsDir);
  };
  s = await boot({ download: fake });
  const load = s.post('/api/load', { url: URL, options: opts() });
  await tick();
  await s.post('/api/quick-queue', { urls: [URL], options: opts() });
  await tick();
  assert.equal(n, 1);
  release();
  assert.equal((await load).status, 200);
  await tick();
  const q = ((await (await fetch(s.base + '/api/job')).json()) as { queue: { items: { status: string }[] } }).queue.items;
  assert.deepEqual(q.map((i) => i.status), ['look']);
  assert.equal(readP(s.jobsDir, ID).loaded, true);
  s.app.server.close();
});

test('a load can be cancelled: the download is stopped and the waiting request says so', async () => {
  const fake: ServerDeps['download'] = (_url, _options, _onProgress, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('yt-dlp killed'))));
  const s = await boot({ download: fake });
  const l = s.post('/api/load', { url: URL, options: opts() });
  await tick();
  assert.deepEqual(await (await s.post('/api/load/cancel', {})).json(), { ok: true, cancelled: true });
  const r = await l;
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /cancelled/);
  assert.deepEqual(await (await fetch(`${s.base}/api/load/progress`)).json(), { ok: true, progress: null });
  assert.deepEqual(await (await s.post('/api/load/cancel', {})).json(), { ok: true, cancelled: false });
  s.app.server.close();
});

test('upload with load=1 is saved as loaded, not queued; start-loaded writes the options and queues it once', async () => {
  const s = await boot();
  const r = await (await put(s.base, 'name=film.mp4&mode=cut&load=1', fs.readFileSync(CLIP))).json();
  assert.deepEqual([r.ok, r.existing, r.loaded, r.title], [true, false, true, 'film']);
  assert.ok(r.durationSec > 0);
  assert.deepEqual(s.started, []);
  assert.equal(readP(s.jobsDir, r.videoId).loaded, true);
  assert.equal((await s.post('/api/start-loaded', { videoId: r.videoId, options: { bad: 1 } })).status, 400);
  const st = await (await s.post('/api/start-loaded', { videoId: r.videoId, options: SHORT_AUTO })).json();
  assert.deepEqual([st.ok, st.started], [true, true]);
  assert.deepEqual(s.started, [['run-job', r.videoId]]);
  const p = readP(s.jobsDir, r.videoId);
  assert.deepEqual([p.loaded, p.options], [undefined, SHORT_AUTO]);
  assert.equal((await s.post('/api/start-loaded', { videoId: r.videoId, options: SHORT_AUTO })).status, 409);
  s.app.server.close();
});

test('a new link with testPart passes --test-part; the exit becomes queue status test-part and notifies', async () => {
  const s = await boot();
  await s.post('/api/start', { url: URL, options: opts(), testPart: true });
  assert.deepEqual(s.started[0]!.slice(-1), ['--test-part']);
  s.finish({ code: TEST_PART_EXIT, tail: ['x'] });
  await tick();
  const job = await (await fetch(s.base + '/api/job')).json();
  assert.equal(job.queue.items[0].status, 'test-part');
  assert.equal(job.queue.paused, false);
  assert.ok(s.notes.some((n) => n.includes('Part 1 ready to check')));
  s.app.server.close();
});

test('test-part cancel: 409 unless waiting; cancels every unfinished part and ends the test run', async () => {
  const s = await boot();
  const three = sample();
  three.episodes = [0, 1, 2].map((i) => ({ ...three.episodes[0]!, id: `ep0${i + 1}`, title: `Part ${i + 1}`, status: i === 0 ? ('done' as const) : ('pending' as const), stage: undefined }));
  await writeProgress(three, s.jobsDir);
  const cancel = () => s.post('/api/test-part/cancel', { videoId: ID });
  assert.equal((await cancel()).status, 409);
  await writeProgress({ ...three, testPart: 'waiting' }, s.jobsDir);
  assert.equal((await cancel()).status, 200);
  const p = readP(s.jobsDir, ID);
  assert.deepEqual([p.testPart, p.episodes.map((e: { status: string }) => e.status)], [undefined, ['done', 'cancelled', 'cancelled']]);
  s.app.server.close();
});

test('continue: 409 unless waiting; length change 400; changed options need redoPart1; same options just continue', async () => {
  const s = await boot();
  const two = sample();
  two.episodes = [0, 1].map((i) => ({ ...two.episodes[0]!, id: `ep0${i + 1}`, title: `Part ${i + 1}`, status: i === 0 ? ('done' as const) : ('pending' as const), stage: undefined }));
  await writeProgress(two, s.jobsDir);
  const cont = (body: object) => s.post('/api/test-part/continue', { videoId: ID, ...body });
  assert.equal((await cont({})).status, 409);
  await writeProgress({ ...two, testPart: 'waiting' }, s.jobsDir);
  assert.equal((await cont({ options: opts((o) => (o.episodes = { minMin: 3, maxMin: 5, minRestMin: 1.5 })) })).status, 400);
  const look = opts((o) => (o.subtitles.hide = 'blur'));
  const r400 = await (await cont({ options: look })).json();
  assert.match(r400.error, /redoPart1/);
  assert.equal(readP(s.jobsDir, ID).testPart, 'waiting');

  const out = path.join(s.jobsDir, ID, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(path.join(s.jobsDir, ID, 'work', 'ep01'), { recursive: true });
  const ok = await (await cont({ options: look, redoPart1: true })).json();
  assert.deepEqual([ok.ok, ok.redo, ok.changed], [true, true, ['subtitles']]);
  const p = readP(s.jobsDir, ID);
  assert.deepEqual([p.testPart, p.options.subtitles.hide, p.episodes[0].status], ['approved', 'blur', 'pending']);
  assert.equal(fs.existsSync(out), false);
  assert.equal(fs.existsSync(path.join(s.jobsDir, ID, 'work', 'ep01')), true);
  assert.deepEqual(s.started.at(-1), ['run-job', ID]);
  assert.equal((await cont({})).status, 409);
  s.app.server.close();

  const t = await boot();
  await writeProgress({ ...two, testPart: 'waiting' }, t.jobsDir);
  const same = await (await t.post('/api/test-part/continue', { videoId: ID, options: opts() })).json();
  assert.deepEqual([same.ok, same.redo, same.changed], [true, false, []]);
  assert.equal(readP(t.jobsDir, ID).episodes[0].status, 'done');
  t.app.server.close();
});

test('continue with an unfinished Part 1 and changed options always makes Part 1 again (nothing to keep)', async () => {
  const s = await boot();
  const two = sample();
  two.episodes = [0, 1].map((i) => ({ ...two.episodes[0]!, id: `ep0${i + 1}`, title: `Part ${i + 1}`, status: i === 0 ? ('running' as const) : ('pending' as const), stage: i === 0 ? 'trans' : undefined }));
  await writeProgress({ ...two, testPart: 'waiting' }, s.jobsDir);
  const work = path.join(s.jobsDir, ID, 'work', 'ep01');
  fs.mkdirSync(work, { recursive: true });
  const voice = opts((o) => (o.voice.role = o.voice.role === 'km-KH-PisethNeural' ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural'));
  const r = await (await s.post('/api/test-part/continue', { videoId: ID, options: voice, redoPart1: false })).json();
  assert.deepEqual([r.ok, r.redo, r.changed], [true, true, ['voice']]);
  const p = readP(s.jobsDir, ID);
  assert.equal(p.episodes[0].status, 'pending');
  assert.equal(p.testPart, 'waiting');
  assert.equal(fs.existsSync(work), false);
  assert.ok(fs.readdirSync(path.join(s.jobsDir, ID, 'work')).some((f) => f.startsWith('ep01.before-')));
  s.app.server.close();

  const t = await boot();
  await writeProgress({ ...two, testPart: 'waiting' }, t.jobsDir);
  const look = await (await t.post('/api/test-part/continue', { videoId: ID, options: opts((o) => (o.subtitles.hide = 'blur')) })).json();
  assert.deepEqual([look.ok, look.redo], [true, true]);
  t.app.server.close();
});

test('Stop Part 1 stops the test run without pausing the queue; the row waits as test-part, Part 1 pending', async () => {
  const s = await boot({ killEnds: true });
  const two = sample();
  two.episodes = [0, 1].map((i) => ({ ...two.episodes[0]!, id: `ep0${i + 1}`, title: `Part ${i + 1}`, status: 'pending' as const, stage: undefined }));
  await writeProgress({ ...two, testPart: 'waiting' }, s.jobsDir);
  const stop = () => s.post('/api/test-part/stop', { videoId: ID });
  assert.equal((await stop()).status, 409);
  await s.post('/api/resume', { videoId: ID });
  assert.equal(s.started.length, 1);
  const p1 = readP(s.jobsDir, ID);
  p1.episodes[0].status = 'running';
  await writeProgress(p1, s.jobsDir);
  assert.equal((await stop()).status, 200);
  const job = await (await fetch(s.base + '/api/job')).json();
  assert.deepEqual([job.running, job.queue.paused, job.queue.items[0].status], [false, false, 'test-part']);
  assert.deepEqual(readP(s.jobsDir, ID).episodes.map((e: { status: string }) => e.status), ['pending', 'pending']);
  s.app.server.close();

  const t = await boot({ killEnds: true });
  await writeProgress(two, t.jobsDir);
  await t.post('/api/resume', { videoId: ID });
  assert.equal((await t.post('/api/test-part/stop', { videoId: ID })).status, 409);
  t.app.server.close();
});

test('find-text also returns the blur strength; blur-strength measures a strip moved by hand', async () => {
  const seen: unknown[] = [];
  const s = await boot({
    findText: async () => ({ band: { top: 0.8, height: 0.06 }, frames: 9 }),
    blurStrength: async (_src, band) => (seen.push(band), { strength: 0.2, tooStrong: false }),
  });
  await writeProgress({ ...sample('done'), videoId: LOCAL }, s.jobsDir);
  fs.writeFileSync(path.join(s.jobsDir, LOCAL, 'source.mp4'), 'source');
  assert.deepEqual(await (await s.post('/api/find-text', { videoId: LOCAL })).json(), { ok: true, band: { top: 0.8, height: 0.06 }, frames: 9, blurStrength: 0.2, tooStrong: false });
  assert.deepEqual(await (await s.post('/api/blur-strength', { videoId: LOCAL, band: { top: 0.7, height: 0.1 } })).json(), { ok: true, blurStrength: 0.2, tooStrong: false });
  assert.deepEqual(seen, [{ top: 0.8, height: 0.06 }, { top: 0.7, height: 0.1 }]);
  assert.equal((await s.post('/api/blur-strength', { videoId: LOCAL, band: { top: 0.99, height: 0.1 } })).status, 400);
  s.app.server.close();
});

test('with a crop, find-text answers on the cropped picture and measures the strength there', async () => {
  const seen: unknown[] = [];
  const s = await boot({
    findText: async () => ({ band: { top: 0.611, height: 0.04 }, frames: 9 }),
    blurStrength: async (_src, band, _d, crop) => (seen.push([band, crop]), { strength: 0.2, tooStrong: false }),
  });
  await writeProgress({ ...sample('done'), videoId: LOCAL }, s.jobsDir);
  fs.writeFileSync(path.join(s.jobsDir, LOCAL, 'source.mp4'), 'source');
  const crop = { x: 0, y: 0.342, w: 1, h: 0.317 };
  const r = await (await s.post('/api/find-text', { videoId: LOCAL, crop })).json();
  assert.ok(Math.abs(r.band.top - 0.849) < 0.001 && Math.abs(r.band.height - 0.126) < 0.001, JSON.stringify(r.band));
  assert.deepEqual(seen[0], [r.band, crop]);
  await s.post('/api/blur-strength', { videoId: LOCAL, band: { top: 0.8, height: 0.1 }, crop });
  assert.deepEqual(seen[1], [{ top: 0.8, height: 0.1 }, crop]);
  const above = await (await s.post('/api/find-text', { videoId: LOCAL, crop: { x: 0, y: 0.7, w: 1, h: 0.3 } })).json();
  assert.equal(above.ok, false);
  assert.match(above.error, /outside the picture box/);
  assert.equal(above.outside, true);
  assert.equal(seen.length, 2);
  assert.equal((await s.post('/api/find-text', { videoId: LOCAL, crop: { x: 0, y: 0, w: 0.1, h: 1 } })).status, 400);
  assert.equal((await s.post('/api/blur-strength', { videoId: LOCAL, band: { top: 0.8, height: 0.1 }, crop: 5 })).status, 400);
  s.app.server.close();
});

test('upload with testPart=1 and start-loaded with testPart write testPart waiting', async () => {
  const s = await boot({ locked: true });
  const a = await (await put(s.base, 'name=film.mp4&mode=cut&testPart=1', fs.readFileSync(CLIP))).json();
  assert.equal(readP(s.jobsDir, a.videoId).testPart, 'waiting');
  s.app.server.close();
  const t = await boot({ locked: true });
  const l = await (await put(t.base, 'name=film.mp4&mode=cut&load=1', fs.readFileSync(CLIP))).json();
  await t.post('/api/start-loaded', { videoId: l.videoId, options: opts(), testPart: true });
  assert.equal(readP(t.jobsDir, l.videoId).testPart, 'waiting');
  t.app.server.close();
});

test('a movie in one part never stops for a Part 1 check, whoever asks', async () => {
  const one = opts((o) => { o.episodes.onePart = true; });
  const s = await boot();
  try {
    await s.post('/api/start', { url: URL, options: one, testPart: true });
    assert.ok(!s.started[0]!.includes('--test-part'));
  } finally { s.app.server.close(); }
  const t = await boot({ locked: true });
  try {
    const a = await (await put(t.base, 'name=film.mp4&mode=single&testPart=1', fs.readFileSync(CLIP))).json();
    assert.equal(readP(t.jobsDir, a.videoId).testPart, undefined);
  } finally { t.app.server.close(); }
  const u = await boot({ locked: true });
  try {
    const l = await (await put(u.base, 'name=film.mp4&mode=cut&load=1', fs.readFileSync(CLIP))).json();
    await u.post('/api/start-loaded', { videoId: l.videoId, options: one, testPart: true });
    assert.equal(readP(u.jobsDir, l.videoId).testPart, undefined);
  } finally { u.app.server.close(); }
});

test('run-next while a movie runs asks it to yield after its part, then the pick starts; hold skips; ?videoId shows that movie', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  await s.post('/api/start', { url: yt(ID3), options: opts() });
  await s.post('/api/start', { url: URL, options: opts() });
  const items = (await (await fetch(s.base + '/api/job')).json()).queue.items;
  const [run, mid, last] = items as { id: string }[];
  fs.mkdirSync(path.join(s.jobsDir, ID2), { recursive: true });
  assert.equal((await s.post('/api/queue/hold', { id: run!.id, held: true })).status, 400); // Running: cannot be switched off
  assert.equal((await s.post('/api/queue/hold', { id: mid!.id, held: true })).status, 200);
  assert.equal((await s.post('/api/queue/run-next', { id: last!.id })).status, 200);
  assert.equal(fs.existsSync(path.join(s.jobsDir, ID2, 'yield')), true);
  let q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual(q.items.map((i: { held?: boolean; next?: boolean }) => [!!i.held, !!i.next]), [[false, false], [true, false], [false, true]]);
  s.finish({ code: YIELD_EXIT, tail: [] });
  await tick();
  q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual(q.items.map((i: { status: string }) => i.status), ['interrupted', 'waiting', 'running']);
  assert.equal(q.paused, false);
  assert.equal(s.started.at(-1)![1], URL);
  assert.equal(s.notes.length, 0);
  await writeProgress({ ...sample(), videoId: ID3, url: yt(ID3), title: 'Third' }, s.jobsDir);
  const v = await (await fetch(`${s.base}/api/job?videoId=${ID3}`)).json();
  assert.deepEqual([v.videoId, v.progress.title, v.running], [ID3, 'Third', true]);
  assert.equal((await fetch(`${s.base}/api/job?videoId=../x`)).status, 404);
  s.app.server.close();
});

test('run-next while idle starts the pick now, before a stopped movie, and un-pauses', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  await s.post('/api/queue/pause', {});
  s.finish({ code: 130, tail: [] });
  await tick();
  await s.post('/api/start', { url: yt(ID3), options: opts() });
  let q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual([q.paused, q.items.map((i: { status: string }) => i.status)], [true, ['interrupted', 'waiting']]);
  assert.equal((await s.post('/api/queue/run-next', { id: q.items[1].id })).status, 200);
  q = (await (await fetch(s.base + '/api/job')).json()).queue;
  assert.deepEqual([q.paused, q.items.map((i: { status: string }) => i.status)], [false, ['interrupted', 'running']]);
  assert.equal(s.started.at(-1)![1], yt(ID3));
  s.app.server.close();
});

test('models list marks downloaded ones; proxy saves alone, keeps notify, and refuses a bad address', async () => {
  const s = await boot();
  fs.mkdirSync(path.join(s.jobsDir, 'models', 'models--Systran--faster-whisper-tiny'), { recursive: true });
  fs.writeFileSync(path.join(s.jobsDir, 'models', 'models--Systran--faster-whisper-tiny', 'model.bin'), '');
  const m = (await (await fetch(s.base + '/api/models')).json()).models;
  const fw = Object.fromEntries(m['faster-whisper'].map((x: { name: string; downloaded: boolean }) => [x.name, x.downloaded]));
  assert.equal(fw.tiny, true);
  assert.equal(fw['large-v3-turbo'], false);
  assert.deepEqual(m['gemini-asr'], [{ name: 'gemini-3.5-transcribe', downloaded: null }]);

  assert.equal((await send(s, 'PUT', '/api/ui-settings', { notify: false })).status, 200);
  assert.equal((await send(s, 'PUT', '/api/ui-settings', { proxy: 'http://127.0.0.1:7890' })).status, 200);
  const ui = await (await fetch(s.base + '/api/ui-settings')).json();
  assert.deepEqual([ui.notify, ui.proxy], [false, 'http://127.0.0.1:7890']);
  assert.equal((await send(s, 'PUT', '/api/ui-settings', { proxy: 'http://bad' })).status, 400);
  assert.equal((await (await fetch(s.base + '/api/ui-settings')).json()).proxy, 'http://127.0.0.1:7890');
  s.app.server.close();
});

test('an English part: lines are edited in en.srt, re-burn reads en.srt with English lines, Regenerate is refused, en.srt is served', async () => {
  const burns: { srt: string; language: Look['language'] }[] = [];
  const s = await boot({
    burn: async (_i, srt, o, look) => {
      burns.push({ srt, language: look.language });
      fs.writeFileSync(`${o}.part.mp4`, `burned ${fs.readFileSync(srt, 'utf8')}`);
      fs.renameSync(`${o}.part.mp4`, o);
    },
  });
  const p = sample('done');
  p.options.target = { language: 'en' };
  p.options.voice.role = 'en-US-AvaNeural';
  await writeProgress(p, s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  const srt = (t: string) => `1\n00:00:01,000 --> 00:00:02,000\n${t}\n`;
  for (const f of [path.join(out, 'en.srt'), path.join(work, 'en.srt')]) fs.writeFileSync(f, srt('Old line'));
  fs.writeFileSync(path.join(out, 'source.srt'), srt('旧'));
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'old video');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed, no subtitles');
  const put = (body: unknown) => fetch(`${s.base}/api/srt`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const cues = (await (await fetch(`${s.base}/api/srt?videoId=${ID}&ep=ep01`)).json()).cues;
  assert.deepEqual(cues, [{ n: 1, start: 1000, end: 2000, zh: '旧', km: 'Old line' }]);
  assert.equal((await put({ videoId: ID, ep: 'ep01', cues: [{ ...cues[0], km: 'New line' }] })).status, 200);
  assert.equal(fs.readFileSync(path.join(out, 'en.srt'), 'utf8'), srt('New line'));
  assert.equal(fs.readFileSync(path.join(work, 'en.srt'), 'utf8'), srt('New line'));
  assert.equal(fs.existsSync(path.join(out, 'km.srt')), false);

  assert.equal((await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).status, 200);
  assert.deepEqual(burns.at(-1), { srt: path.join(out, 'en.srt'), language: 'en' });
  assert.match(fs.readFileSync(path.join(out, 'ep01.mp4'), 'utf8'), /New line/);

  // Regenerate writes Khmer (its prompt, style and glossary are Khmer): refused for an English movie.
  const regen = await s.post('/api/retranslate', { videoId: ID, ep: 'ep01', n: 1, engine: 'deepseek' });
  assert.equal(regen.status, 400);
  assert.match((await regen.json()).error, /only for Khmer/);

  const get = (u: string) => fetch(`${s.base}${u}`);
  assert.equal((await get(`/files/${ID}/ep01/en.srt`)).status, 200);
  assert.equal((await get(`/files/${ID}/ep01/en.m4a`)).status, 404);
  s.app.server.close();
});

test('start accepts English options exactly as sent and refuses a Khmer voice for an English movie', async () => {
  const s = await boot();
  try {
    const en = opts((o) => {
      o.target = { language: 'en' };
      o.voice.role = 'en-US-AvaNeural';
    });
    assert.equal((await s.post('/api/start', { url: URL, options: en })).status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(s.started[0]![3]!, 'utf8')), en);
    const bad = opts((o) => (o.target = { language: 'en' }));
    const r = await s.post('/api/start', { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', options: bad });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /voice\.role/);
    assert.equal(s.started.length, 1);
  } finally {
    s.app.server.close();
  }
});

test('retranslate checks maxLength before it does anything', async () => {
  const s = await boot();
  try {
    for (const maxLength of [3, 401, 12.5, '20']) {
      const r = await s.post('/api/retranslate', { videoId: ID, ep: 'ep01', n: 1, engine: 'deepseek', maxLength });
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, /maxLength/);
    }
  } finally {
    s.app.server.close();
  }
});

test('sub-preview takes template=, checked before ffmpeg runs; a real frame with a template differs from Classic', { skip: !hasFfmpeg }, async () => {
  const s = await boot();
  await finishedJob(s.jobsDir);
  const src = path.join(s.jobsDir, LOCAL, 'source.mp4');
  assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=360x640:d=2', '-pix_fmt', 'yuv420p', src]).status, 0);
  await writeProgress({ ...sample('done'), videoId: LOCAL, durationSec: 2 }, s.jobsDir);
  const get = async (x: string) => fetch(`${s.base}/api/sub-preview?videoId=${LOCAL}&position=bottom&at=1${x}`);
  assert.equal((await get('&style=outline&template=nope')).status, 400);
  assert.equal((await get('&style=box&template=neon')).status, 400);
  const classic = Buffer.from(await (await get('&style=outline')).arrayBuffer());
  const neon = await get('&style=outline&template=neon');
  assert.equal(neon.status, 200);
  assert.ok(!classic.equals(Buffer.from(await neon.arrayBuffer())));
  s.app.server.close();
});

test('template-sample makes each tile once, then serves it from jobs/.cache; unknown id or lang is 400', async () => {
  const made: string[] = [];
  const s = await boot({ sample: async (ass, out) => { made.push(ass); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, 0xd9])); } });
  const get = (x: string) => fetch(`${s.base}/api/template-sample?${x}`);
  const a = await get('id=pop&lang=km');
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('content-type'), 'image/jpeg');
  assert.equal(made.length, 1);
  assert.match(made[0]!, /&H0000DDFF/);
  await (await get('id=pop&lang=km')).arrayBuffer();
  assert.equal(made.length, 1);
  await (await get('id=pop&lang=en')).arrayBuffer();
  assert.equal(made.length, 2);
  assert.match(made[1]!, /Hello! I am here/);
  await (await get('id=darkBox&lang=en')).arrayBuffer();
  assert.match(made[2]!, /Style: Default,Kantumruy Pro,\d+,[^,]+,[^,]+,[^,]+,0,3,/);
  assert.match(made[2]!, /Hello! I am here/);
  assert.ok(fs.readdirSync(path.join(s.jobsDir, '.cache', 'template-samples')).length === 3);
  assert.equal((await get('id=nope&lang=km')).status, 400);
  assert.equal((await get('id=pop&lang=fr')).status, 400);
  assert.equal((await get('id=pop&lang=km&font=noto')).status, 200);
  assert.equal(made.length, 3);
  s.app.server.close();
});

test('a job started with a template hands it on in its options file; Classic leaves no template key', async () => {
  const s = await boot();
  await s.post('/api/start', { url: yt(ID), options: opts((o) => { o.subtitles.template = 'gold'; }) });
  assert.equal(s.started.length, 1);
  const gold = JSON.parse(fs.readFileSync(s.started[0]![3]!, 'utf8')).subtitles;
  assert.equal(gold.template, 'gold');
  assert.equal(gold.style, 'outline');
  s.finish({ code: 0, tail: [] });
  await tick();
  await s.post('/api/start', { url: yt(ID2), options: opts() });
  assert.equal(s.started.length, 2);
  assert.ok(!('template' in JSON.parse(fs.readFileSync(s.started[1]![3]!, 'utf8')).subtitles));
  s.finish({ code: 0, tail: [] });
  await tick();
  s.app.server.close();
});

test('template-sample with the real renderer makes a 360x120 JPEG in a fresh jobs/.cache and serves it', { skip: !hasFfmpeg }, async () => {
  const s = await boot();
  const r = await fetch(`${s.base}/api/template-sample?id=neon&lang=km`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xd8]);
  const [file] = fs.readdirSync(path.join(s.jobsDir, '.cache', 'template-samples'));
  assert.match(file!, /^neon-km-[0-9a-f]{12}\.jpg$/);
  assert.deepEqual(await probeSize(path.join(s.jobsDir, '.cache', 'template-samples', file!)), { width: 360, height: 120 });
  s.app.server.close();
});

test('a fresh install with no jobs/ folder: the server makes it, GET /api/disk and the history answer 200', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-fresh-'));
  const jobsDir = path.join(root, 'jobs');
  assert.equal(fs.existsSync(jobsDir), false);
  const app = createApp({ jobsDir, notifySend: async () => 0, uiSettingsFile: path.join(root, 'ui.json'), settingsFile: path.join(root, 'settings.json'), presetsFile: path.join(root, 'presets.json'), keysFile: path.join(root, 'keys.json'), glossaryFile: path.join(root, 'g.txt'), modelsDir: path.join(root, 'models'), lockHolder: () => null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  assert.equal(fs.existsSync(jobsDir), true);
  const disk = await fetch(`${base}/api/disk`);
  assert.equal(disk.status, 200);
  assert.equal((await disk.json()).ok, true);
  assert.equal((await fetch(`${base}/api/history`)).status, 200);
  app.server.close();
});

test('a settings file that cannot be written: Start and start-loaded change nothing (start-loaded can be retried); an upload still queues', async () => {
  const s = await boot();
  const settings = path.join(s.jobsDir, 'settings.json');
  const loaded = await (await put(s.base, 'name=film.mp4&mode=cut&load=1', fs.readFileSync(CLIP))).json();
  fs.mkdirSync(settings); // A directory: the atomic write's rename fails
  const st = await s.post('/api/start', { url: URL, options: opts() });
  assert.equal(st.ok, false);
  assert.equal((await (await fetch(s.base + '/api/job')).json()).queue.items.length, 0);
  assert.equal((await s.post('/api/start-loaded', { videoId: loaded.videoId, options: SHORT_AUTO })).ok, false);
  assert.equal(readP(s.jobsDir, loaded.videoId).loaded, true);
  assert.deepEqual(s.started, []);
  const up = await (await put(s.base, 'name=other.mp4&mode=single', Buffer.concat([fs.readFileSync(CLIP), Buffer.from([0])]))).json();
  assert.deepEqual([up.ok, up.started], [true, true]);
  fs.rmdirSync(settings);
  s.finish({ code: 0, tail: [] });
  assert.equal((await s.post('/api/start-loaded', { videoId: loaded.videoId, options: SHORT_AUTO })).status, 200);
  s.app.server.close();
});

test('clips: checks the request, needs a finished part, makes the clips and clips.json, serves them', async () => {
  const pick = { clips: [{ part: 'ep01', from: 1, to: 9, reason: 'a story' }] };
  const s = await boot({ fetch: (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(pick) } }] }))) as unknown as typeof fetch });
  fs.writeFileSync(path.join(s.jobsDir, 'keys.json'), JSON.stringify({ deepseek: { key: 'test', savedAt: '2026-10-30T00:00:00.000Z' } }));
  const clips = (body: Record<string, unknown>) => s.post('/api/clips', { videoId: ID, count: 1, length: 'auto', cta: 'មើលរឿងពេញនៅលើ YouTube', hook: false, ...body });

  await writeProgress(sample('running'), s.jobsDir);
  assert.equal((await clips({})).status, 409);
  await writeProgress(sample('done'), s.jobsDir);
  assert.equal((await clips({ count: 6 })).status, 400);
  assert.equal((await clips({ length: '45' })).status, 400);
  assert.equal((await clips({ cta: 7 })).status, 400);
  assert.equal((await clips({ hook: 'yes' })).status, 400);
  assert.equal((await clips({ length: '30' })).status, 400, 'short lengths are gone (owner, 2026-10-30)');
  assert.equal((await clips({})).status, 409);

  const out = path.join(s.jobsDir, ID, 'out', 'ep01');
  fs.mkdirSync(out, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:d=80:r=25', '-f', 'lavfi', '-i', 'sine=d=80', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(out, 'ep01.mp4')]);
  const ts = (sec: number) => `00:${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')},000`;
  const srt = Array.from({ length: 9 }, (_, i) => `${i + 1}\n${ts(i * 8 + 1)} --> ${ts(i * 8 + 5)}\nខ្មែរ${i + 1}\n`).join('\n');
  fs.writeFileSync(path.join(out, 'km.srt'), srt);
  fs.writeFileSync(path.join(out, 'source.srt'), srt);

  assert.deepEqual(await (await fetch(`${s.base}/api/clips?videoId=${ID}`)).json(), { ok: true, set: null });
  const r = await clips({});
  assert.equal(r.status, 200);
  const { set } = (await r.json()) as { set: { clips: { n: number; ep: string; file: string; hook: string }[] } };
  assert.deepEqual(set.clips.map((c) => [c.n, c.ep, c.file]), [[1, 'ep01', 'ep01_clip1.mp4']]);
  assert.ok(fs.existsSync(path.join(s.jobsDir, ID, 'clips.json')));
  assert.deepEqual((await (await fetch(`${s.base}/api/clips?videoId=${ID}`)).json()).set, set);
  assert.equal((await fetch(`${s.base}/api/clips?videoId=../x`)).status, 404);

  const file = await fetch(`${s.base}/files/${ID}/ep01/ep01_clip1.mp4`);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition') ?? '', /Film - Clip 1\.mp4/);
  await file.arrayBuffer();
  assert.equal((await fetch(`${s.base}/files/${ID}/ep01/ep02_clip1.mp4`)).status, 404);
  assert.equal((await fetch(`${s.base}/files/${ID}/ep01/ep01_clip6.mp4`)).status, 404);

  const ed = await (await fetch(`${s.base}/api/clip?videoId=${ID}&n=1`)).json();
  assert.equal(ed.video, 'ep01.mp4');
  assert.equal(ed.lines.length, 9);
  assert.deepEqual(ed.lines[0], { n: 1, start: 1, end: 5, text: 'ខ្មែរ1' });
  assert.ok(Math.abs(ed.durationSec - 80) < 0.2);
  assert.equal((await fetch(`${s.base}/api/clip?videoId=${ID}&n=4`)).status, 404);
  const edit = (body: Record<string, unknown>) => s.post('/api/clips/edit', { videoId: ID, n: 1, start: 16.8, end: 45.3, ...body });
  assert.equal((await edit({ n: 4 })).status, 404);
  assert.equal((await edit({ end: 20 })).status, 400);
  const er = await edit({});
  assert.equal(er.status, 200);
  assert.deepEqual(((await er.json()).set.clips[0] as { start: number; end: number }).end, 45.3);
  s.app.server.close();
});

test('music moods: GET measures new tracks once, PUT sets the owner\'s tags, bad tags are refused', async () => {
  const musicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-music-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=12', '-c:a', 'libmp3lame', path.join(musicDir, 'Tone.mp3')]);
  fs.writeFileSync(path.join(musicDir, 'tracks.json'), JSON.stringify({ free: ['Tone.mp3'], popular: [] }));
  const s = await boot({ musicDir });
  const first = await (await fetch(`${s.base}/api/music`)).json();
  assert.deepEqual(first.files, ['Tone.mp3']);
  assert.equal(first.measured, 1);
  assert.equal(first.moods['Tone.mp3'].moods.length >= 1, true);
  assert.equal((await (await fetch(`${s.base}/api/music`)).json()).measured, 0, 'measured once');
  const put = (body: unknown) => fetch(`${s.base}/api/music/moods`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const r = await put({ file: 'Tone.mp3', moods: ['sad', 'calm'] });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).moods['Tone.mp3'], { moods: ['sad', 'calm'], by: 'owner' });
  assert.deepEqual((await (await fetch(`${s.base}/api/music`)).json()).moods['Tone.mp3'].moods, ['sad', 'calm']);
  assert.equal((await put({ file: 'Tone.mp3', moods: ['angry'] })).status, 400);
  assert.equal((await put({ file: '../x.mp3', moods: ['sad'] })).status, 400);
  s.app.server.close();
});

test('music fetch: downloads for moods with fewer than 2 free tracks, bad moods are refused', async () => {
  const musicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-fetch-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-fetch-mp3-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=330:d=65', '-b:a', '32k', '-c:a', 'libmp3lame', path.join(tmp, 'x.mp3')]);
  const song = fs.readFileSync(path.join(tmp, 'x.mp3'));
  const net = (async (u: string) => {
    const url = String(u);
    if (url.endsWith('pieces.json')) return new Response(JSON.stringify([{ title: 'Song sad', filename: 'Song sad.mp3', length: '00:01:05', feel: 'Somber', isrc: 'sad' }]));
    return new Response(new Uint8Array(song));
  }) as unknown as typeof fetch;
  const s = await boot({ musicDir, fetch: net });
  assert.equal((await s.post('/api/music/fetch', { moods: ['angry'] })).status, 400);
  const r = await s.post('/api/music/fetch', { moods: ['sad'] });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(body.added, ['Song sad - Kevin MacLeod (CC BY).mp3']);
  assert.deepEqual(body.files, ['Song sad - Kevin MacLeod (CC BY).mp3']);
  assert.ok(body.free.includes('Song sad - Kevin MacLeod (CC BY).mp3'), 'a download counts as safe to post');
  assert.equal(body.downloaded['Song sad - Kevin MacLeod (CC BY).mp3'].license, 'by');
  assert.ok(body.moods['Song sad - Kevin MacLeod (CC BY).mp3'].moods.length >= 1, 'measured right away');
  const all = await (await s.post('/api/music/fetch', {})).json();
  assert.equal(all.asked.length >= 6, true, 'every mood short of 2 free tracks is searched');
  s.app.server.close();
});

test('copy-progress: a speed copy reports ffmpeg\'s progress while it is made, then nothing', async () => {
  let release = () => {};
  const s = await boot({
    speedUp: async (_i, out, _speed, onProgress) => {
      onProgress?.(0.4);
      await new Promise<void>((r) => (release = r));
      fs.writeFileSync(out, 'fast');
    },
  });
  await finishedJob(s.jobsDir);
  const progress = async () => (await (await fetch(`${s.base}/api/copy-progress?videoId=${LOCAL}&ep=ep01&speed=1.25`)).json()) as { making: boolean; done: number | null };
  assert.deepEqual(await progress(), { ok: true, making: false, done: null });
  const head = fetch(`${s.base}/files/${LOCAL}/ep01/ep01_1.25x.mp4`, { method: 'HEAD' });
  while ((await progress()).done === null) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(await progress(), { ok: true, making: true, done: 0.4 });
  release();
  assert.equal((await head).status, 200);
  assert.deepEqual(await progress(), { ok: true, making: false, done: null });
  assert.equal((await fetch(`${s.base}/api/copy-progress?videoId=${LOCAL}&ep=ep01&speed=9`)).status, 400);
  s.app.server.close();
});

test('saved links (unit 100): add skips bad and repeated links, a started movie drops off, remove', async () => {
  const s = await boot();
  const add = await (await s.post('/api/saved/add', { links: ['https://youtu.be/aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb', 'https://youtu.be/aaaaaaaaaaa', 'nope'] })).json();
  assert.deepEqual(add.links.map((l: { videoId: string }) => l.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  assert.deepEqual(add.skipped.map((x: { why: string }) => x.why.slice(0, 7)), ['already', 'not a U']);
  fs.mkdirSync(path.join(s.jobsDir, 'aaaaaaaaaaa'));
  fs.writeFileSync(path.join(s.jobsDir, 'aaaaaaaaaaa', 'progress.json'), '{}');
  const got = await (await fetch(s.base + '/api/saved')).json();
  assert.deepEqual(got.links.map((l: { videoId: string }) => l.videoId), ['bbbbbbbbbbb']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.jobsDir, 'saved.json'), 'utf8')).length, 1);
  const again = await (await s.post('/api/saved/add', { links: ['https://www.youtube.com/watch?v=aaaaaaaaaaa'] })).json();
  assert.equal(again.skipped[0].why, 'already in Library');
  // A link whose video is already downloaded (e.g. a Set up preview) says so; the flag is never written to
  // saved.json.
  assert.equal(got.links[0].downloaded, false);
  fs.mkdirSync(path.join(s.jobsDir, 'bbbbbbbbbbb'));
  fs.writeFileSync(path.join(s.jobsDir, 'bbbbbbbbbbb', 'source.mp4'), '');
  assert.equal((await (await fetch(s.base + '/api/saved')).json()).links[0].downloaded, true);
  assert.equal('downloaded' in JSON.parse(fs.readFileSync(path.join(s.jobsDir, 'saved.json'), 'utf8'))[0], false);
  const rm = await (await s.post('/api/saved/remove', { videoId: 'bbbbbbbbbbb' })).json();
  assert.deepEqual(rm.links, []);
  assert.equal((await s.post('/api/saved/add', { links: 'x' })).status, 400);
  s.app.server.close();
});

test('check-audio serves the kept background and Chinese voice, with Range; 404 without them', async () => {
  const s = await boot();
  const dir = path.join(s.jobsDir, ID, 'out', 'ep01');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'check-bg.m4a'), '0123456789');
  fs.writeFileSync(path.join(dir, 'check-zh.m4a'), 'voice');
  const get = (q: string, headers: Record<string, string> = {}) => fetch(`${s.base}/api/check-audio?${q}`, { headers });

  const part = await get(`videoId=${ID}&ep=ep01&track=bg`, { Range: 'bytes=2-4' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-type'), 'audio/mp4');
  assert.equal(await part.text(), '234');
  const zh = await get(`videoId=${ID}&ep=ep01&track=zh`);
  assert.equal(zh.status, 200);
  assert.equal(await zh.text(), 'voice');
  assert.equal((await get(`videoId=${ID}&ep=ep02&track=bg`)).status, 404);
  assert.equal((await get(`videoId=${ID}&ep=ep01&track=music`)).status, 404);
  assert.equal((await get(`videoId=${ID}&ep=ep01&track=..%2F..%2Fprogress`)).status, 404);
  assert.equal((await get(`videoId=..%2F..&ep=ep01&track=bg`)).status, 404);
  assert.equal((await get(`videoId=${ID}&ep=..%2Fep01&track=bg`)).status, 400);
  s.app.server.close();
});

test('part-sound: the movie settings and this part\'s changes; only what differs is written; review only', async () => {
  const musicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-music-'));
  fs.writeFileSync(path.join(musicDir, 'a.mp3'), 'x');
  fs.writeFileSync(path.join(musicDir, 'b.mp3'), 'x');
  const s = await boot({ musicDir });
  const p = sample('done');
  p.options.audio = { ...p.options.audio, separateVocals: true, backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.15 } };
  p.episodes[0]!.status = 'review';
  p.episodes.push({ ...p.episodes[0]!, id: 'ep02', status: 'done' });
  await writeProgress(p, s.jobsDir);
  const file = path.join(s.jobsDir, ID, 'out', 'ep01', 'sound.json');
  const get = (ep: string) => fetch(`${s.base}/api/part-sound?videoId=${ID}&ep=${ep}`);
  const put = (ep: string, sound: unknown) => fetch(`${s.base}/api/part-sound`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId: ID, ep, sound }) });

  const first = await (await get('ep01')).json();
  assert.deepEqual([first.movie.backgroundVolume, first.movie.music, first.part], [0.6, { file: 'a.mp3', volume: 0.15 }, null]);
  assert.equal(fs.existsSync(file), false);

  const r = await put('ep01', { backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.3 } });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { music: { file: 'a.mp3', volume: 0.3 } });
  assert.deepEqual((await (await get('ep01')).json()).part, { music: { file: 'a.mp3', volume: 0.3 } });

  assert.equal((await put('ep01', null)).status, 200);
  assert.equal(fs.existsSync(file), false);
  assert.equal((await put('ep01', { backgroundVolume: 0.6 })).status, 200);
  assert.equal(fs.existsSync(file), false);

  assert.equal((await put('ep01', { music: { file: 'c.mp3', volume: 0.2 } })).status, 400);
  assert.equal((await put('ep01', { backgroundVolume: 9 })).status, 400);
  assert.equal((await put('ep02', { loop: false })).status, 409);
  assert.equal((await get('ep02')).status, 409);
  assert.equal((await get('ep09')).status, 404);
  s.app.server.close();
});

test('part-source.mp4 is the part source video, only inside the job folder', async () => {
  const s = await boot();
  const p = sample('done');
  p.episodes[0]!.status = 'review';
  p.episodes.push({ ...p.episodes[0]!, id: 'ep02', file: '../../etc/hosts' });
  await writeProgress(p, s.jobsDir);
  fs.mkdirSync(path.join(s.jobsDir, ID, 'episodes'), { recursive: true });
  fs.writeFileSync(path.join(s.jobsDir, ID, 'episodes', 'ep01.mp4'), 'chinese part');
  const get = (ep: string) => fetch(`${s.base}/files/${ID}/${ep}/part-source.mp4`);
  const ok = await get('ep01');
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'chinese part');
  assert.equal((await get('ep02')).status, 404);
  assert.equal((await get('ep03')).status, 404);
  s.app.server.close();
});

test('reburn with burned subtitles off: no burn, speed copies kept, full subtitle gets the fix', async () => {
  const burns: string[] = [];
  const s = await boot({ burn: async (_i, _srt, o) => { burns.push(o); fs.writeFileSync(o, 'burned'); } });
  const p = sample('done');
  p.options.subtitles.burn = false;
  await writeProgress(p, s.jobsDir);
  const job = path.join(s.jobsDir, ID);
  const [out, work] = [path.join(job, 'out', 'ep01'), path.join(job, 'work', 'ep01')];
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  const cue = (n: number, t: string) => `${n}\n00:00:0${n},000 --> 00:00:0${n},500\n${t}\n`;
  fs.writeFileSync(path.join(out, 'km.srt'), cue(1, 'ថ្មី'));
  fs.writeFileSync(path.join(out, 'km_full.srt'), `${cue(1, 'ចាស់')}\n${cue(2, 'ពីរ')}`);
  fs.writeFileSync(path.join(out, 'ep01.mp4'), 'video');
  fs.writeFileSync(path.join(out, 'ep01_1.25x.mp4'), 'fast');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'dubbed');

  const r = await (await s.post('/api/reburn', { videoId: ID, ep: 'ep01' })).json();
  assert.deepEqual([r.ok, r.trashed, r.burned], [true, 0, false]);
  assert.deepEqual(burns, []);
  assert.equal(fs.readFileSync(path.join(out, 'ep01_1.25x.mp4'), 'utf8'), 'fast');
  const full = fs.readFileSync(path.join(out, 'km_full.srt'), 'utf8');
  assert.match(full, /ថ្មី/);
  assert.match(full, /ពីរ/);
  assert.doesNotMatch(full, /ចាស់/);
  s.app.server.close();
});

test('upload a voice clip, fix the words, tick and save; My voice cannot start without one', async () => {
  const s = await boot();
  const mine = opts((o) => (o.voice.role = 'my-voice'));
  // No clip yet: Start is refused at once
  const refused = await s.post('/api/start', { url: URL, options: mine });
  assert.equal(refused.status, 400);
  assert.match(((await refused.json()) as { error: string }).error, /no saved clip yet/);
  assert.deepEqual(s.started, []);
  assert.deepEqual(await (await fetch(s.base + '/api/voice?lang=km')).json(), { ok: true, saved: null, pending: null });
  const memo = path.join(s.jobsDir, 'memo.m4a');
  const vol = "volume='if(between(t,1,7),1,0)':eval=frame";
  assert.equal((await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=8', '-af', vol, memo])).code, 0);
  const put = (q: string, body: Buffer, headers: Record<string, string> = {}) => fetch(`${s.base}/api/voice?${q}`, { method: 'PUT', headers: { 'Content-Type': 'audio/mp4', ...headers }, body: new Uint8Array(body) });
  assert.equal((await put('lang=km', fs.readFileSync(memo), { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await put('lang=en', fs.readFileSync(memo))).status, 400);
  assert.equal((await put('lang=km&from=5&to=2', fs.readFileSync(memo))).status, 400);
  assert.equal((await put('lang=km', fs.readFileSync(memo), { 'Content-Type': 'text/plain' })).status, 415);
  const bad = await put('lang=km', Buffer.from('not audio'));
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /No sound could be read/);
  const up = (await (await put('lang=km', fs.readFileSync(memo))).json()) as { ok: boolean; pending: { seconds: number; guess: string } };
  assert.equal(up.ok, true);
  assert.equal(up.pending.guess, 'សួស្តី ខ្ញុំ');
  assert.ok(up.pending.seconds > 5.5 && up.pending.seconds < 6.5, String(up.pending.seconds));
  const audio = await fetch(s.base + '/api/voice/audio?lang=km&which=pending');
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.equal((await fetch(s.base + '/api/voice/audio?lang=km&which=saved')).status, 404);
  // Still not saved: Start is still refused
  assert.equal((await s.post('/api/start', { url: URL, options: mine })).status, 400);
  assert.equal((await s.post('/api/voice/save', { lang: 'km', words: 'សួស្តី', mine: false })).status, 400);
  const saved = (await (await s.post('/api/voice/save', { lang: 'km', words: ' សួស្តី  ខ្ញុំ ', mine: true })).json()) as { ok: boolean; words: string; saved: { words: string }; pending: null };
  assert.deepEqual([saved.ok, saved.words, saved.saved.words, saved.pending], [true, 'សួស្តី ខ្ញុំ', 'សួស្តី ខ្ញុំ', null]);
  assert.equal(fs.readFileSync(path.join(s.jobsDir, 'voice', 'km.txt'), 'utf8'), 'សួស្តី ខ្ញុំ\n');
  assert.equal((await fetch(s.base + '/api/voice/audio?lang=km&which=saved')).status, 200);
  const ok = (await (await s.post('/api/start', { url: URL, options: mine })).json()) as { ok: boolean };
  assert.equal(ok.ok, true);
  s.app.server.close();
});
