// Paths inside an ffmpeg filter, so a Windows path (C:\.) burns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FONTS_DIR } from '../core/config.js';
import { ffFilterPath } from './ffpath.js';

test('ffFilterPath: a Mac or Linux path without special characters is unchanged', () => {
  assert.equal(ffFilterPath('/Users/me/Downloads/KhmerDub/fonts'), '/Users/me/Downloads/KhmerDub/fonts');
  assert.equal(ffFilterPath('ep01.ass'), 'ep01.ass');
});

test('ffFilterPath: a Windows path gets forward slashes and an escaped drive colon', () => {
  assert.equal(ffFilterPath('C:\\KhmerDub\\fonts'), 'C\\\\:/KhmerDub/fonts');
});

test("ffFilterPath: ' , ; [ ] are escaped for the graph level", () => {
  assert.equal(ffFilterPath("a'b"), "a\\\\\\'b");
  assert.equal(ffFilterPath('a,b;c[d]'), 'a\\,b\\;c\\[d\\]');
});

// The real thing: a fonts folder and an.ass name holding every character that breaks a filter. ffmpeg must load the
// Kantumruy font from that exact folder. A C:\ path is a subset of these characters.
test('ffFilterPath: real ffmpeg loads fonts and subtitles from a folder named with : \' , [ ] ;', () => {
  // Windows forbids: in a file name; there the: is still in every path, as the drive's C:
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ffpath-')), process.platform === 'win32' ? "we ird 'dir,[1];x" : "we:ird 'dir,[1];x");
  try {
    fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
    fs.copyFileSync(path.join(FONTS_DIR, 'KantumruyPro-VariableFont_wght.ttf'), path.join(dir, 'fonts', 'K.ttf'));
    const ass = path.join(dir, "a's,b.ass");
    fs.writeFileSync(
      ass,
      '[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Default,Kantumruy Pro,30,&H00FFFFFF,&H00000000,&H00000000,0,0,1,1,0,2,10,10,10\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,0:00:05.00,Default,សួស្តី\n',
    );
    const vf = `ass=${ffFilterPath(ass)}:fontsdir=${ffFilterPath(path.join(dir, 'fonts'))}:shaping=complex`;
    const r = spawnSync('ffmpeg', ['-v', 'verbose', '-f', 'lavfi', '-i', 'color=black:s=320x180:d=1', '-vf', vf, '-frames:v', '1', '-y', path.join(dir, 'out.png')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr.split('\n').slice(-5).join('\n'));
    // On Windows libass prints the folder as given (with /) and joins the file with \: compare with / throughout.
    const slash = (s: string) => s.replace(/\\/g, '/');
    assert.ok(slash(r.stderr).includes(`Loading font file '${slash(path.join(dir, 'fonts', 'K.ttf'))}'`), 'the font was loaded from the escaped folder');
  } finally {
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});
