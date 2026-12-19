import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { readProgress, writeProgress, type Episode, type Progress } from '../core/progress.js';
import { spawnSync } from 'node:child_process';
import { backfill, joinParts, thumbnail, thumbTimes, createRerun, diskUsage, downloadName, findDubbed, history, readPosted, setPosted, libraryName, linkEpisode, moveToTrash, parseSpeed, safeFolderName, scratchFolders, speedCopyFiles, trashSpeedCopies, trashWorkFiles } from './library.js';

test('scratchFolders finds the pyvideotrans scratch folders a movie noted, and nothing outside the tmp root', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-'));
  const tmpTarget = path.join(d, 'tmp');
  const tmp = path.join(d, 'tmp-link');
  const mine = path.join(tmpTarget, '123', 'abc');
  const outside = path.join(d, 'outside');
  const file = path.join(tmpTarget, '123', 'file');
  fs.mkdirSync(tmpTarget, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(file, '');
  // 'junction': a folder link Windows makes without admin rights; the Mac and Linux ignore the type.
  fs.symlinkSync(tmpTarget, tmp, 'junction');
  fs.symlinkSync(outside, path.join(tmpTarget, '123', 'escape'), 'junction');
  for (const ep of ['ep01', 'ep02']) fs.mkdirSync(path.join(d, 'jobs', 'local-aaaaaaaa', 'work', ep), { recursive: true });
  fs.writeFileSync(path.join(d, 'jobs', 'local-aaaaaaaa', 'work', 'ep01', 'scratch.txt'), `${mine}\n${file}\n${path.join(tmpTarget, '123', 'escape')}`);
  fs.writeFileSync(path.join(d, 'jobs', 'local-aaaaaaaa', 'work', 'ep02', 'scratch.txt'), os.homedir());
  assert.deepEqual(scratchFolders('local-aaaaaaaa', path.join(d, 'jobs'), tmp), [fs.realpathSync(mine)]);
  assert.deepEqual(scratchFolders('local-bbbbbbbb', path.join(d, 'jobs'), tmp), []);
  fs.rmSync(d, { recursive: true, force: true });
});

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const ep = (id: string, status: Episode['status']): Episode => ({ id, title: `Part ${Number(id.slice(2))}`, start: 0, end: 60, file: `episodes/${id}.mp4`, status });

async function job(jobsDir: string, videoId: string, title: string, createdAt: string, episodes: Episode[]): Promise<Progress> {
  const p: Progress = { videoId, url: `upload://${title}.mp4`, title, durationSec: 60, createdAt, options: structuredClone(defaultOptions), episodes };
  await writeProgress(p, jobsDir);
  for (const e of episodes.filter((e) => e.status === 'done')) {
    const out = path.join(jobsDir, videoId, 'out', e.id);
    fs.mkdirSync(out, { recursive: true });
    for (const f of [`${e.id}.mp4`, 'km.srt', 'source.srt', 'km.m4a']) fs.writeFileSync(path.join(out, f), f);
  }
  return p;
}

test('safeFolderName removes path and Finder-unsafe characters and keeps at most 80 characters', () => {
  assert.equal(safeFolderName('a/b:c\\d*e?f"g<h>i|j'), 'a b c d e f g h i j');
  assert.equal(safeFolderName('  spaced   out  '), 'spaced out');
  assert.equal(Array.from(safeFolderName('x'.repeat(200))).length, 80);
});

test('safeFolderName: Windows reserved device names get a leading _, the Mac keeps them', () => {
  for (const t of ['CON', 'nul', 'Com1', 'LPT9', 'aux.part', 'prn.']) assert.equal(safeFolderName(t, 'win32'), `_${safeFolderName(t, 'darwin')}`);
  assert.equal(safeFolderName('CON', 'darwin'), 'CON');
  for (const t of ['Console', 'nullity', 'COM10', 'con game']) assert.equal(safeFolderName(t, 'win32'), t);
  assert.equal(safeFolderName('///'), 'Untitled');
  assert.equal(safeFolderName('..'), 'Untitled');
  // Windows refuses a name ending in a dot or a space, also after the 80-character cut.
  assert.equal(safeFolderName('What happened?...  '), 'What happened');
  assert.equal(safeFolderName(`${'x'.repeat(79)}. tail`), 'x'.repeat(79));
});

test('libraryName maps the video, km.srt and speed copies, and nothing else', () => {
  assert.equal(libraryName('ep03', 'ep03.mp4'), 'Part 03.mp4');
  assert.equal(libraryName('ep03', 'km.srt'), 'Part 03.km.srt');
  assert.equal(libraryName('ep03', 'ep03_1.35x.mp4'), 'Part 03 (1.35x).mp4');
  assert.equal(libraryName('ep03', 'source.srt'), null);
  assert.equal(libraryName('ep03', 'km.m4a'), null);
  assert.equal(libraryName('ep03', 'ep03.mp4.ass'), null);
});

test('linkEpisode hard-links into a folder named after the title, chosen once; same title twice gets (2)', async () => {
  const jobsDir = tmp('lib-jobs-');
  const lib = tmp('lib-lib-');
  await job(jobsDir, 'local-aaaaaaaa', 'My: Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done')]);
  await job(jobsDir, 'local-bbbbbbbb', 'My: Film', '2026-10-17T01:00:00.000Z', [ep('ep01', 'done')]);

  assert.deepEqual((await linkEpisode('local-aaaaaaaa', 'ep01', jobsDir, lib)).sort(), ['Part 01.km.srt', 'Part 01.mp4']);
  const src = fs.statSync(path.join(jobsDir, 'local-aaaaaaaa', 'out', 'ep01', 'ep01.mp4'));
  assert.equal(fs.statSync(path.join(lib, 'My Film', 'Part 01.mp4')).ino, src.ino);
  assert.equal((await readProgress('local-aaaaaaaa', jobsDir))!.libraryFolder, 'My Film');

  await linkEpisode('local-bbbbbbbb', 'ep01', jobsDir, lib);
  assert.equal((await readProgress('local-bbbbbbbb', jobsDir))!.libraryFolder, 'My Film (2)');

  // Again: same folder (kept in progress.json), nothing breaks.
  await linkEpisode('local-aaaaaaaa', 'ep01', jobsDir, lib);
  assert.deepEqual(fs.readdirSync(lib).sort(), ['My Film', 'My Film (2)']);
});

test('backfill links every done episode of every job and skips jobs with nothing done', async () => {
  const jobsDir = tmp('lib-jobs-');
  const lib = tmp('lib-lib-');
  await job(jobsDir, 'local-aaaaaaaa', 'A', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done'), ep('ep02', 'failed')]);
  await job(jobsDir, 'local-cccccccc', 'C', '2026-10-17T02:00:00.000Z', [ep('ep01', 'pending')]);
  fs.mkdirSync(path.join(jobsDir, '.uploads'));
  fs.writeFileSync(path.join(jobsDir, 'queue.json'), '{}');
  const r = await backfill(jobsDir, lib);
  assert.deepEqual(r, [{ videoId: 'local-aaaaaaaa', folder: 'A', files: 2 }]);
  assert.deepEqual(fs.readdirSync(path.join(lib, 'A')).sort(), ['Part 01.km.srt', 'Part 01.mp4']);
});

test('history lists jobs newest first with their speed copies, skipping broken folders', async () => {
  const jobsDir = tmp('lib-jobs-');
  await job(jobsDir, 'local-aaaaaaaa', 'Old', '2026-10-16T00:00:00.000Z', [ep('ep01', 'done')]);
  await job(jobsDir, 'local-bbbbbbbb', 'New', '2026-10-17T00:00:00.000Z', [ep('ep01', 'pending')]);
  fs.writeFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'out', 'ep01', 'ep01_1.5x.mp4'), '');
  fs.writeFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'out', 'ep01', 'ep01_1.25x.mp4'), '');
  fs.mkdirSync(path.join(jobsDir, 'local-dddddddd'));
  fs.writeFileSync(path.join(jobsDir, 'local-dddddddd', 'progress.json'), 'not json');
  const h = await history(jobsDir);
  assert.deepEqual(h.map((j) => j.title), ['New', 'Old']);
  assert.deepEqual(h[1]!.episodes[0]!.speeds, [{ speed: '1.25', bytes: 0 }, { speed: '1.5', bytes: 0 }]);
  assert.deepEqual(h[0]!.episodes[0]!.speeds, []);
});

test('moveToTrash moves (never removes), and a taken name gets the time, then a number', () => {
  const trash = tmp('lib-trash-');
  const now = new Date('2026-10-17T10:20:30');
  const names: string[] = [];
  for (let i = 0; i < 3; i++) {
    const d = tmp('lib-src-');
    const from = path.join(d, 'Film');
    fs.mkdirSync(from);
    fs.writeFileSync(path.join(from, 'f'), String(i));
    const [to] = moveToTrash([from, path.join(d, 'missing')], trash, now);
    assert.equal(fs.existsSync(from), false);
    names.push(path.basename(to!));
  }
  assert.deepEqual(names, ['Film', 'Film 10.20.30', 'Film 10.20.30 2']);
  assert.equal(fs.readFileSync(path.join(trash, 'Film 10.20.30 2', 'f'), 'utf8'), '2');
});

test('createRerun makes <id>-r2 then -r3 sharing source.mp4, with new options, and leaves the original alone', async () => {
  const jobsDir = tmp('lib-jobs-');
  const orig = await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done')]);
  fs.writeFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'source.mp4'), 'video');
  const before = fs.readFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'progress.json'), 'utf8');
  const options = structuredClone(defaultOptions);
  options.subtitles.burn = false;

  const r2 = await createRerun('local-aaaaaaaa', options, jobsDir);
  const r3 = await createRerun(r2, options, jobsDir);
  assert.deepEqual([r2, r3], ['local-aaaaaaaa-r2', 'local-aaaaaaaa-r3']);
  const p = (await readProgress(r2, jobsDir))!;
  assert.equal(p.title, 'Film (2)');
  assert.equal((await readProgress(r3, jobsDir))!.title, 'Film (3)');
  assert.deepEqual(p.episodes, []);
  assert.equal(p.options.subtitles.burn, false);
  assert.equal(p.url, orig.url);
  assert.equal(fs.statSync(path.join(jobsDir, r2, 'source.mp4')).ino, fs.statSync(path.join(jobsDir, 'local-aaaaaaaa', 'source.mp4')).ino);
  assert.equal(fs.readFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'progress.json'), 'utf8'), before);
  assert.equal(p.replaces, 'local-aaaaaaaa');
  fs.rmSync(path.join(jobsDir, 'local-aaaaaaaa'), { recursive: true });
  assert.equal((await readProgress(await createRerun(r3, options, jobsDir), jobsDir))!.title, 'Film (4)');
});

test('createRerun never reuses a number that is in the Trash or still named by the schedule', async () => {
  const jobsDir = tmp('lib-jobs-');
  const trashDir = tmp('lib-trash-');
  await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done')]);
  fs.writeFileSync(path.join(jobsDir, 'local-aaaaaaaa', 'source.mp4'), 'video');
  const options = structuredClone(defaultOptions);
  const r2 = await createRerun('local-aaaaaaaa', options, jobsDir, new Date(), trashDir);
  const r3 = await createRerun(r2, options, jobsDir, new Date(), trashDir);
  fs.renameSync(path.join(jobsDir, 'local-aaaaaaaa'), path.join(trashDir, 'local-aaaaaaaa'));
  fs.renameSync(path.join(jobsDir, r2), path.join(trashDir, `${r2} 12.00.01`));
  const r4 = await createRerun(r3, options, jobsDir, new Date(), trashDir);
  assert.equal(r4, 'local-aaaaaaaa-r4');
  assert.equal((await readProgress(r4, jobsDir))!.title, 'Film (4)');
  assert.equal(await createRerun(r4, options, jobsDir, new Date(), trashDir, ['local-aaaaaaaa-r7', 'local-bbbbbbbb-r9']), 'local-aaaaaaaa-r8');
  assert.equal(await createRerun(r4, options, jobsDir, new Date(), path.join(trashDir, 'missing')), 'local-aaaaaaaa-r9');
});

test('createRerun refuses a job without source.mp4', async () => {
  const jobsDir = tmp('lib-jobs-');
  await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', []);
  await assert.rejects(createRerun('local-aaaaaaaa', defaultOptions, jobsDir), /no source video/);
});

test('parseSpeed accepts d.d / d.dd in 0.5-2.0 and normalises to two decimals; everything else is null', () => {
  assert.deepEqual(['1.35', '0.75', '2.00', '1.5', '0.5'].map(parseSpeed), ['1.35', '0.75', '2.00', '1.50', '0.50']);
  for (const bad of ['2.5', '0.4', '1.234', 'abc', '2', '9', '', '1.', '.5', '1.5/../x', '1e0', ' 1.5', '-1.0']) assert.equal(parseSpeed(bad), null, bad);
});

test('downloadName: title + part, speed only when not 1x; a one-part movie is just its title', () => {
  const ep = (id: string, title: string, status = 'done') => ({ id, title, status }) as Episode;
  const cut = { title: 'Love: 1/2', episodes: [ep('ep01', 'Part 1'), ep('ep02', 'Part 2')] };
  assert.equal(downloadName(cut, 'ep01', null), 'Love 1 2 - Part 1.mp4');
  assert.equal(downloadName(cut, 'ep02', '1.25'), 'Love 1 2 - Part 2 (1.25x).mp4');
  assert.equal(downloadName(cut, 'ep02', '1.50'), 'Love 1 2 - Part 2 (1.5x).mp4');
  assert.equal(downloadName(cut, 'ep01', '1.00'), 'Love 1 2 - Part 1.mp4');
  const one = { title: '霸道总裁', episodes: [ep('ep01', 'Part 1'), ep('ep02', 'Part 2', 'cancelled')] };
  assert.equal(downloadName(one, 'ep01', '2.00'), '霸道总裁 (2x).mp4');
});

test('posted (unit 29): tick and untick with a fixed time, refused for a part that is not done, broken file reads as nothing', async () => {
  const jobs = fs.mkdtempSync(path.join(os.tmpdir(), 'posted-'));
  const p: Progress = {
    videoId: 'local-1234abcd', url: 'upload://x.mp4', title: 'X', durationSec: 60, createdAt: '2026-10-17T00:00:00.000Z',
    options: structuredClone(defaultOptions),
    episodes: [
      { id: 'ep01', title: 'Part 1', start: 0, end: 30, file: 'episodes/ep01.mp4', status: 'done' },
      { id: 'ep02', title: 'Part 2', start: 30, end: 60, file: 'episodes/ep02.mp4', status: 'pending' },
    ],
  };
  await writeProgress(p, jobs);
  const now = new Date('2026-10-17T15:04:00.000Z');
  assert.deepEqual(await setPosted(p.videoId, 'ep01', true, jobs, now), { ep01: '2026-10-17T15:04:00.000Z' });
  await assert.rejects(setPosted(p.videoId, 'ep02', true, jobs, now), /not finished/);
  await assert.rejects(setPosted(p.videoId, 'ep09', true, jobs, now), /no such part/);
  assert.equal((await history(jobs))[0]!.episodes[0]!.posted, '2026-10-17T15:04:00.000Z');
  assert.deepEqual(await setPosted(p.videoId, 'ep01', false, jobs, now), {});
  fs.writeFileSync(path.join(jobs, p.videoId, 'posted.json'), '{ broken');
  assert.deepEqual(readPosted(p.videoId, jobs), {});
});

test('findDubbed uses the recorded file, else the one finished mp4 in work/epNN; zero or two is null', async () => {
  const jobsDir = tmp('dub-');
  const p = await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-18T00:00:00.000Z', [ep('ep01', 'done')]);
  const work = path.join(jobsDir, p.videoId, 'work', 'ep01');
  fs.mkdirSync(work, { recursive: true });
  assert.equal(findDubbed(p, 'ep01', jobsDir), null);
  fs.writeFileSync(path.join(work, 'ep01.mp4.part.mp4'), 'x');
  fs.writeFileSync(path.join(work, 'ep01.mp4'), 'x');
  assert.equal(findDubbed(p, 'ep01', jobsDir), path.join(work, 'ep01.mp4'));
  fs.writeFileSync(path.join(work, 'other.mp4'), 'x');
  assert.equal(findDubbed(p, 'ep01', jobsDir), null);
  const recorded = { ...p, episodes: [{ ...p.episodes[0]!, dubbed: 'work/ep01/other.mp4' }] };
  assert.equal(findDubbed(recorded, 'ep01', jobsDir), path.join(work, 'other.mp4'));
  const gone = { ...p, episodes: [{ ...p.episodes[0]!, dubbed: 'work/ep01/missing.mp4' }] };
  assert.equal(findDubbed(gone, 'ep01', jobsDir), null);
});

test('speedCopyFiles lists each speed copy and its library link', async () => {
  const [jobsDir, libraryDir] = [tmp('spd-'), tmp('spd-lib-')];
  await job(jobsDir, 'local-bbbbbbbb', 'Film', '2026-10-18T00:00:00.000Z', [ep('ep01', 'done')]);
  const out = path.join(jobsDir, 'local-bbbbbbbb', 'out', 'ep01');
  fs.writeFileSync(path.join(out, 'ep01_1.25x.mp4'), 'fast');
  await linkEpisode('local-bbbbbbbb', 'ep01', jobsDir, libraryDir);
  const p = (await readProgress('local-bbbbbbbb', jobsDir))!;
  assert.deepEqual(speedCopyFiles(p, 'ep01', jobsDir, libraryDir), [path.join(out, 'ep01_1.25x.mp4'), path.join(libraryDir, 'Film', 'Part 01 (1.25x).mp4')]);
});

const blocks = (f: string) => fs.statSync(f).blocks * 512;

test('diskUsage counts a hard-linked file once and sorts speed copies and work files', async () => {
  const jobsDir = tmp('lib-jobs-');
  const lib = tmp('lib-lib-');
  const p = await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done')]);
  const dir = path.join(jobsDir, p.videoId);
  fs.writeFileSync(path.join(dir, 'out', 'ep01', 'ep01_1.25x.mp4'), 'x'.repeat(10_000));
  fs.writeFileSync(path.join(dir, 'source.mp4'), 'y'.repeat(20_000));
  fs.mkdirSync(path.join(dir, 'episodes'));
  fs.linkSync(path.join(dir, 'source.mp4'), path.join(dir, 'episodes', 'ep01.mp4'));
  await linkEpisode(p.videoId, 'ep01', jobsDir, lib);

  let all = 0;
  const seen = new Set<string>();
  for (const root of [dir, lib]) {
    for (const f of fs.readdirSync(root, { recursive: true }) as string[]) {
      const st = fs.statSync(path.join(root, f));
      if (st.isFile() && !seen.has(`${st.ino}`)) (seen.add(`${st.ino}`), (all += st.blocks * 512));
    }
  }
  const u = await diskUsage(jobsDir, lib);
  assert.equal(u.perMovie[p.videoId]!.bytes, all);
  assert.equal(u.totalBytes, all);
  assert.equal(u.perMovie[p.videoId]!.speedBytes, blocks(path.join(dir, 'out', 'ep01', 'ep01_1.25x.mp4')));
  assert.equal(u.speedCopyBytes, u.perMovie[p.videoId]!.speedBytes);
  assert.equal(u.perMovie[p.videoId]!.workBytes, blocks(path.join(dir, 'source.mp4')));
});

test('trashSpeedCopies moves the copies to the Trash and removes their library links; the part stays', async () => {
  const jobsDir = tmp('lib-jobs-');
  const lib = tmp('lib-lib-');
  const trash = tmp('lib-trash-');
  await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done')]);
  const out = path.join(jobsDir, 'local-aaaaaaaa', 'out', 'ep01');
  fs.writeFileSync(path.join(out, 'ep01_1.25x.mp4'), 'fast');
  await linkEpisode('local-aaaaaaaa', 'ep01', jobsDir, lib);
  assert.equal(fs.existsSync(path.join(lib, 'Film', 'Part 01 (1.25x).mp4')), true);

  const p = (await readProgress('local-aaaaaaaa', jobsDir))!;
  assert.equal(trashSpeedCopies(p, jobsDir, lib, trash).length, 1);
  assert.deepEqual(fs.readdirSync(trash), ['ep01_1.25x.mp4']);
  assert.equal(fs.readFileSync(path.join(trash, 'ep01_1.25x.mp4'), 'utf8'), 'fast');
  assert.deepEqual(fs.readdirSync(path.join(lib, 'Film')).sort(), ['Part 01.km.srt', 'Part 01.mp4']);
  assert.equal(fs.existsSync(path.join(out, 'ep01.mp4')), true);
});

test('trashWorkFiles moves work files as one folder, only when every part is done', async () => {
  const jobsDir = tmp('lib-jobs-');
  const trash = tmp('lib-trash-');
  const p = await job(jobsDir, 'local-aaaaaaaa', 'Film', '2026-10-17T00:00:00.000Z', [ep('ep01', 'done'), ep('ep02', 'pending')]);
  const dir = path.join(jobsDir, p.videoId);
  for (const d of ['work/ep01', 'episodes']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'source.mp4'), 's');
  assert.throws(() => trashWorkFiles(p, jobsDir, trash), /every part must be done/);
  assert.equal(fs.existsSync(path.join(dir, 'source.mp4')), true);

  const done = { ...p, episodes: [ep('ep01', 'done')] };
  assert.equal(trashWorkFiles(done, jobsDir, trash).length, 1);
  assert.deepEqual(fs.readdirSync(trash), ['Film - work files']);
  assert.deepEqual(fs.readdirSync(path.join(trash, 'Film - work files')).sort(), ['episodes', 'source.mp4', 'work']);
  assert.equal(fs.existsSync(path.join(dir, 'out', 'ep01', 'ep01.mp4')), true);
  await assert.rejects(createRerun(p.videoId, structuredClone(defaultOptions), jobsDir), /no source video to render again/);
});

test('history carries testPart and a failed part\'s error, and neither key when absent', async () => {
  const jobsDir = tmp('lib-hist-');
  await job(jobsDir, 'aaaaaaaaaaa', 'A', '2026-10-01T00:00:00Z', [ep('ep01', 'done'), { ...ep('ep02', 'failed'), error: 'dubbing: boom' }]);
  const p = (await readProgress('aaaaaaaaaaa', jobsDir))!;
  await writeProgress({ ...p, testPart: 'waiting' }, jobsDir);
  await job(jobsDir, 'bbbbbbbbbbb', 'B', '2026-10-02T00:00:00Z', [ep('ep01', 'done')]);
  const h = await history(jobsDir);
  const a = h.find((j) => j.videoId === 'aaaaaaaaaaa')!;
  const b = h.find((j) => j.videoId === 'bbbbbbbbbbb')!;
  assert.equal(a.testPart, 'waiting');
  assert.equal(a.episodes[1]!.error, 'dubbing: boom');
  assert.equal('error' in a.episodes[0]!, false);
  assert.equal('testPart' in b, false);
});

test('thumbTimes tries 10% in, then the first frame', () => {
  assert.deepEqual(thumbTimes(100), [10, 0]);
  assert.deepEqual(thumbTimes(0), [0]);
});

test('thumbnail falls back to the first frame when 10% is past the end of the real video', { skip: spawnSync('ffmpeg', ['-version']).error !== undefined }, async () => {
  const jobsDir = tmp('lib-thumb-');
  const p = await job(jobsDir, 'aaaaaaaaaaa', 'A', '2026-10-01T00:00:00Z', [ep('ep01', 'done')]);
  await writeProgress({ ...p, durationSec: 100 }, jobsDir);
  const src = path.join(jobsDir, 'aaaaaaaaaaa', 'source.mp4');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=64x64', '-pix_fmt', 'yuv420p', src]);
  assert.equal(r.status, 0);
  const out = await thumbnail('aaaaaaaaaaa', jobsDir);
  assert.ok(out && fs.existsSync(out));
  assert.equal(fs.existsSync(`${out}.part.jpg`), false);
});

test('joinParts glues the finished parts into one full video and refuses while one is unfinished', async () => {
  const jobsDir = tmp('lib-full-');
  const p = await job(jobsDir, 'fffffffffff', 'Full', '2026-10-01T00:00:00Z', [ep('ep01', 'done'), ep('ep02', 'done'), ep('ep03', 'cancelled')]);
  for (const id of ['ep01', 'ep02']) {
    const f = path.join(jobsDir, 'fffffffffff', 'out', id, `${id}.mp4`);
    assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=1:s=64x64', '-pix_fmt', 'yuv420p', f]).status, 0);
  }
  const full = await joinParts(p, jobsDir);
  const sec = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', full]).stdout.toString());
  assert.ok(Math.abs(sec - 2) < 0.2, `full video is ${sec} s, want 2`);
  await assert.rejects(joinParts({ ...p, episodes: [ep('ep01', 'done'), ep('ep02', 'failed')] }, jobsDir), /not every part/);
});

test('joinParts: a download and a post asking at once share one join, so neither gets a half-written full video', async () => {
  const jobsDir = tmp('lib-full2-');
  const p = await job(jobsDir, 'ggggggggggg', 'Twice', '2026-10-01T00:00:00Z', [ep('ep01', 'done'), ep('ep02', 'done')]);
  for (const id of ['ep01', 'ep02']) {
    const f = path.join(jobsDir, 'ggggggggggg', 'out', id, `${id}.mp4`);
    assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x240', '-pix_fmt', 'yuv420p', f]).status, 0);
  }
  const out = path.join(jobsDir, 'ggggggggggg', 'out');
  const first = joinParts(p, jobsDir);
  const second = joinParts(p, jobsDir);
  assert.strictEqual(second, first, 'the second caller waits for the running join');
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  const sec = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', a]).stdout.toString());
  assert.ok(Math.abs(sec - 4) < 0.2, `full video is ${sec} s, want 4`);
  assert.deepEqual(fs.readdirSync(out).filter((f) => f.startsWith('full')), ['full.mp4']);
  assert.notStrictEqual(joinParts(p, jobsDir), first);
});

test('moveToTrash (unit W2): a Trash folder that does not exist yet (Windows) is made, then used', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-w2-'));
  const from = path.join(dir, 'movie');
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'a.mp4'), 'x');
  const trash = path.join(dir, 'Trash');
  assert.deepEqual(moveToTrash([from], trash), [path.join(trash, 'movie')]);
  assert.ok(fs.existsSync(path.join(trash, 'movie', 'a.mp4')));
  assert.ok(!fs.existsSync(from));
});
