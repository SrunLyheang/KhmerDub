import { test } from 'node:test';
import assert from 'node:assert/strict';
import { change, deletePiece, trimPiece, editsOf, fmtMs, isEdited, lengthAfter, lineAt, limits, moveLine, moveText, newText, pieces, place, redo, restorePiece, sameLook, skipCut, splitAt, startHistory, textChanged, textCues, textsAt, undo, withEdits, clampView, deleteSide, editPoints, fitView, followView, MIN_VIEW_MS, nextPoint, panView, prevPoint, snapTo, zoomView, afterEdits, shownRect, filmTiles, lengthAfterEdits, pieceLength, setSpeed, speedAt, type EditLine } from './partEdit.js';

const ORIG = [
  { n: 1, start: 1000, end: 2000, zh: '一', km: 'មួយ' },
  { n: 2, start: 3000, end: 4000, zh: '二', km: '' },
  { n: 3, start: 3900, end: 6000, zh: '三', km: 'បី' },
];

test('withEdits lays the saved edits over the lines; editsOf gives them back', () => {
  const lines = withEdits(ORIG, { '1': { start: 1200, colour: 'red' } });
  assert.deepEqual(lines[0], { ...ORIG[0], start: 1200, colour: 'red' });
  assert.deepEqual(editsOf(lines, ORIG), { '1': { start: 1200, colour: 'red' } });
  assert.deepEqual(editsOf(withEdits(ORIG, null), ORIG), {});
});

test('limits and moveLine: a line stops at its neighbours (old overlap allowed), the part, and 0.3 s', () => {
  const lines: EditLine[] = withEdits(ORIG, null);
  assert.deepEqual(limits(lines, ORIG, 0, 10_000), { min: 0, max: 3000 });
  assert.deepEqual(limits(lines, ORIG, 2, 10_000), { min: 3900, max: 10_000 });
  assert.deepEqual(moveLine(lines, ORIG, 0, 'end', 5000, 10_000), { start: 1000, end: 3000 });
  assert.deepEqual(moveLine(lines, ORIG, 0, 'start', 1990, 10_000), { start: 1700, end: 2000 });
  assert.deepEqual(moveLine(lines, ORIG, 0, 'both', -400, 10_000), { start: 0, end: 1000 });
  assert.deepEqual(moveLine(lines, ORIG, 0, 'both', 2600, 10_000), { start: 2000, end: 3000 });
  assert.deepEqual(moveLine(lines, ORIG, 2, 'both', 9000.4, 10_000), { start: 7900, end: 10_000 });
});

test('lineAt skips empty lines; textCues keeps the file times; isEdited; sameLook copies and clears', () => {
  const lines = withEdits(ORIG, { '1': { start: 1200 } });
  assert.equal(lineAt(lines, 1500), 0);
  assert.equal(lineAt(lines, 3500), -1);
  assert.equal(lineAt(lines, 1100), -1);
  const typed = lines.map((l, i) => (i === 2 ? { ...l, km: 'បីថ្មី' } : l));
  assert.equal(textChanged(typed, lines), true);
  assert.deepEqual(textCues(typed, ORIG)[0], ORIG[0]);
  assert.equal(textCues(typed, ORIG)[2]!.km, 'បីថ្មី');
  assert.equal(isEdited(lines[0]!, ORIG[0]!), true);
  assert.equal(isEdited(lines[2]!, ORIG[2]!), false);
  const looked = sameLook(withEdits(ORIG, { '2': { colour: 'red' } }), { ...lines[0]!, position: 'top' }, 3, 2);
  assert.deepEqual(looked.map((l) => [l.position, l.colour]), [[undefined, undefined], ['top', undefined], ['top', undefined]]);
  assert.equal(fmtMs(65_300), '1:05.30');
});

test('split, delete, restore, join, skip, length after cuts', () => {
  const len = 10_000;
  let splits = splitAt([], [], 3000, len)!;
  splits = splitAt(splits, [], 6000, len)!;
  assert.deepEqual(splits, [3000, 6000]);
  assert.equal(splitAt(splits, [], 6050, len), null);
  assert.equal(splitAt(splits, [], 30, len), null);
  assert.deepEqual(pieces(splits, [], len), [{ start: 0, end: 3000, deleted: false, speed: 1 }, { start: 3000, end: 6000, deleted: false, speed: 1 }, { start: 6000, end: 10_000, deleted: false, speed: 1 }]);
  let cuts = deletePiece([], { start: 3000, end: 6000 }, len)!;
  assert.deepEqual(pieces(splits, cuts, len).map((p) => p.deleted), [false, true, false]);
  cuts = deletePiece(cuts, { start: 6000, end: 10_000 }, len)!;
  assert.deepEqual(cuts, [{ start: 3000, end: 10_000 }]);
  assert.equal(lengthAfter(len, cuts), 3000);
  assert.equal(deletePiece(cuts, { start: 0, end: 3000 }, len), null);
  assert.deepEqual(restorePiece(cuts, { start: 6000, end: 10_000 }), [{ start: 3000, end: 6000 }]);
  assert.deepEqual(restorePiece([{ start: 1000, end: 9000 }], { start: 4000, end: 5000 }), [{ start: 1000, end: 4000 }, { start: 5000, end: 9000 }]);
  assert.equal(skipCut(4000, [{ start: 3000, end: 6000 }]), 6000);
  assert.equal(skipCut(6000, [{ start: 3000, end: 6000 }]), null);
});

test('history: record, drag without recording, undo, redo, a new step clears redo', () => {
  let h = startHistory(1);
  h = change(h, 2, true);
  h = change(h, 3, false);
  assert.deepEqual([h.past, h.now], [[1], 3]);
  h = undo(h);
  assert.deepEqual([h.now, h.future], [1, [3]]);
  h = redo(h);
  assert.equal(h.now, 3);
  h = change(undo(h), 9, true);
  assert.deepEqual(h.future, []);
  assert.equal(undo(startHistory(5)).now, 5);
});

test('a new text, moving it, its place, the texts on screen', () => {
  const a = newText([], 1000, 10_000)!;
  assert.deepEqual(a, { id: 1, start: 1000, end: 4000, text: 'Text', x: 0.5, y: 0.5, size: 'normal', colour: 'white', box: false });
  assert.deepEqual(newText([a], 9500, 10_000)!.start, 7000);
  assert.equal(newText([a], 0, 10_000)!.id, 2);
  assert.deepEqual(moveText(a, 'both', 9000, 10_000), { start: 7000, end: 10_000 });
  assert.deepEqual(moveText(a, 'end', 1100, 10_000), { start: 1000, end: 1300 });
  assert.deepEqual([place(1.2), place(-1), place(0.4567)], [0.95, 0.05, 0.457]);
  assert.deepEqual(textsAt([a], 2000).map((x) => x.id), [1]);
  assert.deepEqual(textsAt([a], 4000), []);
});

test('view zoom keeps the point under the pointer, pans and clamps, follows while playing', () => {
  const len = 600_000;
  const v = { from: 100_000, to: 160_000 };
  const z = zoomView(v, 0.5, 130_000, len);
  assert.deepEqual(z, { from: 115_000, to: 145_000 });
  assert.deepEqual(zoomView(v, 0.01, 130_000, len).to - zoomView(v, 0.01, 130_000, len).from, MIN_VIEW_MS);
  assert.deepEqual(zoomView(v, 100, 130_000, len), { from: 0, to: len });
  assert.deepEqual(panView(v, -200_000, len), { from: 0, to: 60_000 });
  assert.deepEqual(panView(v, 10_000_000, len), { from: 540_000, to: 600_000 });
  assert.equal(followView(v, 120_000, len), v);
  assert.deepEqual(followView(v, 160_000, len), { from: 158_800, to: 218_800 });
  assert.deepEqual(fitView(len), { from: 0, to: len });
  assert.deepEqual(clampView({ from: -5, to: 2000 }, 3000), { from: 0, to: 3000 });
});

test('snapTo, edit points, previous / next', () => {
  assert.equal(snapTo(1040, [1000, 2000], 50), 1000);
  assert.equal(snapTo(1100, [1000, 2000], 50), 1100);
  assert.equal(snapTo(1490, [1000, 1500, 1480], 50), 1480);
  const pts = editPoints(pieces([3000], [], 10_000), withEdits(ORIG, null), [{ id: 1, start: 4500, end: 5000, text: 'a', x: 0.5, y: 0.5, size: 'normal', colour: 'white', box: false }]);
  assert.deepEqual(pts, [0, 1000, 3000, 3900, 4500, 10_000]);
  assert.equal(prevPoint(3000, pts), 1000);
  assert.equal(nextPoint(3000, pts, 10_000), 3900);
  assert.equal(nextPoint(10_000, pts, 10_000), 10_000);
});

test('Q / W delete left / right of the playhead in the piece under it', () => {
  const len = 10_000;
  const w = deleteSide([], [], 4000, len, 'right')!;
  assert.deepEqual(w, { splits: [4000], cuts: [{ start: 4000, end: 10_000 }] });
  const q = deleteSide([2000], [], 6000, len, 'left')!;
  assert.deepEqual(q, { splits: [2000, 6000], cuts: [{ start: 2000, end: 6000 }] });
  assert.equal(deleteSide([], [{ start: 2000, end: 6000 }], 3000, len, 'left'), null);
  assert.equal(deleteSide([2000], [], 2050, len, 'left'), null);
  assert.equal(deleteSide([], [], 500, len, 'right'), null);
});

test('set a piece\'s speed, pieces carry it, lengths after cuts and speeds', () => {
  const len = 10_000;
  let speeds = setSpeed([], { start: 3000, end: 6000 }, 2)!;
  assert.deepEqual(speeds, [{ start: 3000, end: 6000, speed: 2 }]);
  assert.deepEqual(pieces([3000, 6000], [], len, speeds).map((p) => [p.start, p.speed, pieceLength(p)]), [[0, 1, 3000], [3000, 2, 1500], [6000, 1, 4000]]);
  assert.equal(speedAt(4000, speeds), 2);
  assert.equal(speedAt(6000, speeds), 1);
  assert.deepEqual(pieces([3000, 4500, 6000], [], len, speeds).map((p) => p.speed), [1, 2, 2, 1]);
  speeds = setSpeed(speeds, { start: 4500, end: 6000 }, 1)!;
  assert.deepEqual(speeds, [{ start: 3000, end: 4500, speed: 2 }]);
  speeds = setSpeed(speeds, { start: 3000, end: 4500 }, 1.25)!;
  assert.deepEqual(speeds, [{ start: 3000, end: 4500, speed: 1.25 }]);
  assert.deepEqual(setSpeed(speeds, { start: 0, end: 3000 }, 4), [{ start: 0, end: 3000, speed: 4 }, { start: 3000, end: 4500, speed: 1.25 }]);
  for (const bad of [0.4, 4.5, 1.234]) assert.equal(setSpeed(speeds, { start: 0, end: 3000 }, bad), null);
  const sp = [{ start: 4000, end: 6000, speed: 2 }];
  const cuts = [{ start: 5000, end: 5500 }];
  assert.deepEqual([5000, 5200, 6000, 8000].map((t) => afterEdits(t, cuts, sp)), [4500, 4500, 4750, 6750]);
  assert.equal(lengthAfterEdits(len, cuts, sp), 8750);
  assert.equal(lengthAfterEdits(len, cuts, []), lengthAfter(len, cuts));
});

test('filmTiles (unit 92): tiles keep their width, show the frame at their own time, only inside the view', () => {
  const all = filmTiles({ start: 0, end: 20_000 }, { from: 0, to: 10_000 }, 1000, 100, 2000, 10);
  assert.deepEqual(all.map((t) => t.left), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900], 'only the 10 tiles in view, not all 20');
  assert.deepEqual(all.map((t) => t.frame), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  const late = filmTiles({ start: 0, end: 20_000 }, { from: 15_000, to: 25_000 }, 1000, 100, 2000, 10);
  assert.deepEqual(late.map((t) => [t.left, t.frame]), [[1500, 7], [1600, 8], [1700, 8], [1800, 9], [1900, 9]]);
  assert.deepEqual(filmTiles({ start: 3000, end: 3500 }, { from: 0, to: 10_000 }, 1000, 100, 2000, 10), [{ left: 0, frame: 1 }]);
  assert.deepEqual(filmTiles({ start: 0, end: 0 }, { from: 0, to: 10_000 }, 1000, 100, 2000, 10), []);
});

test('a hidden line is saved as hidden, counts as edited and is not on screen', () => {
  const lines: EditLine[] = withEdits(ORIG, { '1': { hidden: true } });
  assert.deepEqual(editsOf(lines, ORIG), { '1': { hidden: true } });
  assert.equal(isEdited(lines[0]!, ORIG[0]!), true);
  assert.equal(lineAt(lines, 1500), -1);
});

test('trimPiece cuts inward, keeps again outward over a deleted neighbour, stops at a kept one', () => {
  const len = 10_000;
  const all = pieces([5000], [], len);
  assert.deepEqual(trimPiece([], all, all[0]!, 'end', 4000, len), { cuts: [{ start: 4000, end: 5000 }], start: 0 });
  assert.deepEqual(trimPiece([], all, all[0]!, 'end', 7000, len), { cuts: [], start: 0 });
  assert.deepEqual(trimPiece([], all, all[1]!, 'start', 6000, len), { cuts: [{ start: 5000, end: 6000 }], start: 6000 });
  const cut = [{ start: 4000, end: 5000 }];
  const after = pieces([5000], cut, len);
  assert.deepEqual(trimPiece(cut, after, after[0]!, 'end', 4500, len), { cuts: [{ start: 4500, end: 5000 }], start: 0 });
  assert.deepEqual(trimPiece(cut, after, after[0]!, 'end', 4950, len), { cuts: [], start: 0 });
  // Less than 1 s of the part would stay: refused.
  assert.equal(trimPiece([{ start: 5000, end: 10_000 }], pieces([5000], [{ start: 5000, end: 10_000 }], len), { start: 0, end: 5000, deleted: false, speed: 1 }, 'end', 500, len), null);
});

test('shownRect: picture crop, then crop strip or zoom inside it', () => {
  const r = (o: object) => Object.values(shownRect(o as never)).map((n) => Math.round(n * 1000) / 1000);
  assert.deepEqual(r({}), [0, 0, 1, 1]);
  assert.deepEqual(r({ crop: { x: 0, y: 0.2, w: 1, h: 0.5 } }), [0, 0.2, 1, 0.5]);
  assert.deepEqual(r({ crop: { x: 0, y: 0.2, w: 1, h: 0.5 }, hide: 'crop', band: { top: 0.8, height: 0.1 } }), [0, 0.2, 1, 0.4]);
  assert.deepEqual(r({ hide: 'crop', band: { top: 0.1, height: 0.1 } }), [0, 0.2, 1, 0.8]);
  assert.deepEqual(r({ hide: 'zoom', band: { top: 0.86, height: 0.08 } }), [0.075, 0, 0.85, 0.85]);
});
