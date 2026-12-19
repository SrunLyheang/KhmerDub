import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeDuration, probeVideoDuration, pyvtCopies } from './ffprobe.js';

// The rule pyVideoTrans uses to copy the picture instead of re-encoding it.
test('pyvtCopies: only H.264 yuv420p is copied by pyVideoTrans', () => {
  assert.equal(pyvtCopies({ codec: 'h264', pixFmt: 'yuv420p' }), true);
  assert.equal(pyvtCopies({ codec: 'hevc', pixFmt: 'yuv420p' }), false);
  assert.equal(pyvtCopies({ codec: 'h264', pixFmt: 'yuv444p' }), false);
});

test('probeVideoDuration: the picture length, not the longer sound', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdur-'));
  try {
    const f = path.join(dir, 'a.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=duration=3', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
    assert.ok(Math.abs((await probeVideoDuration(f)) - 2) < 0.05);
    assert.ok((await probeDuration(f)) > 2.9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
