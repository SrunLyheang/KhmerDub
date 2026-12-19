import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, reconcile, setFixed } from './issues.js';

const ep = { id: 'ep01', status: 'done' as const, missingClips: 2, audit: 'Cliffhanger skipped: no key · 1 sync flags' };
const sync = { flagged: [{ line: 3, start: 10, end: 12, flags: ['overflow'], detail: { overflow: 1.4 } }], missingSpeech: [{ start: 50, end: 51.5 }] };
const cues = [{ n: 1, zh: '你好', km: 'សួស្តី' }, { n: 2, zh: '好', km: 'พยัก' }, { n: 3, zh: '走', km: '' }];

test('collect finds sync, clip, cliffhanger and translation problems', () => {
  const { issues, known } = collect(ep, sync, cues);
  assert.deepEqual(issues.map((i) => i.key).sort(), [
    'ep01:cliffhanger:all:cliffhangerSkipped', 'ep01:clips:all:missingClips', 'ep01:sync:g50:missingSpeech',
    'ep01:sync:l3:overflow', 'ep01:translation:l2:thai', 'ep01:translation:l3:emptyLine',
  ]);
  assert.equal(issues.find((i) => i.flag === 'cliffhangerSkipped')!.note, 'no key');
  assert.equal(issues.find((i) => i.key === 'ep01:sync:l3:overflow')!.severe, true);
  assert.equal(known.length, 4);
});

test('a line issue carries its cue time in the part (seconds), when the cue has one', () => {
  const timed = [{ n: 1, start: 1000, end: 2000, zh: '你好', km: 'សួស្តី' }, { n: 2, start: 2500, end: 4000, zh: '好', km: 'พยัก' }, { n: 3, start: 4200, end: 6400, zh: '走', km: '' }];
  const { issues } = collect(ep, sync, timed);
  assert.deepEqual(issues.find((i) => i.key === 'ep01:sync:l3:overflow')!.at, { start: 4.2, end: 6.4 });
  assert.deepEqual(issues.find((i) => i.key === 'ep01:translation:l2:thai')!.at, { start: 2.5, end: 4 });
  assert.equal(issues.find((i) => i.key === 'ep01:sync:g50:missingSpeech')!.at, undefined);
  assert.equal(collect(ep, sync, cues).issues.find((i) => i.key === 'ep01:sync:l3:overflow')!.at, undefined);
});

test('a part with nothing readable judges nothing', () => {
  assert.deepEqual(collect({ ...ep, status: 'running' }, undefined, undefined), { issues: [], known: [] });
});

test('gone issues become fixed by themselves, come back open, and a ticked one stays ticked', () => {
  const a = collect(ep, sync, cues);
  let store = reconcile({}, a.issues, a.known, 't1');
  assert.equal(Object.keys(store).length, 6);
  const b = collect({ ...ep, missingClips: 0 }, sync, cues);
  store = reconcile(store, b.issues, b.known, 't2');
  assert.deepEqual([store['ep01:clips:all:missingClips']!.fixedAt, store['ep01:clips:all:missingClips']!.by], ['t2', 'auto']);
  store = reconcile(store, a.issues, a.known, 't3');
  assert.equal(store['ep01:clips:all:missingClips']!.fixedAt, undefined);
  store = setFixed(store, 'ep01:sync:l3:overflow', true, 't4');
  store = reconcile(store, a.issues, a.known, 't5');
  assert.deepEqual([store['ep01:sync:l3:overflow']!.fixedAt, store['ep01:sync:l3:overflow']!.by], ['t4', 'you']);
  assert.equal(setFixed(store, 'ep01:sync:l3:overflow', false, 't6')['ep01:sync:l3:overflow']!.fixedAt, undefined);
  assert.throws(() => setFixed(store, 'nope', true, 't'), /no such issue/);
});

test('an issue under a part we could not read is left alone', () => {
  const a = collect(ep, sync, cues);
  const store = reconcile({}, a.issues, a.known, 't1');
  const b = collect({ ...ep, status: 'running' }, undefined, undefined);
  assert.deepEqual(reconcile(store, b.issues, b.known, 't2'), store);
});

test('one gender on nearly every line is a voices problem; a mixed part or a short one is not', () => {
  const one = collect(ep, undefined, undefined, { lines: 46, male: 2, female: 44 });
  assert.deepEqual(one.issues.filter((i) => i.kind === 'voices').map((i) => [i.key, i.note]), [['ep01:voices:all:oneGender', "44 of 46 lines have the woman's voice"]]);
  assert.ok(one.known.includes('ep01:voices:'));
  assert.equal(collect(ep, undefined, undefined, { lines: 46, male: 13, female: 33 }).issues.some((i) => i.kind === 'voices'), false);
  assert.equal(collect(ep, undefined, undefined, { lines: 5, male: 5, female: 0 }).issues.some((i) => i.kind === 'voices'), false);
  assert.equal(collect(ep, undefined, undefined).known.includes('ep01:voices:'), false);
});

test('a Khmer line with no Khmer letter warns, unless its English words are names (used more than 5 times); English movies are not flagged', () => {
  const lines = [
    { n: 1, zh: '好', km: 'nodded' },
    ...Array.from({ length: 6 }, (_, i) => ({ n: 10 + i, zh: '彪哥', km: 'Biao-ge' })),
    { n: 3, zh: '那就', km: '那就红薯' },
  ];
  const flags = (khmer: boolean) => collect(ep, undefined, lines, undefined, khmer).issues.filter((i) => i.kind === 'translation').map((i) => [i.line, i.flag, i.severe]);
  assert.deepEqual(flags(true), [[1, 'noKhmer', false], [3, 'thai', true]]);
  assert.deepEqual(flags(false), [[3, 'thai', true]]);
});
