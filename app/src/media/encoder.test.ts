import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeVideo, h264, nvencCq, resetNvencForTests, runEncode, toLibx264 } from './encoder.js';

test('h264: the Mac keeps h264_videotoolbox at the given quality; other systems get libx264', () => {
  assert.deepEqual(h264(75, 'darwin'), ['-c:v', 'h264_videotoolbox', '-q:v', '75', '-maxrate', '6M', '-bufsize', '12M']);
  assert.deepEqual(h264(65, 'linux'), ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', '8M', '-bufsize', '16M', '-pix_fmt', 'yuv420p', '-profile:v', 'high']);
  assert.ok(h264(65, 'linux').includes('yuv420p'));
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).error === undefined;
test('the libx264 fallback turns a yuv444p source into High yuv420p', { skip: !hasFfmpeg }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-'));
  const src = path.join(dir, 'in444.mp4');
  const out = path.join(dir, 'out.mp4');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-y', src]).status, 0);
  const probe = (f: string) => spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=profile,pix_fmt', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
  assert.match(probe(src), /4:4:4/);
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', src, ...h264(65, 'linux'), '-y', out]).status, 0);
  assert.equal(probe(out), 'High,yuv420p');
  // Without the new arguments the same source stays 4:4:4 (the bug this fixes):
  const old = path.join(dir, 'old.mp4');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', src, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-y', old]).status, 0);
  assert.match(probe(old), /4:4:4/);
});

// Windows uses the NVIDIA encoder, with libx264 as the fallback.
test('h264 on Windows: nvenc at the mapped quality; libx264 once nvenc is off', () => {
  assert.deepEqual(h264(80, 'win32', true), ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-pix_fmt', 'yuv420p', '-profile:v', 'high']);
  assert.deepEqual(h264(80, 'win32', false), h264(80, 'linux'));
  assert.deepEqual(h264(80, 'darwin', true), ['-c:v', 'h264_videotoolbox', '-q:v', '80', '-maxrate', '6M', '-bufsize', '12M']); // The Mac never uses nvenc
});

test('nvencCq: cutQuality 80 is the spec\'s 19, burnQuality 65 is 25, kept within 0-51', () => {
  assert.equal(nvencCq(80), 19);
  assert.equal(nvencCq(65), 25);
  assert.equal(nvencCq(0), 51);
  assert.equal(nvencCq(200), 0);
});

test('toLibx264 swaps only the nvenc arguments and keeps the rest in place', () => {
  const args = ['-y', '-i', 'in.mp4', ...h264(65, 'win32', true), '-c:a', 'copy', 'out.mp4'];
  assert.deepEqual(toLibx264(args), ['-y', '-i', 'in.mp4', ...h264(65, 'linux'), '-c:a', 'copy', 'out.mp4']);
  assert.equal(toLibx264(['-y', ...h264(65, 'darwin'), 'o.mp4']), null);
});

test('runEncode: a failed nvenc encode runs once more with libx264, and nvenc stays off only when that works', async () => {
  resetNvencForTests();
  const calls: string[][] = [];
  const fakeRun = (codes: number[]) => (async (_cmd: string, a: string[]) => (calls.push(a), { code: codes.shift() ?? 0, stderrTail: ['x'] })) as unknown as Parameters<typeof runEncode>[2];
  const args = ['-i', 'in.mp4', ...h264(65, 'win32'), 'out.mp4'];
  // Both fail (a broken input): the failure is returned and nvenc is still on.
  assert.equal((await runEncode(args, {}, fakeRun([1, 1]))).code, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls[1]!.includes('libx264'));
  assert.ok(h264(65, 'win32').includes('h264_nvenc'));
  // A Stop is never retried.
  calls.length = 0;
  assert.equal((await runEncode(args, {}, fakeRun([130]))).code, 130);
  assert.equal(calls.length, 1);
  // Nvenc fails, libx264 works: nvenc is off from now on.
  assert.equal((await runEncode(args, {}, fakeRun([1, 0]))).code, 0);
  assert.ok(h264(65, 'win32').includes('libx264'));
  calls.length = 0;
  assert.equal((await runEncode(['-i', 'a', ...h264(65, 'darwin'), 'b'], {}, fakeRun([1]))).code, 1);
  assert.equal(calls.length, 1);
  resetNvencForTests();
});

test('the libx264 fallback keeps a hard-to-compress picture near its 8 Mbit/s cap', { skip: !hasFfmpeg }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-'));
  try {
    const out = path.join(dir, 'noise.mp4');
    const sec = 10;
    const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=size=540x960:rate=30:duration=${sec},geq=random(1)*255:128:128`, ...h264(65, 'linux'), '-y', out]);
    assert.equal(r.status, 0, String(r.stderr));
    const mbps = (fs.statSync(out).size * 8) / sec / 1e6;
    assert.ok(mbps <= 8 + 16 / sec, `${mbps.toFixed(1)} Mbit/s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Mac encoder keeps a hard-to-compress picture under 7 Mbit/s', { skip: process.platform !== 'darwin' ? 'needs h264_videotoolbox (Mac only)' : false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-'));
  try {
    const out = path.join(dir, 'noise.mp4');
    const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=3', '-vf', 'noise=alls=20:allf=t', ...h264(90), '-y', out]);
    assert.equal(r.status, 0, String(r.stderr));
    const bps = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=bit_rate', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout.trim());
    assert.ok(bps < 7_000_000, `${(bps / 1e6).toFixed(1)} Mbit/s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('encodeVideo: success swaps the file in with progress; a failed encode or verify leaves nothing', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'encv-'));
  const src = path.join(dir, 'in.mp4');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', '-y', src]).status, 0);
  const out = path.join(dir, 'sub', 'out.mp4');
  const seen: number[] = [];
  await encodeVideo(out, ['-i', src], { what: 'test', quality: 65, audio: '128k', total: 1, onProgress: (d) => seen.push(d) });
  assert.ok(fs.existsSync(out) && !fs.existsSync(`${out}.part.mp4`));
  assert.equal(seen.at(-1), 1);

  const bad = path.join(dir, 'bad.mp4');
  await assert.rejects(encodeVideo(bad, ['-i', path.join(dir, 'missing.mp4')], { what: 'test', quality: 65, audio: 'copy' }), /ffmpeg test failed \(exit/);
  assert.ok(!fs.existsSync(bad) && !fs.existsSync(`${bad}.part.mp4`));

  const refused = path.join(dir, 'refused.mp4');
  await assert.rejects(encodeVideo(refused, ['-i', src], { what: 'test', quality: 65, audio: 'copy', verify: async () => { throw new Error('too short'); } }), /too short/);
  assert.ok(!fs.existsSync(refused) && !fs.existsSync(`${refused}.part.mp4`));
});
