import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chooseTracks, maxSections, merged, nearestMood, planMusic, planFile, problems, promptFor, readPlan, sectionTimes, type FreeTrack, type Section } from './musicPlan.js';
import type { Cue } from '../translate/review.js';

const cues: Cue[] = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, start: i * 10_000 + 1_000, end: i * 10_000 + 7_000, zh: `中${i + 1}`, km: `ខ្មែរ${i + 1}` }));
const answers = (...bodies: unknown[]) => {
  let i = 0;
  return (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]) } }] }))) as unknown as typeof fetch;
};

test('prompt: the moods, the 30 s rule, the limit and every line', () => {
  const [system, user] = promptFor(cues, 300);
  assert.match(system!.content, /tense, action, sad, romantic, happy, calm, mysterious/);
  assert.match(system!.content, /at least 30 seconds/);
  assert.match(user!.content, /^The episode is 300\.0 seconds: at most 5 sections, the first starting at line 1\./);
  assert.equal(system!.content, promptFor(cues.slice(1), 900)[0]!.content);
  assert.match(user!.content, /1\. \[1\.0-7\.0s\] 中1 \| ខ្មែរ1/);
  assert.equal(maxSections(30), 1);
  assert.equal(maxSections(3600), 24);
});

test('sections: start in the middle of the gap before their first line, end where the next starts', () => {
  const s = sectionTimes(cues, [{ from: 1, mood: 'calm' }, { from: 7, mood: 'tense' }, { from: 20, mood: 'sad' }], 300);
  assert.deepEqual(s, [{ start: 0, end: 59, mood: 'calm' }, { start: 59, end: 189, mood: 'tense' }, { start: 189, end: 300, mood: 'sad' }]);
  assert.deepEqual(merged([{ from: 1, mood: 'calm' }, { from: 5, mood: 'calm' }, { from: 9, mood: 'sad' }]), [{ from: 1, mood: 'calm' }, { from: 9, mood: 'sad' }]);
});

test('answer: a good one passes; each mistake is named for DeepSeek', () => {
  const ok = { sections: [{ from: 1, mood: 'calm' }, { from: 7, mood: 'tense' }, { from: 20, mood: 'sad' }] };
  assert.deepEqual(problems(ok, cues, 300), []);
  assert.match(problems({}, cues, 300).join(), /"sections"/);
  assert.match(problems({ sections: [{ from: 99, mood: 'calm' }] }, cues, 300).join(), /line number/);
  assert.match(problems({ sections: [{ from: 1, mood: 'angry' }] }, cues, 300).join(), /"mood" must be one of/);
  assert.match(problems({ sections: [{ from: 2, mood: 'calm' }] }, cues, 300).join(), /must start at line 1/);
  assert.match(problems({ sections: [{ from: 1, mood: 'calm' }, { from: 7, mood: 'sad' }, { from: 5, mood: 'tense' }] }, cues, 300).join(), /must start after line 7/);
  assert.match(problems({ sections: [{ from: 1, mood: 'calm' }, { from: 3, mood: 'sad' }] }, cues, 300).join(), /lasts only 19\.0 seconds/);
  const many = { sections: [1, 4, 7, 10, 13, 16].map((from, i) => ({ from, mood: i % 2 ? 'sad' : 'calm' })) };
  assert.match(problems(many, cues, 300).join(), /6 sections is too many for 300 seconds; use at most 5/);
  assert.deepEqual(problems({ sections: [{ from: 1, mood: 'calm' }, { from: 3, mood: 'calm' }, { from: 7, mood: 'sad' }] }, cues, 300), []);
});

test('nearest mood: itself, then the ring clockwise first; null when nothing has music', () => {
  const has = (list: string[]) => (m: string) => list.includes(m);
  assert.equal(nearestMood('sad', has(['sad', 'calm'])), 'sad');
  assert.equal(nearestMood('sad', has(['calm', 'mysterious'])), 'calm');
  assert.equal(nearestMood('tense', has(['action'])), 'action');
  assert.equal(nearestMood('happy', has([])), null);
});

const free: FreeTrack[] = [
  { file: 'Calm A.mp3', moods: ['calm'] },
  { file: 'Calm B.mp3', moods: ['calm', 'sad'] },
  { file: 'Tense A.mp3', moods: ['tense'] },
];
const sec = (mood: Section['mood'], start: number): Section => ({ start, end: start + 40, mood });

test('tracks: no repeat back to back, least used first, nearest mood marked, nothing at all fails', () => {
  const p = chooseTracks([sec('calm', 0), sec('calm', 40), sec('tense', 80), sec('calm', 120)], free);
  assert.deepEqual(p.map((s) => s.file), ['Calm A.mp3', 'Calm B.mp3', 'Tense A.mp3', 'Calm A.mp3']);
  const used = new Map([['Calm A.mp3', 3]]);
  assert.equal(chooseTracks([sec('calm', 0)], free, used)[0]!.file, 'Calm B.mp3', 'another part used Calm A a lot');
  const near = chooseTracks([sec('mysterious', 0)], free)[0]!;
  assert.deepEqual([near.mood, near.wanted, near.file], ['sad', 'mysterious', 'Calm B.mp3']);
  assert.equal(chooseTracks([sec('tense', 0), sec('tense', 40)], free)[1]!.file, 'Tense A.mp3', 'one track: it may repeat');
  assert.throws(() => chooseTracks([sec('calm', 0)], []), /no free music with moods/);
});

function musicDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-music-'));
  const moods: Record<string, unknown> = {};
  for (const t of [...free, { file: 'Paid.mp3', moods: ['sad'] }]) {
    fs.writeFileSync(path.join(dir, t.file), t.file);
    const st = fs.statSync(path.join(dir, t.file));
    moods[t.file] = { moods: t.moods, by: 'owner', size: st.size, mtime: Math.round(st.mtimeMs), at: 'x' };
  }
  fs.writeFileSync(path.join(dir, 'moods.json'), JSON.stringify(moods));
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify({ free: free.map((t) => t.file), popular: [] }));
  return dir;
}

test('plan: DeepSeek splits, tracks are chosen from free ones only, saved and reused while nothing changed', async () => {
  const dir = musicDir();
  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-job-'));
  let calls = 0;
  const fetch = (async (...a: Parameters<typeof globalThis.fetch>) => (calls++, answers({ sections: [{ from: 1, mood: 'sad' }, { from: 7, mood: 'tense' }] })(...a))) as typeof globalThis.fetch;
  const o = { jobDir: job, epId: 'ep01', cues, linesText: 'lines v1', durationSec: 300, musicDir: dir };
  const plan = await planMusic({ key: 'k', fetch }, o);
  assert.deepEqual(plan.sections.map((s) => [s.start, s.mood, s.file]), [[0, 'sad', 'Calm B.mp3'], [59, 'tense', 'Tense A.mp3']]);
  assert.ok(!plan.sections.some((s) => s.file === 'Paid.mp3'), 'a copyrighted track is never picked');
  assert.deepEqual(readPlan(job, 'ep01'), plan);
  assert.ok(fs.existsSync(planFile(job, 'ep01')));
  await planMusic({ key: 'k', fetch }, o);
  assert.equal(calls, 1, 'same lines and tracks: the plan is reused');
  await planMusic({ key: 'k', fetch }, { ...o, linesText: 'lines v2' });
  assert.equal(calls, 2, 'changed lines: planned again');
  await assert.rejects(planMusic({ key: 'k', fetch: answers({ sections: [] }) }, { ...o, linesText: 'v3' }), /could not split/);
  await assert.rejects(planMusic({ key: 'k', fetch }, { ...o, cues: [] }), /no subtitle lines/);
});

test('plan: a missing mood asks `fill` first (unit 80), then falls back to the nearest mood', async () => {
  const dir = musicDir();
  const job = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-job-'));
  const asked: string[][] = [];
  const plan = await planMusic({ key: 'k', fetch: answers({ sections: [{ from: 1, mood: 'happy' }] }) }, { jobDir: job, epId: 'ep02', cues, linesText: 'x', durationSec: 300, musicDir: dir, fill: async (m) => void asked.push(m) });
  assert.deepEqual(asked, [['happy']]);
  assert.equal(plan.sections[0]!.wanted, 'happy');
});
