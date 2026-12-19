import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOGO_FILE } from './config.js';
import { probeSize } from '../media/ffprobe.js';
import { run } from './proc.js';
import { burn, videoFilterArgs } from '../render/subtitles.js';

test('videoFilterArgs: plain -vf without a logo; a second input and an overlay in the corner with one', () => {
  const LOGO = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'logo-')), 'logo.png');
  fs.writeFileSync(LOGO, '');
  assert.deepEqual(videoFilterArgs('subtitles=a.ass', 1080, 1920, {}), ['-vf', 'subtitles=a.ass']);
  const args = videoFilterArgs('subtitles=a.ass', 1080, 1920, { logo: 'top-right' }, LOGO);
  assert.deepEqual(args.slice(0, 2), ['-i', LOGO]);
  assert.match(args[3]!, /^\[0:v\]subtitles=a\.ass\[base\];\[1:v\]scale=378:-1,.*overlay=x='W-w-38-\(W-w-76\)\*\(1-abs\(mod\(2\*\d+\*\(\(1-cos\(PI\*0\)\)\/2\),2\)-1\)\)':y='38\+/);
  const dvd = videoFilterArgs('x', 1080, 1920, { logo: 'bottom-left' }, LOGO, 600)[3]!;
  assert.match(dvd, /between\(t,54\.00,66\.00\).*between\(t,294\.00,306\.00\).*between\(t,534\.00,546\.00\)/);
  assert.match(dvd, /overlay=x='38\+.*':y='H-h-38-/);
  assert.deepEqual(args.slice(-4), ['-map', '[v]', '-map', '0:a?']);
  assert.throws(() => videoFilterArgs('x', 1080, 1920, { logo: 'top-left' }, '/nope/logo.png'), /logo is on but/);
});

test('burn() with a logo makes a video, short side raised to 1080 (upscale), with sound', { skip: !fs.existsSync(LOGO_FILE) && 'no app/logo.png uploaded' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-'));
  const clip = path.join(dir, 'clip.mp4');
  const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-pix_fmt', 'yuv420p', clip]);
  assert.equal(made.code, 0);
  const srt = path.join(dir, 'km.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,800\nសួស្តី\n');
  const out = path.join(dir, 'out', 'ep01.mp4');
  const done: number[] = [];
  await burn(clip, srt, out, { style: 'outline', position: 'bottom', logo: 'top-right' }, null, (d) => done.push(d));
  assert.deepEqual(await probeSize(out), { width: 1080, height: 1920 });
  assert.ok(done.length > 0 && done.every((d) => d >= 0 && d <= 1) && done.at(-1)! > 0.9, `burn progress: ${done}`);
  const types: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out], { onStdoutLine: (l) => types.push(l.trim()) });
  assert.deepEqual(types.sort(), ['audio', 'video']);
  fs.rmSync(dir, { recursive: true, force: true });
});
