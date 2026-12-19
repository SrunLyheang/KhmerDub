import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { run } from '../core/proc.js';
import { probeSize } from '../media/ffprobe.js';
import { logoOverlay, safeInset, coverFilter, CoverError, coverPaths, makeCovers, partNumber, sniffImage } from './covers.js';

const ID = 'local-0a1b2c3d';

test('sniffImage reads the first bytes; the filter puts a big part number in the top-right corner of a cropped fill', () => {
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'jpg');
  assert.equal(sniffImage(Buffer.from('RIFF0000WEBPVP8 ', 'latin1')), 'webp');
  assert.equal(sniffImage(Buffer.from('GIF89a......')), null);
  assert.equal(partNumber('ep06'), 6);
  const f = coverFilter(1080, 1920, 3, '/fonts/K.ttf');
  assert.match(f, /^scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,/);
  assert.match(f, /text=3:fontsize=324:/);
  assert.match(f, /x=w-text_w-54:y=294$/);
  // A Windows font path is escaped for the filter instead of refused.
  assert.match(coverFilter(10, 10, 1, 'C:\\KhmerDub\\fonts\\K.ttf'), /drawtext=fontfile=C\\\\:\/KhmerDub\/fonts\/K\.ttf:text=1:/);
});

test('a cover makes numbered images; posting uploads the part as it is (real ffmpeg)', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cov-'));
  await writeProgress(
    { videoId: ID, url: 'upload://x.mp4', title: 'Film', durationSec: 4, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions),
      episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 2, file: 'e', status: 'done' }, { id: 'ep02', title: 'Part 2', start: 2, end: 4, file: 'e', status: 'pending' }] },
    jobsDir,
  );
  const job = path.join(jobsDir, ID);
  fs.mkdirSync(path.join(job, 'out', 'ep01'), { recursive: true });
  const part = path.join(job, 'out', 'ep01', 'ep01.mp4');
  const gen = (args: string[]) => run('ffmpeg', ['-y', '-v', 'error', ...args]);
  assert.equal((await gen(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', part])).code, 0);
  fs.copyFileSync(part, path.join(job, 'source.mp4'));
  const png = path.join(jobsDir, 'c.png');
  assert.equal((await gen(['-f', 'lavfi', '-i', 'color=c=navy:size=640x360', '-frames:v', '1', png])).code, 0);

  const covers = makeCovers({ jobsDir });
  await assert.rejects(covers.save(ID, Buffer.from('not an image')), /JPEG, PNG or WebP/);
  await covers.save(ID, fs.readFileSync(png));
  await covers.prepare(ID);
  assert.deepEqual(await covers.thumbPlatforms(ID), ['facebook', 'tiktok', 'youtube']);
  await covers.setThumbPlatforms(ID, ['youtube', 'facebook']);
  assert.deepEqual((await covers.status(ID)).thumbs, ['facebook', 'youtube']);
  await assert.rejects(covers.setThumbPlatforms(ID, ['instagram']), /platforms must be/);
  const p = coverPaths(ID, jobsDir);
  assert.deepEqual(await probeSize(p.image('ep01')), { width: 320, height: 240 });
  assert.ok(fs.existsSync(p.image('ep02')));
  const got = await covers.ensure(ID, 'ep01');
  assert.equal(got!.video, p.partVideo('ep01'));
  assert.ok(fs.existsSync(got!.thumb));
  assert.ok(!fs.existsSync(p.intro('ep01')));
  const st = await covers.status(ID);
  assert.deepEqual(st.parts.map((x) => [x.ep, x.number, x.image]), [['ep01', 1, true], ['ep02', 2, true]]);
  await assert.rejects(covers.ensure(ID, 'ep02'), /not finished/);

  assert.equal(st.landscape, false);
  assert.deepEqual(await probeSize((await covers.fullThumb(ID))!), { width: 1280, height: 720 });
  const wide = path.join(jobsDir, 'w.png');
  assert.equal((await gen(['-f', 'lavfi', '-i', 'color=c=red:size=1920x1080', '-frames:v', '1', wide])).code, 0);
  await covers.save(ID, fs.readFileSync(wide), 'landscape');
  assert.ok(coverPaths(ID, jobsDir).landscape?.endsWith('landscape.png'));
  assert.equal(coverPaths(ID, jobsDir).source, p.source);
  assert.equal((await covers.status(ID)).landscape, true);
  assert.deepEqual(await probeSize((await covers.fullThumb(ID))!), { width: 1280, height: 720 });
});

test('safeInset: a vertical cover hides the top and bottom outside its middle 3:4; a horizontal one is shown whole', () => {
  assert.equal(safeInset(1080, 1920), 240);
  assert.equal(safeInset(1080, 1440), 0);
  assert.equal(safeInset(1920, 1080), 0);
});

test('coverFilter: no part number when n is null (a movie of one part)', () => {
  const f = coverFilter(1080, 1920, null, '/fonts/K.ttf');
  assert.equal(f, 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1');
});

test('logoOverlay: x by left, centre or right; y from the top or bottom, both inside the safe area', () => {
  assert.equal(logoOverlay('bottom-center', 54, 240), '(W-w)/2:H-h-294');
  assert.equal(logoOverlay('top-left', 54, 240), '54:294');
  assert.equal(logoOverlay('bottom-right', 54, 0), 'W-w-54:H-h-54');
});

test('no uploaded cover → a frame a third into the first finished part; an upload replaces it (real ffmpeg)', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cov-'));
  const prog = (status: 'pending' | 'done') => writeProgress(
    { videoId: ID, url: 'upload://x.mp4', title: 'Film', durationSec: 3, createdAt: '2026-11-09T00:00:00.000Z', options: structuredClone(defaultOptions),
      episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 3, file: 'e', status }] },
    jobsDir,
  );
  await prog('pending');
  const p = coverPaths(ID, jobsDir);
  fs.mkdirSync(path.dirname(p.partVideo('ep01')), { recursive: true });
  const gen = (args: string[]) => run('ffmpeg', ['-y', '-v', 'error', ...args]);
  assert.equal((await gen(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', p.partVideo('ep01')])).code, 0);
  const covers = makeCovers({ jobsDir });

  await assert.rejects(covers.prepare(ID), /no cover yet/);
  assert.equal(coverPaths(ID, jobsDir).source, null);
  await prog('done');
  await covers.prepare(ID);
  const frame = path.join(p.dir, 'source.jpg');
  assert.equal(coverPaths(ID, jobsDir).source, frame);
  assert.deepEqual(await probeSize(frame), { width: 320, height: 240 });
  assert.equal((await covers.status(ID)).cover, true);
  assert.ok((await covers.ensure(ID, 'ep01'))?.thumb);

  const png = path.join(jobsDir, 'c.png');
  assert.equal((await gen(['-f', 'lavfi', '-i', 'color=c=navy:size=640x360', '-frames:v', '1', png])).code, 0);
  await covers.save(ID, fs.readFileSync(png));
  assert.ok(!fs.existsSync(frame));
  assert.equal(coverPaths(ID, jobsDir).source, path.join(p.dir, 'source.png'));
});
