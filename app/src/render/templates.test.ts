// The template engine's pure parts. The render check (real libass) is tools/template-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildAss, type Look } from './subtitles.js';
import { COMBOS, CUES } from '../fixtures/ass-combos.js';
import { TEMPLATE_IDS, TEMPLATES, templateStyle, underLayer, type TemplateId } from './templates.js';

const before = JSON.parse(fs.readFileSync(new URL('../fixtures/ass-before-62.json', import.meta.url), 'utf8')) as Record<string, string>;

test('with no template, buildAss gives exactly the strings the code made before unit 62 (240 looks)', () => {
  assert.equal(Object.keys(before).length, COMBOS.length);
  for (const c of COMBOS) assert.equal(buildAss(CUES[c.lang], c.W, c.H, c.look, c.sizeH), before[c.name], c.name);
});

const styleLine = (ass: string) => ass.split('\n').find((l) => l.startsWith('Style:'))!;
const dialogues = (ass: string) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
const cue = [{ startMs: 0, endMs: 1000, text: 'ខ្ញុំមិនដែលភ្លេច\nកុំយំអី' }];
const render = (template: TemplateId | undefined, W: number, H: number, extra: Partial<Look> = {}) => buildAss(cue, W, H, { style: 'outline', position: 'bottom', ...(template ? { template } : {}), ...extra }, H);

test('the Style line of each template at size 69 (1080x1920) and size 26 (1280x720)', () => {
  const want: Record<TemplateId, [string, string]> = {
    pop: ['&H0000DDFF,&H00000000,&H80000000,-1,1,11,3', '&H0000DDFF,&H00000000,&H80000000,-1,1,4,1'],
    dramaBox: ['&H00FFFFFF,&HFF000000,&H60000000,0,4,19,0', '&H00FFFFFF,&HFF000000,&H60000000,0,4,7,0'],
    gold: ['&H0040C8FF,&H00081830,&H80000000,-1,1,8,3', '&H0040C8FF,&H00081830,&H80000000,-1,1,3,1'],
    neon: ['&H00FFFFFF,&H00602000,&H80000000,-1,1,4,0', '&H00FFFFFF,&H00602000,&H80000000,-1,1,2,0'],
    rose: ['&H009669FF,&H00FFFFFF,&H80000000,-1,1,7,0', '&H009669FF,&H00FFFFFF,&H80000000,-1,1,3,0'],
  };
  for (const id of TEMPLATE_IDS) {
    assert.ok(styleLine(render(id, 1080, 1920)).includes(`,69,${want[id][0]},`), `${id} @69: ${styleLine(render(id, 1080, 1920))}`);
    assert.ok(styleLine(render(id, 1280, 720)).includes(`,26,${want[id][1]},`), `${id} @26: ${styleLine(render(id, 1280, 720))}`);
  }
});

test('Drama Box is one box around the whole cue: BorderStyle 4 with a fully transparent outline colour', () => {
  assert.match(styleLine(render('dramaBox', 1080, 1920)), /&HFF000000,&H60000000,0,4,/);
});

test('neon and rose add one layer under the text; the others add none', () => {
  for (const id of TEMPLATE_IDS) {
    const d = dialogues(render(id, 1080, 1920));
    assert.equal(d.length, id === 'neon' || id === 'rose' ? 2 : 1, id);
    assert.ok(d[d.length - 1]!.startsWith(`Dialogue: ${d.length - 1},`), id);
  }
  assert.match(dialogues(render('neon', 1080, 1920))[0]!, /^Dialogue: 0,.*,\{\\bord21\\3c&HFFE000&\\3a&H40&\\1a&HFF&\\blur21\}ខ្ញុំ/);
  assert.match(dialogues(render('rose', 1080, 1920))[0]!, /^Dialogue: 0,.*,\{\\bord10\\3c&H401028&\\1a&HFF&\\shad0\}ខ្ញុំ/);
});

test('with Blur and glow the layers are halo 0, extra 1, text 2; the strip position is in each single leading block', () => {
  const strip: Partial<Look> = { hide: 'blur', glow: true, band: { top: 0.78, height: 0.12 } };
  const d = dialogues(render('neon', 1080, 1920, strip));
  assert.equal(d.length, 3);
  assert.deepEqual(d.map((l) => l.split(',')[0]), ['Dialogue: 0', 'Dialogue: 1', 'Dialogue: 2']);
  assert.match(d[0]!, /\{\\an5\\pos\(540,\d+\)\\bord24\\3c&H000000&/);
  assert.match(d[1]!, /\{\\an5\\pos\(540,\d+\)\\bord21\\3c&HFFE000&/);
  assert.match(d[2]!, /,\{\\an5\\pos\(540,\d+\)\}ខ្ញុំ/);
  assert.equal(dialogues(render('rose', 1080, 1920, { hide: 'cover', cover: 'solid', band: { top: 0.78, height: 0.12 } })).length, 2);
});

test('the Dark box is not a template: a template with style box draws the Dark box', () => {
  const ass = render('neon', 1080, 1920, { style: 'box' });
  assert.equal(ass, render(undefined, 1080, 1920, { style: 'box' }));
});

test('safety: one leading override block, no spacing, karaoke or timed tags, whatever the template', () => {
  for (const id of [undefined, ...TEMPLATE_IDS]) {
    for (const hide of [{ hide: 'none' }, { hide: 'blur', glow: true, band: { top: 0.78, height: 0.12 } }, { hide: 'cover', cover: 'solid', band: { top: 0.78, height: 0.12 } }] as Partial<Look>[]) {
      for (const lang of ['km', 'en'] as const) {
        const ass = buildAss(CUES[lang], 1080, 1920, { style: 'outline', position: 'bottom', ...(id ? { template: id } : {}), ...hide, ...(lang === 'en' ? { language: 'en' as const } : {}) }, 1920);
        for (const line of dialogues(ass)) {
          const text = line.split(',').slice(4).join(',');
          assert.match(text, /^(\{[^{}]*\})?[^{}]*$/, `${id} ${hide.hide} ${lang}: ${line}`);
          assert.doesNotMatch(line, /\\fsp|\\k[fo]?\d|\\t\(/);
        }
        assert.doesNotMatch(styleLine(ass), /Spacing/);
        assert.ok(!/Spacing/.test(ass));
      }
    }
  }
});

test('templateStyle and underLayer: Classic is today, names, and nothing else draws an extra layer', () => {
  assert.deepEqual(templateStyle(undefined, 69), { primary: '&H00FFFFFF', outlineColour: '&H00000000', back: '&H80000000', bold: 0, borderStyle: 1, outline: 7, shadow: 1 });
  assert.equal(templateStyle(undefined, 22).outline, 2); // Never under 2 px
  assert.deepEqual(TEMPLATE_IDS.map((id) => TEMPLATES[id].name), ['Bold Pop', 'Drama Box', 'Gold Luxe', 'Neon Glow', 'Rose Romance']);
  for (const id of ['pop', 'dramaBox', 'gold'] as const) assert.equal(underLayer(id, 69, 7), '');
  assert.equal(underLayer(undefined, 69, 7), '');
});

test('a wide cropped part gets 5.5 % of its height; every other frame keeps 3.6 % of sizeH', async () => {
  const { textSizeFor, fontSizeFor } = await import('./subtitles.js');
  const crop = { x: 0, y: 0.34, w: 1, h: 0.32 };
  assert.equal(textSizeFor(1080, 608, 608, { crop }), 33);
  assert.equal(textSizeFor(1280, 720, 720, { crop }), 40);
  assert.equal(textSizeFor(1280, 720, 720, {}), 26);
  assert.equal(textSizeFor(1080, 1920, 1920, {}), 69);
  assert.equal(textSizeFor(1080, 1350, 1350, { crop }), fontSizeFor(1350));
  assert.equal(textSizeFor(1080, 1080, 1080, { crop }), fontSizeFor(1080));
  assert.equal(textSizeFor(1080, 1920, 1920, { textSize: 'big' }), 86);
  assert.equal(textSizeFor(1080, 1920, 1920, { textSize: 'huge' }), 104);
  assert.equal(textSizeFor(1080, 608, 608, { crop, textSize: 'big' }), 41);
  assert.equal(textSizeFor(1280, 720, 720, { textSize: 'big' }), 50);
  assert.equal(textSizeFor(1280, 720, 720, { textSize: 'huge' }), 60);
  assert.equal(textSizeFor(1280, 720, 720, { textSize: 'auto' }), 40);
  assert.equal(textSizeFor(1080, 1920, 1920, { textSize: 'auto' }), 69);
  const style = (look: Partial<import('./subtitles.js').Look>) => buildAss(cue, 1080, 608, { style: 'outline', position: 'bottom', ...look }, 608).split('\n').find((l) => l.startsWith('Style:'))!;
  assert.match(style({ crop }), /^Style: Default,Kantumruy Pro,33,/);
  assert.match(style({}), /^Style: Default,Kantumruy Pro,22,/);
});
