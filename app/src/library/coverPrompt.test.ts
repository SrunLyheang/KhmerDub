import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { checkHook, checkStory, FULL_MOVIE, geminiText, LANDSCAPE, makeCoverPrompt, STYLE_TEXT, noHashtags, promptRequest, THUMBNAIL_PROMPT } from './coverPrompt.js';

const ID = 'local-0a1b2c3d';

test('DeepSeek tells the story and a hook; the Gemini prompt is short with មួយរឿងពេញ top left', () => {
  const { system, user } = promptRequest('逆袭千金', { en: 'The Chairman\'s Secret Wife', km: 'ភរិយាសម្ងាត់' }, ['ប្តីខ្ញុំក្រ']);
  assert.match(system, /\{"story":"…","hook":"…"\}/);
  assert.doesNotMatch(system, /headline/);
  assert.match(user, /English title: The Chairman's Secret Wife/);
  assert.match(geminiText('A story.'), new RegExp(`^A story\\.\\n\\n.*${STYLE_TEXT.anime}.*"${FULL_MOVIE}" in big bold letters at the top left\\. Copy the Khmer text exactly.*${LANDSCAPE}$`));
  assert.match(geminiText('A story.', 'បើមិន!', 'real'), /photorealistic.*If it helps, add the short line "បើមិន!"\..*16:9 landscape only/);
  assert.doesNotMatch(geminiText('A story.', '', 'real'), /anime|9:16/);
  assert.ok(geminiText('A story.', 'បើមិនដុតធូបនឹងស្លាប់!').length < 700);
  assert.doesNotMatch(promptRequest('#短剧 #drama #fyp', null, []).user, /Saved title|#/);
  assert.equal(noHashtags('#短剧，逆袭千金'), '，逆袭千金');
  assert.equal(noHashtags('#短剧#逆袭 千金'), '千金');
  assert.equal(noHashtags('C# Developer'), 'C# Developer');
  assert.throws(() => checkStory({ story: 'too short' }), /could not be used/);
  assert.equal(checkHook({ hook: ' បើមិនដុតធូបនឹងស្លាប់! ' }), 'បើមិនដុតធូបនឹងស្លាប់!');
  assert.equal(checkHook({ hook: 'English only' }), '');
  assert.equal(checkHook({ hook: 'บ้าน' }), '');
  assert.equal(checkHook({ hook: 'ក'.repeat(61) }), '');
  assert.equal(checkHook({ hook: 'Sale ក' }), '');
  assert.equal(checkStory({ story: ' ' + 'x'.repeat(50) + '  ' }), 'x'.repeat(50));
});

test('write: no key says how to add one; an answer is kept for the movie', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'Film', durationSec: 60, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'pending' }] }, jobsDir);
  await assert.rejects(makeCoverPrompt({ jobsDir, key: () => undefined }).write(ID), /DeepSeek key/);
  const bodies: { thinking?: unknown }[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ story: 'A poor student is mocked by her classmates until the chairman arrives and calls her his wife.' }) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const g = makeCoverPrompt({ jobsDir, key: () => 'sk-test-000000000000000000', fetch: f });
  const out = await g.write(ID);
  assert.deepEqual(bodies.map((b) => b.thinking), [{ type: 'disabled' }]);
  assert.equal(out.aspect, '16:9');
  assert.equal(out.style, 'anime');
  assert.equal(out.headline, FULL_MOVIE);
  assert.equal(out.prompt, geminiText('A poor student is mocked by her classmates until the chairman arrives and calls her his wife.'));
  assert.deepEqual(await g.last(ID), out);
  // The story is saved: writing again, even with no key, reuses it; only retell asks DeepSeek
  assert.equal(out.story, 'A poor student is mocked by her classmates until the chairman arrives and calls her his wife.');
  const again = await makeCoverPrompt({ jobsDir, key: () => undefined }).write(ID);
  assert.equal(again.prompt, out.prompt);
  const real = await makeCoverPrompt({ jobsDir, key: () => undefined }).write(ID, false, 'real'); // A new style reuses the saved story, no key needed
  assert.match(real.prompt, /photorealistic/);
  assert.equal(real.style, 'real');
  await makeCoverPrompt({ jobsDir, key: () => undefined }).write(ID, false, 'anime');
  await assert.rejects(makeCoverPrompt({ jobsDir, key: () => undefined }).write(ID, true), /DeepSeek key/);
});

test('write: DeepSeek writes the hook; an older prompt without one gets it once, keeping the story', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'Film', durationSec: 60, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'pending' }] }, jobsDir);
  const story = 'A mother must burn incense every night or her grandchild will die, while the family tries to stop her.';
  let calls = 0;
  const f = (async () => { calls++; return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ story: 'Another story that should not replace the saved one at all.', headline: 'បណ្ដោញព្រលឹងចៅ', hook: 'បើមិនដុតធូបនឹងស្លាប់!' }) } }] }), { status: 200 }); }) as unknown as typeof fetch;
  const { saveStory } = await import('./coverPrompt.js');
  await saveStory(ID, story, new Date(), jobsDir);
  const g = makeCoverPrompt({ jobsDir, key: () => 'sk-test-000000000000000000', fetch: f });
  const out = await g.write(ID);
  assert.equal(calls, 1);
  assert.equal(out.story, story);
  assert.equal(out.hook, 'បើមិនដុតធូបនឹងស្លាប់!');
  assert.equal(out.prompt, geminiText(story, 'បើមិនដុតធូបនឹងស្លាប់!'));
  assert.equal((await g.write(ID)).prompt, out.prompt);
  assert.equal(calls, 1);
});

test('the thumbnail prompt is the default; DeepSeek story prompt is its own button and is left with useDefault', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-'));
  await writeProgress({ videoId: ID, url: 'upload://x.mp4', title: 'Film', durationSec: 60, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: [{ id: 'ep01', title: 'Part 1', start: 0, end: 60, file: 'e', status: 'pending' }] }, jobsDir);
  const f = (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ story: 'A poor student is mocked by her classmates until the chairman arrives and calls her his wife.' }) } }] }), { status: 200 })) as unknown as typeof fetch;
  const g = makeCoverPrompt({ jobsDir, key: () => 'sk-test-000000000000000000', fetch: f });
  assert.equal((await g.current(ID)).prompt, THUMBNAIL_PROMPT);
  assert.match(THUMBNAIL_PROMPT, /Redesign and localize this YouTube thumbnail into Khmer/);
  await g.write(ID, false, 'anime', false);
  assert.equal((await g.current(ID)).prompt, THUMBNAIL_PROMPT);
  assert.equal((await g.write(ID)).kind, 'story');
  assert.equal((await g.current(ID)).kind, 'story');
  assert.equal((await g.useDefault(ID)).prompt, THUMBNAIL_PROMPT);
  assert.equal((await g.current(ID)).prompt, THUMBNAIL_PROMPT);
});
