import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lastRect, pictureFromRects, pictureRows, findPicture, type Rect } from './cropdetect.js';
import { defaultOptions, validateCrop, validateOptions } from '../render/options.js';
import { cropFilter, hideOnly, pictureFilter } from '../render/subtitles.js';
import { probeSize } from './ffprobe.js';
import { run } from '../core/proc.js';

test('lastRect: the last crop= in the cropdetect log', () => {
  const log = ['[Parsed_cropdetect_0 @ 0x1] x1:0 x2:359 y1:220 y2:419 w:360 h:200 x:0 y:220 pts:0 t:0 limit:0.094 crop=360:200:0:220', 'noise', '[Parsed_cropdetect_0 @ 0x1] ... crop=358:198:2:221'];
  assert.deepEqual(lastRect(log), { w: 358, h: 198, x: 2, y: 221 });
  assert.equal(lastRect(['nothing here']), null);
});

test('pictureFromRects: the median edge, so a dark scene or a full-frame one is outvoted', () => {
  const full: Rect = { w: 360, h: 200, x: 0, y: 220 };
  const dark: Rect = { w: 200, h: 100, x: 80, y: 270 };
  const rects = [...Array(9).fill(full), dark, dark, dark] as Rect[];
  assert.deepEqual(pictureFromRects(rects, 360, 640), { x: 0, y: 0.34375, w: 1, h: 0.3125 });
  const frame: Rect = { w: 360, h: 640, x: 0, y: 0 };
  assert.deepEqual(pictureFromRects([...Array(9).fill(full), frame, frame, frame] as Rect[], 360, 640), { x: 0, y: 0.34375, w: 1, h: 0.3125 });
  assert.equal(pictureFromRects([full, full], 360, 640), null);
  assert.equal(pictureFromRects(Array(12).fill({ w: 360, h: 640, x: 0, y: 0 }), 360, 640), null);
  assert.equal(pictureFromRects(Array(12).fill({ w: 100, h: 100, x: 0, y: 0 }), 360, 640), null);
});

test('cropFilter: even pixels, inside the frame', () => {
  assert.deepEqual(cropFilter(1080, 1920, { x: 0, y: 0.18, w: 1, h: 0.44 }), { filter: 'crop=1080:844:0:346', outW: 1080, outH: 844 });
  assert.deepEqual(cropFilter(1080, 1920, { x: 0, y: 656 / 1920, w: 1, h: 608 / 1920 }), { filter: 'crop=1080:608:0:656', outW: 1080, outH: 608 });
  const c = cropFilter(361, 641, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.ok(c.outW % 2 === 0 && c.outH % 2 === 0);
  assert.match(c.filter, /^crop=\d+:\d+:\d+:\d+$/);
});

test('pictureFilter: no crop = the hide filter alone; crop first, the hide strip is measured on the cropped picture', () => {
  assert.deepEqual(pictureFilter(1080, 1920, {}), { filter: '', outW: 1080, outH: 1920, sizeH: 1920, filled: false, picH: 1920 });
  const p = pictureFilter(1080, 1920, { crop: { x: 0, y: 0.25, w: 1, h: 0.5 }, hide: 'cover', cover: 'solid', band: { top: 0.8, height: 0.1 } });
  assert.ok(p.filter.startsWith('crop=1080:960:0:480,drawbox='), p.filter);
  assert.deepEqual([p.outW, p.outH, p.sizeH], [1080, 960, 960]);
});

test('validateCrop: inside the frame, at least 30 % each way; options without crop stay as they were', () => {
  assert.deepEqual(validateCrop({ x: 0, y: 0.25, w: 1, h: 0.5 }, 'crop'), { x: 0, y: 0.25, w: 1, h: 0.5 });
  for (const bad of [{ x: 0, y: 0.25, w: 1, h: 0.2 }, { x: 0.5, y: 0, w: 0.6, h: 1 }, { x: -0.1, y: 0, w: 1, h: 1 }]) assert.throws(() => validateCrop(bad, 'crop'), /crop/);
  assert.deepEqual(validateOptions(defaultOptions), defaultOptions);
  const withCrop = structuredClone(defaultOptions);
  withCrop.subtitles.crop = { x: 0, y: 0.25, w: 1, h: 0.5 };
  assert.deepEqual(validateOptions(withCrop), withCrop);
});

test('real ffmpeg: findPicture finds the picture, hideOnly cuts to it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crop-'));
  try {
    const src = path.join(dir, 'source.mp4');
    const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=360x640:d=2:r=10', '-f', 'lavfi', '-i', 'color=c=0x6090d0:s=360x200:d=2:r=10', '-filter_complex', '[0][1]overlay=0:220', '-pix_fmt', 'yuv420p', src]);
    assert.equal(made.code, 0);
    const found = await findPicture(src, 2);
    assert.ok(found, 'a picture is found');
    const { crop } = found;
    assert.ok(Math.abs(crop.y - 220 / 640) < 0.02 && Math.abs(crop.h - 200 / 640) < 0.02 && crop.w > 0.98, JSON.stringify(crop));
    const out = path.join(dir, 'out.mp4');
    await hideOnly(src, out, { crop });
    const size = await probeSize(out);
    assert.equal(size.height, 1080);
    assert.ok(Math.abs(size.width - 1944) <= 44, `width ${size.width}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pictureRows takes the tallest non-black stretch, so a label above the picture is left out', () => {
  const rows = [...Array(100).fill(0), ...Array(30).fill(200), ...Array(36).fill(0), ...Array(608).fill(150), ...Array(100).fill(0)];
  const r = pictureRows(rows)!;
  assert.equal(r.bottom - r.top, 608);
  assert.equal(r.top, 166);
  const dark = [...Array(50).fill(0), ...Array(300).fill(150), 0, ...Array(300).fill(150), ...Array(50).fill(0)];
  assert.deepEqual(pictureRows(dark), { top: 50, bottom: 651 });
  assert.equal(pictureRows(Array(40).fill(0)), null);
  assert.deepEqual(pictureRows(Array(40).fill(100)), { top: 0, bottom: 40 });
});

test('cropFilter cuts a picture on even pixels out exactly, with no bar row left and no picture row lost', () => {
  for (const [W, H] of [[1080, 1920], [720, 1280], [1920, 1080], [576, 1024], [1080, 1350]] as const) {
    let n = 0;
    for (let y = 0; y < H * 0.5; y += 2) {
      for (let h = Math.ceil((H * 0.3) / 2) * 2; y + h <= H; h += 2) {
        if (h === H) continue;
        const c = pictureFromRects([0, 1, 2].map(() => ({ x: 0, y, w: W, h })), W, H);
        if (!c) continue;
        const m = /crop=(\d+):(\d+):(\d+):(\d+)/.exec(cropFilter(W, H, c).filter)!;
        n++;
        assert.deepEqual([+m[1]!, +m[2]!, +m[3]!, +m[4]!], [W, h, 0, y], `${W}x${H} picture y ${y} h ${h}`);
      }
    }
    assert.ok(n > 1000);
  }
});

test('real ffmpeg: findPicture leaves the label out and cuts to the picture to the pixel', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crop-'));
  try {
    const src = path.join(dir, 'source.mp4');
    const made = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1080x608:r=10:d=2', '-f', 'lavfi', '-i', 'color=c=white:s=420x60:d=2:r=10', '-filter_complex', '[0]pad=1080:1920:0:656:black[a];[a][1]overlay=330:560', '-pix_fmt', 'yuv420p', src]);
    assert.equal(made.code, 0);
    const found = await findPicture(src, 2);
    assert.ok(found, 'a picture is found');
    assert.equal(cropFilter(1080, 1920, found.crop).filter, 'crop=1080:608:0:656', JSON.stringify(found.crop));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
