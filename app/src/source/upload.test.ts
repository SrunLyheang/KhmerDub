import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { defaultOptions } from '../render/options.js';
import { readProgress } from '../core/progress.js';
import { saveUpload } from './upload.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'));

const VIDEO = path.join(tmp(), 'clip.mp4');
spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', VIDEO]);

test('single: one episode, hard-linked to source.mp4 (same inode, no copy)', async () => {
  const dir = tmp();
  const r = await saveUpload(fs.createReadStream(VIDEO), 'My Film.mp4', 'single', defaultOptions, dir);
  assert.match(r.videoId, /^local-[0-9a-f]{8}$/);
  assert.equal(r.existing, false);
  const p = (await readProgress(r.videoId, dir))!;
  assert.equal(p.url, 'upload://My Film.mp4');
  assert.equal(p.title, 'My Film');
  assert.equal(p.episodes.length, 1);
  assert.equal(p.episodes[0]!.end, p.durationSec);
  const job = path.join(dir, r.videoId);
  assert.equal(fs.statSync(path.join(job, 'source.mp4')).ino, fs.statSync(path.join(job, 'episodes', 'ep01.mp4')).ino);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.uploads')), []);
});

test('cut: no episodes yet, so the first run plans and cuts; the same file again is the existing job', async () => {
  const dir = tmp();
  const a = await saveUpload(fs.createReadStream(VIDEO), 'film.mp4', 'cut', defaultOptions, dir);
  assert.deepEqual((await readProgress(a.videoId, dir))!.episodes, []);
  const b = await saveUpload(fs.createReadStream(VIDEO), 'other name.mp4', 'single', defaultOptions, dir);
  assert.deepEqual(b, { videoId: a.videoId, existing: true });
  assert.deepEqual(fs.readdirSync(path.join(dir, '.uploads')), []);
});

test('single from a non-mp4 container is remuxed, not linked', async () => {
  const dir = tmp();
  const mkv = path.join(tmp(), 'clip.mkv');
  spawnSync('ffmpeg', ['-v', 'error', '-i', VIDEO, '-c', 'copy', '-y', mkv]);
  const r = await saveUpload(fs.createReadStream(mkv), 'clip.mkv', 'single', defaultOptions, dir);
  const job = path.join(dir, r.videoId);
  assert.notEqual(fs.statSync(path.join(job, 'source.mp4')).ino, fs.statSync(path.join(job, 'episodes', 'ep01.mp4')).ino);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', path.join(job, 'episodes', 'ep01.mp4')]);
  assert.match(String(probe.stdout), /mp4/);
});

test('a text file is "not a video file" and leaves nothing behind', async () => {
  const dir = tmp();
  await assert.rejects(saveUpload(Readable.from([Buffer.from('hello, not a video')]), 'notes.mp4', 'cut', defaultOptions, dir), /not a video file/);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n !== '.uploads'), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.uploads')), []);
});

test('a single upload cut off before its progress was saved can be uploaded again', async () => {
  const dir = tmp();
  const full = async () => {
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  };
  await assert.rejects(saveUpload(fs.createReadStream(VIDEO), 'film.mp4', 'single', defaultOptions, dir, false, { writeProgress: full }), /ENOSPC/);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('local-')), 'the cut-off upload left its folder (ep01.mp4 linked, no progress.json)');
  const r = await saveUpload(fs.createReadStream(VIDEO), 'film.mp4', 'single', defaultOptions, dir);
  assert.equal(r.existing, false);
  assert.deepEqual((await readProgress(r.videoId, dir))!.episodes.map((e) => e.id), ['ep01']);
  const job = path.join(dir, r.videoId);
  assert.equal(fs.statSync(path.join(job, 'episodes', 'ep01.mp4')).ino, fs.statSync(path.join(job, 'source.mp4')).ino);
});

test('ready: the owner\'s own video is one finished part where posting looks for it', async () => {
  const dir = tmp();
  const r = await saveUpload(fs.createReadStream(VIDEO), 'mine.mp4', 'ready', defaultOptions, dir);
  const p = (await readProgress(r.videoId, dir))!;
  assert.equal(p.episodes.length, 1);
  assert.equal(p.episodes[0]!.status, 'done');
  assert.ok(fs.existsSync(path.join(dir, r.videoId, 'out', 'ep01', 'ep01.mp4')));
  assert.ok(fs.existsSync(path.join(dir, r.videoId, p.episodes[0]!.file)));
});

const hasX265 = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.includes('libx265');
test('single from an HEVC source becomes an H.264 part, not a hard link', { skip: hasX265 ? false : 'this ffmpeg has no libx265' }, async () => {
  const dir = tmp();
  const hevc = path.join(tmp(), 'hevc.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-i', VIDEO, '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-c:a', 'copy', '-y', hevc]);
  const r = await saveUpload(fs.createReadStream(hevc), 'tiktok.mp4', 'single', defaultOptions, dir);
  const job = path.join(dir, r.videoId);
  const ep = path.join(job, 'episodes', 'ep01.mp4');
  assert.notEqual(fs.statSync(path.join(job, 'source.mp4')).ino, fs.statSync(ep).ino);
  const codec = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', ep], { encoding: 'utf8' }).stdout.trim();
  assert.equal(codec, 'h264');
});
