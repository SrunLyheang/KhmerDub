import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTerm, applyEdits, checkGenders, checkGlossary, readCues, thaiLines } from './review.js';

test('checkGlossary trims, drops blank lines and ends with a newline', () => {
  assert.equal(checkGlossary(' a = b \n\n c=d\r\n'), 'a=b\nc=d\n');
  assert.equal(checkGlossary('  \n'), '');
});

test('checkGlossary names the bad line', () => {
  assert.throws(() => checkGlossary('a=b\nx'), /^Error: line 2:/);
  assert.throws(() => checkGlossary('a=b=c'), /^Error: line 1:/);
  assert.throws(() => checkGlossary('=b'), /line 1/);
  assert.throws(() => checkGlossary(`a=${'x'.repeat(101)}`), /line 1/);
  assert.throws(() => checkGlossary(5), /text: must be a string/);
});

test('never Thai: line edits, glossary terms and the whole glossary refuse Thai or Chinese letters', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nសួស្តី\n';
  const edit = (km: string) => applyEdits(srt, [{ n: 1, start: 1000, end: 2000, km }]);
  assert.throws(() => edit('ខ្ញុំพยักក្បាល'), /Thai/);
  assert.match(edit('ខ្ញុំងក់ក្បាល'), /ខ្ញុំងក់ក្បាល/);
  assert.throws(() => addTerm('', 'nodded', 'พยัก'), /Thai/);
  assert.throws(() => checkGlossary('nodded=พยัก\n'), /Thai/);
  assert.deepEqual(thaiLines([{ n: 1, km: 'សួស្តី' }, { n: 2, km: 'ខ្ញុំพยักក្បាល' }]), [2]);
  assert.deepEqual(thaiLines([{ n: 1, km: '那就红薯三百斤，四十斤猪肉' }, { n: 2, km: 'ធំ越ល្អ' }, { n: 3, km: 'សួស្តី？！' }]), [1, 2]);
});

test('an empty line is refused unless Allow empty lines is on, and then it stays empty and in place', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nសួស្តី\n\n2\n00:00:03,000 --> 00:00:04,000\nលាហើយ\n';
  const cues = [{ n: 1, start: 1000, end: 2000, km: ' ' }, { n: 2, start: 3000, end: 4000, km: 'លាហើយ' }];
  assert.throws(() => applyEdits(srt, cues), /line 1: the Khmer text is empty/);
  const out = applyEdits(srt, cues, true);
  assert.deepEqual(readCues(out, out).map((c) => [c.n, c.start, c.km]), [[1, 1000, ''], [2, 3000, 'លាហើយ']]);
  assert.throws(() => applyEdits(srt, [{ ...cues[0], km: 'พยัก' }, cues[1]], true), /Thai/); // Thai stays refused
});

test('checkGenders keeps only real lines marked male or female', () => {
  assert.deepEqual(checkGenders(undefined, 3), {});
  assert.deepEqual(checkGenders({ '1': 'male', '03': 'female' }, 3), { '1': 'male', '3': 'female' });
  assert.throws(() => checkGenders({ '4': 'male' }, 3), /no line 4/);
  assert.throws(() => checkGenders({ '1': 'man' }, 3), /line 1 must be/);
  assert.throws(() => checkGenders(['male'], 3), /must be/);
});
