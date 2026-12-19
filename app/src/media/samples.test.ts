import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeSize } from './ffprobe.js';
import { SAMPLE_LOOKS, sampleAss, sampleFrame } from '../render/subtitles.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).error === undefined;

test('sampleAss: one tile per look, the sample line, real buildAss (Dark box is BorderStyle 3, Drama Box 4)', () => {
  assert.deepEqual([...SAMPLE_LOOKS], ['classic', 'darkBox', 'pop', 'dramaBox', 'gold', 'neon', 'rose']);
  const assOf = Object.fromEntries(SAMPLE_LOOKS.map((id) => [id, sampleAss(id, 'km')])) as Record<(typeof SAMPLE_LOOKS)[number], string>;
  assert.equal(new Set(Object.values(assOf)).size, 7);
  assert.match(assOf.classic, /Dialogue: 0,[^\n]*សួស្តី! ខ្ញុំនៅទីនេះ/);
  assert.match(assOf.darkBox, /,0,3,\d+,0,2,/);
  assert.match(assOf.dramaBox, /&HFF000000,&H60000000,0,4,/);
  assert.match(sampleAss('classic', 'en'), /Hello! I am here/);
  assert.match(sampleAss('pop', 'km'), /Style: Default,Kantumruy Pro,\d+,&H0000DDFF,[^,]+,[^,]+,-1,1,/);
});

test('sampleFrame draws every tile as a 360x120 JPEG through the pinned shaper, and the tiles differ', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'samples-'));
  const bytes: Buffer[] = [];
  for (const id of SAMPLE_LOOKS) {
    const out = path.join(dir, 'new', 'folder', `${id}.jpg`);
    await sampleFrame(sampleAss(id, 'km'), out);
    assert.deepEqual(await probeSize(out), { width: 360, height: 120 });
    bytes.push(fs.readFileSync(out));
    assert.ok(!fs.existsSync(`${out}.${process.pid}.part.jpg`));
  }
  assert.equal(new Set(bytes.map((b) => b.toString('base64'))).size, 7);
});
