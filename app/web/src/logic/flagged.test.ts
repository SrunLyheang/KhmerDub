import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clusters, flagContext, flagInfo, flagged, flagSeverity, shorterTarget } from './flagged.js';

const flagReason = (...a: Parameters<typeof flagInfo>) => flagInfo(...a)?.reason ?? null;

test('flagged, Chinese source: empty, shorter than the Chinese, over six times longer', () => {
  const zh = { zh: '你好吗朋友' };
  assert.ok(flagged(zh, ''));
  assert.ok(flagged(zh, '   '));
  assert.ok(flagged(zh, 'សួស'));
  assert.ok(!flagged(zh, 'សួស្តីបងប្អូន'));
  assert.equal(flagReason(zh, 'ក'.repeat(31)), 'Too long');
  assert.ok(!flagged(zh, 'ក'.repeat(30)));
  assert.ok(!flagged({ zh: '' }, 'anything'));
});

test('flagged, English source: a normal Khmer line is not flagged (it was, before: every line of an English movie)', () => {
  const en = { zh: 'Mu Qingyan stared at me speechlessly' };
  assert.equal(flagReason(en, 'មូឈីងយ៉ានសម្លឹងខ្ញុំដោយអស់ពាក្យ'), null);
  assert.equal(flagReason(en, 'មូ'), 'Too short');
  assert.equal(flagReason(en, 'ក'.repeat(91)), 'Too long');
});

test('flagged: Thai letters and names left in English letters', () => {
  const en = { zh: 'I nodded firmly Yeah I pointed at every little detail' };
  assert.equal(flagReason(en, 'ខ្ញុំพยักក្បាលយ៉ាងម៉ឺងម៉ាត់ អើ ខ្ញុំចង្អុលរាល់ព័ត៌មានលម្អិតតូចៗ'), 'Foreign letters');
  assert.equal(flagReason({ zh: 'Mu Qingyan froze' }, 'មូ Qingyan កកស្ងៀមភ្លាម'), 'English left in');
  const kms = [...Array(6).fill('Qingyan សួស្តី'), 'Qingyan froze ភ្លាម'];
  const ctx = flagContext(kms.map(() => ({ zh: '慕清妍' })), kms, '');
  assert.equal(flagReason({ zh: '慕清妍愣住了' }, 'មូ Qingyan កកស្ងៀមភ្លាម', false, ctx), null);
  assert.equal(flagReason({ zh: '慕清妍愣住了' }, 'Qingyan froze ភ្លាម', false, ctx), 'English left in');
  assert.equal(flagReason({ zh: '' }, 'พยัก'), 'Foreign letters');
  assert.equal(flagReason({ zh: '' }, 'ក្រុមគ្រួសារ పిలుస్తుందిម៉ាណាស្សា'), 'Foreign letters');
});

test('an English movie: English words are the translation, not "English left in"', () => {
  assert.equal(flagReason({ zh: '慕清妍愣住了' }, 'Mu Qingyan froze', true), null);
  assert.equal(flagReason({ zh: '慕清妍愣住了' }, 'Mu Qingyan froze'), 'English left in');
});

test('clusters counts letters a reader sees, spaces left out', () => {
  assert.equal(clusters('ក ក'), 2);
  assert.ok([1, 2].includes(clusters('ក្រ')));
  assert.equal(clusters('ក្រ ក្រ'), 2 * clusters('ក្រ'));
  assert.equal(clusters('   '), 0);
});

test('Chinese left in: flagged, in a Khmer movie and an English one', () => {
  const zh = { zh: '你好吗朋友' };
  assert.equal(flagReason(zh, 'សួស្តីបងប្អូន你'), 'Chinese left in');
  assert.equal(flagReason(zh, 'Hello friend 你', true), 'Chinese left in');
  assert.equal(flagReason({ zh: '' }, 'ក你'), 'Chinese left in');
  assert.equal(flagReason(zh, ''), 'Empty');
});

test('Glossary term missed: the term is in the Chinese but its Khmer is not in the line', () => {
  const ctx = flagContext([], [], '王总=លោកប្រធាន\n王=វ៉ាង\nnot a pair\n=ទទេ');
  assert.deepEqual(ctx.glossary, [['王总', 'លោកប្រធាន'], ['王', 'វ៉ាង']]);
  const cue = { zh: '王总来了' };
  const miss = flagInfo(cue, 'គាត់មកដល់ហើយ', false, ctx);
  assert.equal(miss?.reason, 'Glossary term missed');
  assert.match(miss!.detail, /王总/);
  assert.match(miss!.detail, /លោកប្រធាន/);
  assert.equal(flagReason(cue, 'លោកប្រធានមកដល់ហើយ', false, ctx), null);
  assert.equal(flagReason(cue, 'លោក ប្រធាន មកដល់ហើយ', false, ctx), null); // Spaces inside the term do not matter
  assert.equal(flagReason(cue, 'លោកប្រធានមកដល់ហើយ', false, ctx), null);
  // A term that is not in the Chinese is never asked for
  assert.equal(flagReason({ zh: '他来了' }, 'គាត់មកដល់ហើយ', false, ctx), null);
  assert.equal(flagReason(cue, 'គាត់មកដល់ហើយ'), null);
  assert.equal(flagReason(cue, 'He has arrived', true, ctx), null);
});

test('Rushed: far more text for its time slot than the part is used to', () => {
  const zh = '你好吗朋友你好吗朋友';
  const typical = (n: number) => ({ zh, start: n * 3000, end: n * 3000 + 2000 });
  const cues = Array.from({ length: 10 }, (_, i) => typical(i));
  const kms = cues.map(() => 'ក'.repeat(10));
  const ctx = flagContext(cues, kms, '');
  assert.equal(ctx.typical, 5);
  const win = { zh, start: 0, end: 2000 };
  const rushed = flagInfo(win, 'ក'.repeat(21), false, ctx);
  assert.equal(rushed?.reason, 'Rushed');
  assert.match(rushed!.detail, /2\.1×/);
  assert.equal(flagReason(win, 'ក'.repeat(20), false, ctx), null);
  assert.equal(flagReason(win, 'ក'.repeat(10), false, ctx), null);
  assert.equal(flagReason({ zh, start: 0, end: 500 }, 'ក'.repeat(20), false, ctx), null);
  assert.equal(flagReason(win, 'ក'.repeat(20)), null);
});

test('Rushed only when the line would still run when the next one starts', () => {
  const zh = '你好吗朋友你好吗朋友';
  const cues = Array.from({ length: 10 }, (_, i) => ({ zh, start: i * 10000, end: i * 10000 + 2000 }));
  const ctx = flagContext(cues, cues.map(() => 'ក'.repeat(10)), '');
  assert.equal(flagReason({ zh, start: 0, end: 2000 }, 'ក'.repeat(20), false, ctx), null);
  assert.equal(flagReason({ zh, start: 0, end: 2000 }, 'ក'.repeat(55), false, ctx), 'Rushed');
  assert.equal(flagReason({ zh, start: 90000, end: 92000 }, 'ក'.repeat(55), false, ctx), null);
});

test('Rushed needs enough lines to know what is usual', () => {
  const zh = '你好吗朋友你好吗朋友';
  const cues = Array.from({ length: 7 }, (_, i) => ({ zh, start: i * 3000, end: i * 3000 + 2000 }));
  const ctx = flagContext(cues, cues.map(() => 'ក'.repeat(10)), '');
  assert.equal(ctx.typical, null);
  assert.equal(flagReason({ zh, start: 0, end: 2000 }, 'ក'.repeat(40), false, ctx), null);
});

test('the median ignores lines that are too short or have too little text', () => {
  const zh = '你好吗朋友你好吗朋友';
  const cues = [
    ...Array.from({ length: 8 }, (_, i) => ({ zh, start: i * 3000, end: i * 3000 + 2000 })),
    { zh, start: 30000, end: 30300 },
    { zh, start: 40000, end: 42000 },
  ];
  const kms = [...Array.from({ length: 8 }, () => 'ក'.repeat(10)), 'ក'.repeat(40), 'ក'.repeat(3)];
  assert.equal(flagContext(cues, kms, '').typical, 5);
});

test('shorterTarget: the length that brings a rushed line under the flag', () => {
  const zh = '你好吗朋友你好吗朋友';
  const cues = Array.from({ length: 10 }, (_, i) => ({ zh, start: i * 3000, end: i * 3000 + 2000 }));
  const ctx = flagContext(cues, cues.map(() => 'ក'.repeat(10)), '');
  const win = { zh, start: 0, end: 2000 };
  assert.equal(shorterTarget(win, 'ក'.repeat(20), ctx), 12);
  assert.equal(shorterTarget(win, 'ក'.repeat(12), ctx), null);
  assert.equal(shorterTarget({ zh, start: 0, end: 500 }, 'ក'.repeat(20), ctx), null);
  assert.equal(shorterTarget(win, 'ក'.repeat(20)), null);
});

test('Question lost: the original asks, the line has no question mark', () => {
  const ask = { zh: '你来吗？' };
  assert.equal(flagReason(ask, 'អ្នកមកទេ'), 'Question lost');
  assert.equal(flagReason(ask, 'អ្នកមកទេ?'), null);
  assert.equal(flagReason(ask, 'អ្នកមកទេ？'), null);
  assert.equal(flagReason({ zh: '你来了' }, 'អ្នកមកហើយ'), null);
  assert.equal(flagReason({ zh: 'Are you coming?' }, 'តើអ្នកមកទេ'), 'Question lost');
});

test('shorterTarget counts letters, not clusters, because the prompt asks DeepSeek for letters', () => {
  const zh = '你好吗朋友你好吗朋友';
  const cues = Array.from({ length: 10 }, (_, i) => ({ zh, start: i * 3000, end: i * 3000 + 2000 }));
  const ctx = flagContext(cues, cues.map(() => 'ក'.repeat(10)), '');
  const km = 'កា'.repeat(20);
  assert.equal(shorterTarget({ zh, start: 0, end: 2000 }, km, ctx), 24);
});

test('Timing pasted in: two srt blocks merged into one line', () => {
  const en = { zh: 'but our boyfriends couldn\'t have been more different' };
  assert.equal(flagReason(en, 'តែសង្សារយើងខុសគ្នា... 3 00:00:04,780 --> 00:08,060 ធ្វើការនឿយណាស់'), 'Timing pasted in');
});

test('Stuck repeat: 4+ times in a row is flagged, 3 is a real line', () => {
  const zh = { zh: 'Mr. Sterling, Mr. Sterling, Mr. Sterling, Mr. Sterling' };
  const info = flagInfo(zh, 'លោកស្ទ័រលីង លោកស្ទ័រលីង លោកស្ទ័រលីង លោកស្ទ័រលីង');
  assert.equal(info?.reason, 'Stuck repeat');
  assert.match(info!.detail, /4 times/);
  assert.equal(flagReason({ zh: "" }, "ចុះគូយិនយិន? យិនយិនចេញទៅហើយ"), null);
  assert.equal(flagReason({ zh: 'Open the door! Open the door! Open the door' }, 'បើកទ្វារ! បើកទ្វារ! បើកទ្វារ'), null);
  assert.equal(flagReason({ zh: 'Cry, cry, cry' }, 'យំ យំ យំ'), null);
  assert.equal(flagReason({ zh: '' }, 'លោកស្ទ័រលីង'.repeat(4)), 'Stuck repeat');
});

test('Broken spelling: doubled vowel, a mark with no letter, a coeng with no consonant', () => {
  const en = { zh: "you've long since been dropped by El City's elite" };
  assert.equal(flagReason(en, 'ឯងត្រូវពួកអភិជនអែលស៊ីីធីបោះបង់យូរហើយ'), 'Broken spelling');
  assert.equal(flagReason(en, 'ឯងត្រូវពួកអភិជនអែលស៊ីធីបោះបង់យូរហើយ'), null);
  assert.equal(flagReason({ zh: '' }, 'ាក'), 'Broken spelling');
  assert.equal(flagReason({ zh: '' }, 'ក្ ខ'), 'Broken spelling');
  assert.equal(flagReason({ zh: '' }, 'សួស្តី,ាក'), 'Broken spelling');
  assert.equal(flagReason({ zh: '' }, 'សួស្តី។ាក'), 'Broken spelling');
  assert.equal(flagReason({ zh: '' }, 'ក្រុមហ៊ុនធំៗ។'), null);
});

test('Stuck repeat ignores laughter and long sounds', () => {
  assert.equal(flagReason({ zh: '' }, 'ហាហាហាហាហាហាហាហា'), null);
  assert.equal(flagReason({ zh: '' }, 'អូយយយយយយ'), null);
});

test('empty, Thai, Chinese and Rushed lines are red; the rest are amber', () => {
  const zh = { zh: '你好吗朋友' };
  const sev = (km: string) => flagSeverity(flagInfo(zh, km)!);
  assert.equal(sev(''), 'red');
  assert.equal(sev('สวัสดีครับเพื่อน'), 'red');
  assert.equal(sev('សួស្តី 朋友 បងប្អូន'), 'red');
  assert.equal(flagSeverity({ reason: 'Rushed', detail: '' }), 'red');
  assert.equal(sev('ក'.repeat(31)), 'amber');
  assert.equal(flagSeverity({ reason: 'Glossary term missed', detail: '' }), 'amber');
  assert.equal(flagSeverity({ reason: 'English left in', detail: '' }), 'amber');
});

test('Repeated line: the same source words as the line just before (spaces and punctuation aside, 2+ letters, at most 2 s apart)', () => {
  const cues = [
    { zh: '你去哪里？', start: 0, end: 1000 },
    { zh: '你去 哪里', start: 1000, end: 2000 },
    { zh: '好', start: 2000, end: 3000 },
    { zh: '好', start: 3000, end: 4000 },
    { zh: '你去哪里', start: 7000, end: 8000 },
  ];
  const kms = ['អ្នកទៅណា?', 'អ្នកទៅណា', 'បាទ', 'បាទ', 'អ្នកទៅណា'];
  const ctx = flagContext(cues, kms, '');
  assert.deepEqual([...ctx.repeats], [1000]);
  assert.equal(flagReason(cues[1]!, kms[1]!, false, ctx), 'Repeated line');
  assert.equal(flagReason(cues[0]!, kms[0]!, false, ctx), null);
});
