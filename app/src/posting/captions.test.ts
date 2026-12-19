import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultOptions } from '../render/options.js';
import { writeProgress } from '../core/progress.js';
import { checkBodies, checkSettings, checkTitles, DEFAULT_CAPTIONS, khmerDigits, makeCaptions, readOriginalTitle, render, saveOriginalTitle, storyLines, takesYoutube, titleLine, titlePrompt, withHistory, youtubeFullText, youtubeLayout } from './captions.js';

const ID = 'local-0a1b2c3d';
const EN = 'Days Before Her "Worthless" Husband Became a Billionaire';
const KM = 'មុនពេលប្តីគ្មានតម្លៃក្លាយជាមហាសេដ្ឋី';
const YT = 'អ្នកបើកឡានក្រីក្រ ដែលគេមើលងាយ តាមពិតជាកូនមហាសេដ្ឋី 😱';

test('the owner\'s caption: ភាគ in Khmer digits, both titles, 🎬, the note, hashtags on the next line', () => {
  assert.equal(khmerDigits(4), '៤');
  assert.equal(khmerDigits(12), '១២');
  assert.equal(
    render(DEFAULT_CAPTIONS, 4, { en: EN, km: KM }),
    '#khmer #សម្រាយរឿង #រឿងai #រឿងចិននិយាយខ្មែរ #movie',
  );
  assert.equal(render(DEFAULT_CAPTIONS, 4, { en: EN, km: KM }, false, 'facebook'), `[ រឿងខ្លី ] ភាគ៤ ${KM}\n${DEFAULT_CAPTIONS.hashtags.facebook}`);
  assert.equal(render({ ...DEFAULT_CAPTIONS, template: 'ភាគ{part} រឿង {titleKm} 🎬 (បកប្រែជាភាសាខ្មែរ)|{titleEn}' }, 1, { en: 'X', km: 'Y' }, false, 'facebook').split('\n')[0], '[ រឿងខ្លី ] ភាគ១ រឿង Y 🎬 (បកប្រែជាភាសាខ្មែរ)');
  assert.equal(render({ template: 'ភាគ{part} {titleKm}', hashtags: { tiktok: '', facebook: '#f', youtube: '' }, youtubeBody: '' }, 2, { en: 'X', km: 'Y' }, false, 'facebook'), '[ រឿងខ្លី ] ភាគ២ Y\n#f');
  assert.equal(render(DEFAULT_CAPTIONS, 2, { en: 'X', km: 'Y' }, false, 'youtube').split('\n')[0], 'ភាគ២ Y');
  assert.equal(render({ template: 'ភាគ{part}', hashtags: { tiktok: '#a #b #c #d #e #f', facebook: '', youtube: '' }, youtubeBody: '' }, 2, { en: 'X', km: 'Y' }), '#a #b #c #d #e');
  assert.equal(titleLine('ភាគ៤ A <b> 🎬\n#fyp'), 'ភាគ៤ A b 🎬');
  // Posted as one part: [FULL] instead of the part number; one part not marked full: neither.
  assert.equal(render(DEFAULT_CAPTIONS, null, { en: EN, km: KM }, true, 'facebook').split('\n')[0], `[ រឿងខ្លី ] ${KM}`);
  assert.equal(render(DEFAULT_CAPTIONS, null, { en: EN, km: KM }, false, 'facebook').split('\n')[0], `[ រឿងខ្លី ] ${KM}`);
});

test('settings and titles are checked', () => {
  assert.deepEqual(checkSettings({ template: ' ភាគ{part} {titleEn} ', hashtags: '#a   #ខ្មែរ' }), { template: 'ភាគ{part} {titleEn}', hashtags: { facebook: '#a #ខ្មែរ', tiktok: '#a #ខ្មែរ', youtube: '#a #ខ្មែរ' }, youtubeBody: DEFAULT_CAPTIONS.youtubeBody });
  assert.deepEqual(checkSettings({ template: 'ភាគ{part}', hashtags: { tiktok: '#t', facebook: ' #f  #g ' } }).hashtags, { facebook: '#f #g', tiktok: '#t', youtube: '' });
  assert.throws(() => checkSettings({ template: 'ភាគ{part}', hashtags: { facebook: 'nohash' } }), /Facebook: Each hashtag starts with #/);
  assert.throws(() => checkSettings({ template: '{titleEn}', hashtags: '' }), /needs \{part\}/);
  assert.throws(() => checkSettings({ template: 'ភាគ{part}', hashtags: '#ok nohash' }), /starts with #/);
  assert.throws(() => checkSettings({ template: 'ភាគ{part}\nmore', hashtags: '' }), /one line/);
  // The YouTube description is editable; empty means none, < > are refused.
  assert.equal(checkSettings({ template: 'ភាគ{part}', hashtags: '', youtubeBody: ' សួស្តី ' }).youtubeBody, 'សួស្តី');
  assert.throws(() => checkSettings({ template: 'ភាគ{part}', hashtags: '', youtubeBody: '<b>' }), /< or >/);
  assert.equal(checkTitles({ en: ' A  B ', km: 'ក' }, 'owner', new Date(0)).en, 'A B');
  assert.throws(() => checkTitles({ en: 'A', km: '' }, 'owner', new Date(0)), /Khmer title must/);
  assert.equal(checkTitles({ en: '', km: 'ក' }, 'owner', new Date(0)).km, 'ក');
  assert.throws(() => checkTitles({ en: '', km: 'ក' }, 'deepseek', new Date(0)), /Both titles/);
  assert.throws(() => checkTitles({ en: 'A #x', km: 'ក' }, 'owner', new Date(0)), /may not contain/);
  assert.equal(checkTitles({ en: 'A', km: 'ក' }, 'owner', new Date(0)).yt, undefined);
});

test('DeepSeek reads the saved title and the first Khmer lines of Part 1', () => {
  assert.deepEqual(storyLines('1\n00:00:01,000 --> 00:00:02,000\nសួស្តី\n\n2\n00:00:03,000 --> 00:00:04,000\nលាហើយ\n'), ['សួស្តី', 'លាហើយ']);
  const { system, user } = titlePrompt('逆袭千金', ['សួស្តី']);
  assert.match(system, /"en":"…","km":"…"}/);
  assert.match(user, /Saved title: 逆袭千金/);
  assert.match(user, /សួស្តី/);
});

test('the original title the owner pasted is saved and reaches the title prompt', async () => {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
  fs.mkdirSync(path.join(jobsDir, ID));
  assert.equal(readOriginalTitle(ID, jobsDir), '');
  assert.doesNotMatch(titlePrompt('逆袭千金', []).user, /Original title/);
  assert.equal(await saveOriginalTitle(ID, '  重生之我是首富 \n', jobsDir), '重生之我是首富');
  assert.equal(readOriginalTitle(ID, jobsDir), '重生之我是首富');
  assert.match(titlePrompt('#fyp #drama', [], readOriginalTitle(ID, jobsDir)).user, /^Original title of the film .*: 重生之我是首富\nSaved title: none/);
  await assert.rejects(saveOriginalTitle(ID, 'x'.repeat(201), jobsDir), /at most 200/);
});

async function movie(parts = 2) {
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
  await writeProgress(
    { videoId: ID, url: 'upload://x.mp4', title: '逆袭千金', durationSec: 600, createdAt: '2026-10-18T00:00:00.000Z', options: structuredClone(defaultOptions), episodes: Array.from({ length: parts }, (_, i) => ({ id: `ep0${i + 1}`, title: `Part ${i + 1}`, start: 0, end: 600, file: 'e', status: 'done' as const })) },
    jobsDir,
  );
  fs.mkdirSync(path.join(jobsDir, ID, 'out', 'ep01'), { recursive: true });
  fs.writeFileSync(path.join(jobsDir, ID, 'out', 'ep01', 'km.srt'), '1\n00:00:01,000 --> 00:00:02,000\nប្តីខ្ញុំក្រ\n');
  return jobsDir;
}

const BODIES = { tiktok: 'ប្តីក្រីក្រ ពិតជាមហាសេដ្ឋី 😱', facebook: 'នាងមិនដឹងទេថាប្តីរបស់នាងជានរណា។ តើអ្នកគិតថានាងនឹងធ្វើអ្វី?', youtube: 'រឿងរបស់ប្តីដែលគេមើលងាយ។ ចុច Subscribe!' };

function deepseek(bodies: unknown[] = [BODIES]) {
  const seen: { system: string; user: string; messages: number; thinking?: unknown }[] = [];
  let i = 0;
  const f = (async (_u: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { messages: { content: string }[]; thinking?: unknown };
    const system = body.messages[0]!.content;
    seen.push({ system, user: body.messages[1]!.content, messages: body.messages.length, thinking: body.thinking });
    const answer = system.startsWith('You name') ? { en: EN, km: KM, yt: YT } : bodies[Math.min(i++, bodies.length - 1)];
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, seen };
}

test('platformCaptions(): the caption line and the hashtags, and never a DeepSeek call', async () => {
  const jobsDir = await movie();
  const { f, seen } = deepseek();
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'captions.json'), key: () => 'sk-test-000000000000000000', fetch: f });
  const before = await c.platformCaptions(ID, 'ep04', '逆袭千金');
  assert.deepEqual(Object.keys(before.captions), ['facebook', 'tiktok']); // A part of a longer movie never goes to YouTube
  assert.equal(before.captions.tiktok, '#khmer #សម្រាយរឿង #រឿងai #រឿងចិននិយាយខ្មែរ #movie');
  assert.equal(seen.length, 0);
  // YouTube's title is written next to the Facebook one, never before it.
  await assert.rejects(c.writeTitles(ID, 'youtube'), /Facebook title first/);
  await c.writeTitles(ID);
  assert.equal((await c.titles(ID))!.yt, undefined);
  const after = await c.platformCaptions(ID, 'ep04', '逆袭千金');
  const head = `[ រឿងខ្លី ] ភាគ៤ ${KM}`;
  assert.equal(after.captions.tiktok, DEFAULT_CAPTIONS.hashtags.tiktok);
  assert.equal(after.captions.facebook, `${head}\n${DEFAULT_CAPTIONS.hashtags.facebook}`);
  assert.equal(seen.length, 1);
  const yt = await c.writeTitles(ID, 'youtube');
  assert.deepEqual([yt.en, yt.km, yt.yt], [EN, KM, YT]);
  assert.match(seen.at(-1)!.system, /for YouTube in Cambodia[\s\S]*never a question/);
  assert.match(seen.at(-1)!.user, new RegExp(`short Khmer title \\(for Facebook, do not copy it\\): ${KM}`));
  assert.doesNotMatch(seen[0]!.system, /"yt"/);
  assert.equal((await c.writeTitles(ID)).yt, YT);
  assert.deepEqual(seen.map((s) => s.thinking), seen.map(() => ({ type: 'disabled' })));
  await c.saveSettings({ template: 'ភាគ{part} {titleKm}', hashtags: { tiktok: '#a', facebook: '', youtube: '#y' } });
  const own = await c.platformCaptions(ID, 'ep01', 'x');
  assert.equal(own.captions.tiktok, '#a');
  assert.equal(own.captions.facebook, `[ រឿងខ្លី ] ភាគ១ ${KM}`);
  assert.match(own.captions.youtube!, new RegExp(`^ភាគ១ ${YT}\n#y\nចំណងជើងរឿង : ${KM} `));
  assert.equal((await c.saveTitles(ID, { en: 'B', km: 'គ' })).yt, YT);
});

test('savePartTexts(): the owner\'s texts win for that part until the title changes; empty goes back; no Thai', async () => {
  const jobsDir = await movie();
  let t = 0;
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'captions.json'), key: () => '', now: () => new Date(++t * 1000) });
  await c.saveTitles(ID, { en: '', km: 'ក' });
  await c.savePartTexts(ID, 'ep04', { facebook: '  ចំណងជើងខ្ញុំ  ' });
  const mine = await c.platformCaptions(ID, 'ep04', 'x');
  assert.equal(mine.captions.facebook, 'ចំណងជើងខ្ញុំ');
  assert.equal(mine.captions.tiktok, DEFAULT_CAPTIONS.hashtags.tiktok);
  assert.notEqual((await c.platformCaptions(ID, 'ep01', 'x')).captions.facebook, 'ចំណងជើងខ្ញុំ');
  await assert.rejects(c.savePartTexts(ID, 'ep04', { facebook: 'สวัสดี' }), /Thai/);
  await c.saveTitles(ID, { en: '', km: 'គ' });
  assert.match((await c.platformCaptions(ID, 'ep04', 'x')).captions.facebook!, /គ/);
  await c.savePartTexts(ID, 'ep04', { facebook: 'ខ' });
  await c.savePartTexts(ID, 'ep04', {});
  assert.match((await c.platformCaptions(ID, 'ep04', 'x')).captions.facebook!, /គ/);
});

test('youtubeDescription(): DeepSeek writes it only when asked; a bad answer is sent back; no key says so', async () => {
  const jobsDir = await movie();
  const once = deepseek([{ youtube: 'English only' }, BODIES]);
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'c.json'), key: () => 'sk-test-000000000000000000', fetch: once.f });
  await c.writeTitles(ID);
  assert.equal(await c.youtubeDescription(ID, 'full'), youtubeLayout(KM, BODIES.youtube, DEFAULT_CAPTIONS.hashtags.youtube, true));
  assert.equal(once.seen.at(-1)!.messages, 4);
  const jobs2 = await movie();
  const noKey = makeCaptions({ jobsDir: jobs2, file: path.join(jobs2, 'c.json'), key: () => undefined });
  await assert.rejects(noKey.youtubeDescription(ID, 'full'), /DeepSeek key/);
});

test('platformCaptions(): [FULL] for one part of 12 minutes or longer, or when the owner asks; the full video only YouTube', async () => {
  const jobsDir = await movie(1);
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'c.json'), key: () => undefined });
  const one = await c.platformCaptions(ID, 'ep01', '逆袭千金');
  assert.equal(one.captions.facebook!.split('\n')[0], '[ រឿងខ្លី ] 逆袭千金');
  assert.deepEqual([one.full, one.fullChoice], [false, true]);
  assert.deepEqual(Object.keys(one.captions), ['facebook', 'tiktok', 'youtube']);
  assert.equal(one.captions.youtube, `逆袭千金\n${youtubeLayout('逆袭千金', '', DEFAULT_CAPTIONS.hashtags.youtube, true)}`);
  assert.equal((await c.platformCaptions(ID, 'ep01', '逆袭千金', true)).captions.facebook!.split('\n')[0], '[ រឿងខ្លី ] 逆袭千金');

  const jobs2 = await movie(2);
  const k = makeCaptions({ jobsDir: jobs2, file: path.join(jobs2, 'c.json'), key: () => undefined });
  const full = await k.platformCaptions(ID, 'full', '逆袭千金');
  assert.deepEqual(Object.keys(full.captions), ['youtube']);
  assert.equal(full.captions.youtube, `[FULL] 逆袭千金\n${youtubeLayout('逆袭千金', '', DEFAULT_CAPTIONS.hashtags.youtube, true)}`);
});

test('checkBodies: Khmer, within the limit, no hashtags, no Thai, no < > on YouTube, every platform asked', () => {
  assert.deepEqual(checkBodies(BODIES, ['facebook', 'tiktok', 'youtube']), []);
  assert.match(checkBodies({ tiktok: 'ក'.repeat(151) }, ['tiktok']).join(), /at most 150/);
  assert.match(checkBodies({ tiktok: 'ក #fyp' }, ['tiktok']).join(), /hashtag/);
  assert.match(checkBodies({ tiktok: 'ក พยัก' }, ['tiktok']).join(), /Thai/);
  assert.match(checkBodies({ tiktok: 'hello' }, ['tiktok']).join(), /not in Khmer/);
  assert.match(checkBodies({ youtube: 'ក <b>' }, ['youtube']).join(), /< or >/);
  assert.match(checkBodies({ tiktok: 'ក' }, ['tiktok', 'facebook']).join(), /"facebook" is missing/);
  assert.match(checkBodies([], ['tiktok']).join(), /JSON object/);
});

test('the full video on YouTube: a Khmer title (English too when both fit 100), a Khmer description', () => {
  const t = youtubeFullText({ en: 'The Hidden Heir', km: 'អ្នកស្នងមរតកសម្ងាត់' });
  assert.equal(t.title, 'អ្នកស្នងមរតកសម្ងាត់ | The Hidden Heir');
  assert.equal(t.caption, youtubeLayout('អ្នកស្នងមរតកសម្ងាត់', '', DEFAULT_CAPTIONS.hashtags.youtube, true));
  assert.ok(t.caption.startsWith('#រឿងពេញ') && t.caption.includes('\nចំណងជើងរឿង : អ្នកស្នងមរតកសម្ងាត់ មួយរឿងពេញ រឿងចិននិយាយខ្មែរ\n\n📌'));
  assert.equal(youtubeFullText({ en: 'E'.repeat(60), km: 'ក'.repeat(60) }).title, 'ក'.repeat(60));
  const fixed = { ...DEFAULT_CAPTIONS, hashtags: { ...DEFAULT_CAPTIONS.hashtags, youtube: '#mine' }, youtubeBody: 'Mine' };
  assert.equal(youtubeFullText({ en: 'A', km: 'ក' }, fixed).caption, '#mine\nចំណងជើងរឿង : ក មួយរឿងពេញ រឿងចិននិយាយខ្មែរ\n\nMine');
  assert.equal(youtubeLayout('ក', 'From DeepSeek', '', true, fixed), 'ចំណងជើងរឿង : ក មួយរឿងពេញ រឿងចិននិយាយខ្មែរ\n\nFrom DeepSeek');
});

test('takesYoutube(): a one-part movie, or any part (unit 76: posting cuts a longer one to a Short)', () => {
  const ep = (id: string, start: number, end: number, status = 'done') => ({ id, status, start, end });
  const movie = { episodes: [ep('ep01', 0, 180), ep('ep02', 180, 400)] };
  assert.equal(takesYoutube(movie, 'ep01'), true);
  assert.equal(takesYoutube(movie, 'ep02'), true);
  assert.equal(takesYoutube(movie, 'ep03'), false);
  assert.equal(takesYoutube({ episodes: [ep('ep01', 0, 900)] }, 'ep01'), true);
  assert.equal(takesYoutube(null, 'ep01'), false);
});

test('source hashtags: found in a hashtag title; Facebook gets at most 3 of the owner tags, none of the uploader ones', async () => {
  const { sourceTags, isHashtagTitle, render, DEFAULT_CAPTIONS, titlePrompt } = await import('./captions.js');
  const title = '#ShortDramaReview#tiktok#fyp 🎬';
  assert.deepEqual(sourceTags(title), ['#ShortDramaReview', '#tiktok', '#fyp']);
  assert.ok(isHashtagTitle(title) && !isHashtagTitle('The CEO #1'));
  assert.ok(isHashtagTitle('TikTok video #7699452275995020558') && sourceTags('TikTok video #7699452275995020558').length === 0);
  const t = { en: 'A', km: 'ខ' };
  assert.match(render({ ...DEFAULT_CAPTIONS, hashtags: { ...DEFAULT_CAPTIONS.hashtags, facebook: '#a #b #c #d' } }, 1, t, false, 'facebook'), /\n#a #b #c$/);
  assert.doesNotMatch(render(DEFAULT_CAPTIONS, 1, t, false, 'tiktok'), /ShortDrama/);
  assert.doesNotMatch(titlePrompt(title, []).user, /Saved title: #/);
});

test('Facebook: an unspaced Khmer title too long for the post is cut to fit, keeping the part number', () => {
  const long = 'ក'.repeat(120);
  const first = render(DEFAULT_CAPTIONS, 12, { en: 'X', km: long }, false, 'facebook').split('\n')[0]!;
  assert.match(first, /^\[ រឿងខ្លី \] ភាគ១២ ក+$/);
  assert.ok(render(DEFAULT_CAPTIONS, 12, { en: 'X', km: long }, false, 'facebook').length <= 100);
  assert.match(render(DEFAULT_CAPTIONS, null, { en: 'X', km: long }, false, 'facebook'), /^\[ រឿងខ្លី \] ក+/);
});

test('titles: a YouTube title with no Khmer is refused; saves and DeepSeek calls queue per movie, keeping each edit', async () => {
  const jobsDir = await movie();
  let yt = 'An English title only';
  const f = (async (_u: string, init: RequestInit) => {
    const system = (JSON.parse(init.body as string) as { messages: { content: string }[] }).messages[0]!.content;
    const answer = system.includes('for YouTube in Cambodia') ? { yt } : { en: EN, km: KM };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'c.json'), key: () => 'sk-test-000000000000000000', fetch: f });
  await Promise.all([c.writeTitles(ID), c.saveTitles(ID, { yt: YT })]);
  assert.deepEqual([(await c.titles(ID))!.km, (await c.titles(ID))!.yt], [KM, YT]);
  await assert.rejects(c.writeTitles(ID, 'youtube'), /YouTube title that could not be used/);
  yt = YT;
  await Promise.all([c.saveTitles(ID, { en: 'Other' }), c.saveTitles(ID, { km: 'គ' })]);
  const t = (await c.titles(ID))!;
  assert.deepEqual([t.en, t.km, t.yt], ['Other', 'គ', YT]);
});

test('withHistory keeps the replaced titles, newest first, at most 10, and skips an unchanged save', () => {
  const t = (km: string) => checkTitles({ en: 'A', km }, 'deepseek', new Date(0));
  assert.equal(withHistory(null, t('ក')).history, undefined);
  let cur = t('ក');
  for (const km of ['ខ', 'គ']) cur = withHistory(cur, t(km));
  assert.deepEqual(cur.history?.map((h) => h.km), ['ខ', 'ក']);
  assert.equal((cur.history![0] as Record<string, unknown>).history, undefined);
  assert.equal(withHistory(cur, t('គ')).history?.length, 2);
  for (let i = 0; i < 12; i++) cur = withHistory(cur, t(`ឃ${i}`));
  assert.equal(cur.history?.length, 10);
});

test('title options: three come back, the first is saved, bad ones are dropped, the rest wait to be picked; an owner save keeps them', async () => {
  const jobsDir = await movie();
  let answer: unknown;
  const f = (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 })) as unknown as typeof fetch;
  const c = makeCaptions({ jobsDir, file: path.join(jobsDir, 'c.json'), key: () => 'sk-test-000000000000000000', fetch: f });
  answer = { options: [{ en: 'Bad', km: 'ภาษาไทย' }, { en: 'One', km: 'ប្តីក្រីក្រ' }, { en: 'Two', km: 'ប្រពន្ធថ្មី' }] };
  const t = await c.writeTitles(ID);
  assert.deepEqual([t.en, t.km], ['One', 'ប្តីក្រីក្រ']); // Thai never gets in
  assert.deepEqual(t.options, { facebook: [{ en: 'Two', km: 'ប្រពន្ធថ្មី' }] });
  assert.deepEqual((await c.saveTitles(ID, { km: 'ក' })).options, t.options);
  answer = { options: ['ក្មេងប្រុសរកឃើញ', 'English only', 'ក្មេងស្រីរកឃើញ'] };
  const y = await c.writeTitles(ID, 'youtube');
  assert.equal(y.yt, 'ក្មេងប្រុសរកឃើញ');
  assert.deepEqual(y.options, { facebook: [{ en: 'Two', km: 'ប្រពន្ធថ្មី' }], youtube: ['ក្មេងស្រីរកឃើញ'] });
  assert.ok(!('options' in (y.history?.[0] ?? {}))); // Options are never in the undo list
  // Nothing usable: refused, nothing changes.
  answer = { options: [{ en: 'Bad', km: 'English' }] };
  await assert.rejects(c.writeTitles(ID), /could not be used/);
  assert.equal((await c.titles(ID))!.yt, 'ក្មេងប្រុសរកឃើញ');
  answer = { en: 'Old', km: 'រឿងចាស់' };
  assert.equal((await c.writeTitles(ID)).km, 'រឿងចាស់');
});

test('render drops #hashtags from the title: only [ រឿងខ្លី ] and the owner\'s tags remain', () => {
  const out = render(DEFAULT_CAPTIONS, 1, { en: 'Rich Driver #fyp #ShortDrama', km: '' }, false, 'facebook');
  assert.equal(out, `[ រឿងខ្លី ] ភាគ១ Rich Driver\n${DEFAULT_CAPTIONS.hashtags.facebook}`);
});
