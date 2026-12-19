import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineProblems, parseGlossary, promptFor, protectTerms, retranslateLine, viaGoogle } from './retranslate.js';
import type { Cue } from './review.js';

const cues: Cue[] = [1, 2, 3, 4].map((n) => ({ n, start: n * 1000, end: n * 1000 + 900, zh: `王总说${n}`, km: `ខ្មែរ${n}` }));
const glossary = parseGlossary('王总=លោកប្រធាន\nbad\n');
const json = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test('glossary and line checks', () => {
  assert.deepEqual(glossary, [['王总', 'លោកប្រធាន']]);
  assert.equal(lineProblems('សួស្តី').length, 0);
  assert.equal(lineProblems('  ').length, 1);
  assert.equal(lineProblems('ខ្ញុំพยัก').length, 1);
});

test('the prompt marks one line, shows its neighbours and the glossary', () => {
  const msgs = promptFor(cues, 1, glossary, 'STYLE');
  assert.match(msgs[1]!.content, />> 2\. 王总说2 => \?/);
  assert.match(msgs[1]!.content, /1\. 王总说1 => ខ្មែរ1/);
  assert.match(msgs[1]!.content, /4\. 王总说4/);
  assert.match(msgs[0]!.content, /STYLE[\s\S]*王总 = លោកប្រធាន/);
});

test('Google: glossary terms are swapped for tokens and restored', async () => {
  const p = protectTerms('王总来了', glossary);
  assert.equal(p.text.includes('王总'), false);
  assert.equal(p.restore('ZQ0Z មកដល់'), 'លោកប្រធាន មកដល់');
  let sent = '';
  const fake = (async (u: string) => {
    sent = u;
    return new Response(JSON.stringify([[['ZQ0Z មកហើយ', 'x']], null, 'zh-CN']));
  }) as unknown as typeof fetch;
  assert.equal(await viaGoogle('王总来了', 'zh', glossary, fake), 'លោកប្រធាន មកហើយ');
  assert.match(sent, /sl=zh&tl=km/);
});

test('retranslateLine: DeepSeek answer is used; Thai from either engine is refused', async () => {
  const deps = (km: string) => ({ key: 'k', glossary: '', style: '', sourceLanguage: 'zh', fetch: json({ choices: [{ message: { content: JSON.stringify({ km }) } }] }) });
  assert.equal(await retranslateLine(deps('សួស្តី'), 'deepseek', cues, 0), 'សួស្តី');
  await assert.rejects(retranslateLine(deps('พยัก'), 'deepseek', cues, 0), /usable/);
  const g = { key: undefined, glossary: '', style: '', sourceLanguage: 'zh', fetch: json([[['พยัก', 'x']]]) };
  await assert.rejects(retranslateLine(g, 'google', cues, 0), /Thai/);
  await assert.rejects(retranslateLine(g, 'google', cues, 9), /no such line/);
  await assert.rejects(retranslateLine(g, 'deepseek', cues, 0), /DeepSeek key/);
});

test('promptFor: maxLength adds a shorter-line request; without it the prompt is unchanged', () => {
  const plain = promptFor(cues, 1, glossary, 'STYLE');
  assert.deepEqual(promptFor(cues, 1, glossary, 'STYLE', undefined), plain);
  assert.doesNotMatch(plain[1]!.content, /too long/);
  const short = promptFor(cues, 1, glossary, 'STYLE', 12);
  assert.match(short[1]!.content, /about 12 Khmer letters or fewer/);
  assert.match(short[1]!.content, />> 2\. 王总说2 => \?/);
  assert.equal(short[0]!.content, plain[0]!.content);
});

test('retranslateLine: maxLength reaches DeepSeek; Google ignores it', async () => {
  let sent = '';
  const answer = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ km: 'ខ្លី' }) } }] });
  const spy = (async (_url: string, init?: RequestInit) => {
    sent = String(init?.body ?? '');
    return new Response(answer);
  }) as unknown as typeof fetch;
  const deps = { key: 'k', glossary: '', style: '', sourceLanguage: 'zh', fetch: spy };
  assert.equal(await retranslateLine(deps, 'deepseek', cues, 0, 9), 'ខ្លី');
  assert.match(sent, /about 9 Khmer letters or fewer/);
  await retranslateLine(deps, 'deepseek', cues, 0);
  assert.doesNotMatch(sent, /Khmer letters or fewer/);
  const g = { key: undefined, glossary: '', style: '', sourceLanguage: 'zh', fetch: json([[['សួស្តី', 'x']]]) };
  assert.equal(await retranslateLine(g, 'google', cues, 0, 9), 'សួស្តី');
});

test('promptFor: the flag reason is sent only when the line is flagged', () => {
  const plain = promptFor(cues, 1, glossary, 'STYLE');
  assert.doesNotMatch(plain[1]!.content, /flagged/);
  const why = promptFor(cues, 1, glossary, 'STYLE', undefined, 'Rushed. 2.3× more text per second.');
  assert.match(why[1]!.content, /flagged in the translation check: Rushed\. 2\.3×/);
});

test('promptFor: a flagged line repairs the edited draft, not the saved text', () => {
  const cues = [{ n: 1, start: 0, end: 1000, zh: '你好', km: 'saved' }] as Parameters<typeof promptFor>[0];
  assert.match(promptFor(cues, 0, [], '', undefined, 'Too long', 'draft')[1]!.content, /Current Khmer: draft/);
  assert.match(promptFor(cues, 0, [], '', undefined, 'Too long')[1]!.content, /Current Khmer: saved/);
});

test('promptFor: a draft is sent even when the line is not flagged', () => {
  const c = promptFor(cues, 1, glossary, 'STYLE', undefined, undefined, 'draft')[1]!.content;
  assert.match(c, /Current Khmer \(the owner's draft\): draft/);
  assert.doesNotMatch(c, /flagged/);
});
