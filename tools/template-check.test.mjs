// Tools/template-check.mjs inside npm test: every template at 1080x1920 (the fast case), and proof that each check
// can fail (a check that cannot fail proves nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assFilter } from '../app/src/render/subtitles.ts';
import { CASES, clusterCase, columnSpread, fillOnly, inkBox, runAll, safeEnough, seamCase } from './template-check.mjs';

test('every template passes the render check at 1080x1920 (bottom): safe area, clusters, seam, bold', () => {
  const log = console.log;
  console.log = () => {};
  let results;
  try {
    results = runAll({ only: 'bottom' });
  } finally {
    console.log = log;
  }
  assert.equal(results.length, 20);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.note}`), []);
});

test('the cluster check fails with the simple shaper, so it can see broken Khmer', () => {
  const simple = clusterCase(undefined, (a) => assFilter(a).replace('shaping=complex', 'shaping=simple'));
  assert.equal(simple.ok, false, simple.note);
});

test('the seam check fails when the box is drawn per line (BorderStyle 3 with a visible outline colour)', () => {
  const perLine = seamCase((ass) => ass.replace('&HFF000000,&H60000000,0,4,', '&H60000000,&H60000000,0,3,'));
  assert.equal(perLine.ok, false, perLine.note);
  assert.ok(perLine.spread > 6);
});

test('the safe-area rule fails when letters come within 5 % of an edge', () => {
  assert.equal(safeEnough(0.12), true);
  assert.equal(safeEnough(0.05), true);
  assert.equal(safeEnough(0.049), false);
  assert.equal(safeEnough(0), false);
  assert.equal(CASES.length, 7);
});

test('fillOnly keeps one Dialogue per cue (the text) and strips the outline, shadow and box', () => {
  const ass = fillOnly('[V4+ Styles]\nStyle: Default,Kantumruy Pro,69,&H0000DDFF,&H00000000,&H80000000,-1,1,11,3,2,65,65,230\n[Events]\nDialogue: 0,0:00:00.00,0:00:01.00,Default,{\\bord1}a\nDialogue: 1,0:00:00.00,0:00:01.00,Default,a');
  assert.match(ass, /Style: Default,Kantumruy Pro,69,&H00FFFFFF,&H00000000,&HFF000000,-1,1,0,0,2,/);
  assert.equal(ass.split('\n').filter((l) => l.startsWith('Dialogue')).length, 1);
});

test('inkBox, and columnSpread finds a seam in a letter-free column of the box', () => {
  const W = 24, H = 6;
  assert.equal(inkBox(new Uint8Array(W * H), W), null);
  assert.deepEqual(inkBox(Uint8Array.from({ length: W * H }, (_, i) => (i === 2 * W + 7 ? 200 : 0)), W), { x0: 7, x1: 7, y0: 2, y1: 2 });
  const box = () => {
    const img = new Uint8Array(W * H).fill(238);
    for (let y = 1; y < 5; y++) for (let x = 2; x < 22; x++) img[y * W + x] = 100;
    return img;
  };
  const fill = new Uint8Array(W * H);
  assert.equal(columnSpread(box(), fill, W, H, 238).spread, 0);
  const seam = box();
  seam[2 * W + 8] = 20;
  assert.equal(columnSpread(seam, fill, W, H, 238).spread, 80);
});
