import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evenLoudness, parseLoudnorm, secondPass } from './loudness.js';
import { run } from '../core/proc.js';

const measured = { input_i: '-31.20', input_tp: '-20.10', input_lra: '3.40', input_thresh: '-41.50', target_offset: '0.20' };

test('parseLoudnorm reads the JSON block; silence (-inf) and a missing block give null', () => {
  const block = `[Parsed_loudnorm_0 @ 0x1] \n{\n\t"input_i" : "-31.20",\n\t"input_tp" : "-20.10",\n\t"input_lra" : "3.40",\n\t"input_thresh" : "-41.50",\n\t"output_i" : "-14.0",\n\t"normalization_type" : "dynamic",\n\t"target_offset" : "0.20"\n}\n`;
  assert.deepEqual(parseLoudnorm(`size=N/A\n${block}`), measured);
  assert.equal(parseLoudnorm(block.replace('"-31.20"', '"-inf"')), null);
  assert.equal(parseLoudnorm('no json here'), null);
});

test('secondPass: one linear gain to -14 LUFS from the measured values, back at the input sample rate', () => {
  assert.equal(secondPass(measured, 44100), 'loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=-31.20:measured_TP=-20.10:measured_LRA=3.40:measured_thresh=-41.50:offset=0.20:linear=true,aresample=44100');
});

async function loudness(file: string): Promise<{ i: number; tp: number }> {
  const err: string[] = [];
  await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { onStderrLine: (l) => err.push(l) });
  const s = err.join('\n');
  return { i: Number(/I:\s*(-?[\d.]+) LUFS\s*\n\s*Threshold/.exec(s)![1]), tp: Number(/Peak:\s*(-?[\d.]+) dBFS/.exec(s)![1]) };
}

test('evenLoudness: a quiet part comes out at -14 LUFS, peaks under -1 dBTP, the picture copied; a second call reuses it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loud-'));
  try {
    const clip = path.join(dir, 'dubbed.mp4');
    const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=25:duration=6', '-f', 'lavfi', '-i', "aevalsrc='0.03*sin(2*PI*220*t)*(1+0.5*sin(2*PI*0.5*t))':s=44100:d=6", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    assert.equal(made.code, 0);
    const before = await loudness(clip);
    assert.ok(before.i < -30, `before ${before.i}`);
    const out = await evenLoudness(clip);
    assert.equal(out, path.join(dir, 'dubbed.even.mp4'));
    const after = await loudness(out);
    assert.ok(Math.abs(after.i - -14) <= 1, `after ${after.i}`);
    assert.ok(after.tp <= -1, `peak ${after.tp}`);
    const frames: string[] = [];
    await run('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,nb_read_packets', '-of', 'csv=p=0', out], { onStdoutLine: (l) => frames.push(l) });
    assert.deepEqual(frames, ['h264,150']);
    const rate: string[] = [];
    await run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', out], { onStdoutLine: (l) => rate.push(l.trim()) });
    assert.deepEqual(rate, ['44100']);
    const t = fs.statSync(out).mtimeMs;
    await evenLoudness(clip);
    assert.equal(fs.statSync(out).mtimeMs, t);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
