import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EPISODE_PRESETS, defaultOptions } from '../../../src/render/options.js';
import { chineseOnWhisper, afterDubOnly, changedSections, lengthPresetOf, optionErrors, sameOptions, spokenOf, spokenTranslatorNote, summaryRows, targetName, targetOf, VOICE_CHOICES, withSourceLanguage, withSpoken, withSubtitlesOnly, withTarget } from './options.js';
import { validateOptions } from '../../../src/render/options.js';

const opts = () => structuredClone(defaultOptions);
// The same value with every object's keys in reverse order.
const reversed = <T,>(v: T): T =>
  Array.isArray(v) ? (v.map(reversed) as T)
  : typeof v === 'object' && v !== null ? (Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) as T)
  : v;

test('lengthPresetOf finds a preset or says custom', () => {
  assert.equal(lengthPresetOf(opts().episodes, EPISODE_PRESETS), 'standard');
  assert.equal(lengthPresetOf({ minMin: 5, maxMin: 12, minRestMin: 2.5 }, EPISODE_PRESETS), 'custom');
});

test('sameOptions ignores key order', () => {
  const a = opts();
  const b = reversed(a);
  assert.ok(sameOptions(a, b));
  b.voice.rate = '+20%';
  assert.ok(!sameOptions(a, b));
});

test('changedSections names the sections that differ; key order does not count', () => {
  const base = opts();
  const voice = opts();
  voice.voice.rate = '+30%';
  const sub = opts();
  sub.subtitles.style = 'box';
  const both = opts();
  both.audio.slowVideo = false;
  both.translation.engine = 'google';
  const reordered = reversed(base);
  assert.deepEqual(changedSections(base, voice), ['voice']);
  assert.deepEqual(changedSections(base, sub), ['subtitles']);
  assert.deepEqual(changedSections(base, both).sort(), ['audio', 'translation']);
  assert.deepEqual(changedSections(base, reordered), []);
});

test('optionErrors: an engine that cannot hear the language, a bad custom length', () => {
  const o = opts();
  assert.deepEqual(optionErrors(o), []);
  o.recognition.sourceLanguage = 'ko';
  assert.match(optionErrors(o)[0]!.message, /FunASR can't recognise Korean/);
  o.recognition.sourceLanguage = 'auto';
  o.episodes = { minMin: 5, maxMin: 3, minRestMin: 2.5 };
  assert.deepEqual(optionErrors(o), [{ field: 'episodes', message: 'From must be less than To.' }]);
});

test('summaryRows gives the 7 rows', () => {
  const withFilmMusic = () => Object.assign(opts(), { audio: { ...opts().audio, separateVocals: true } });
  const rows = summaryRows(withFilmMusic(), { presets: EPISODE_PRESETS });
  assert.equal(rows.length, 7);
  assert.equal(rows[0]!.text, 'FunASR · Fun-ASR-Nano-2512 · Chinese · fix from on-screen text');
  assert.equal(rows[1]!.text, 'DeepSeek → Khmer');
  assert.equal(rows[2]!.text, 'Sreymom · +10% · one voice');
  assert.equal(rows[3]!.text, 'music kept 0.8× · voice sped up · video slowed');
  assert.equal(rows[4]!.text, 'outline, bottom');
  assert.equal(rows[5]!.text, 'off');
  assert.equal(rows[6]!.text, 'Standard 10–20 min');
  const o = opts();
  o.subtitles.hide = 'cover';
  o.recognition.llmCorrection = true;
  const r2 = summaryRows(o, { onePart: true });
  assert.equal(r2[0]!.text, 'FunASR · Fun-ASR-Nano-2512 · Chinese · AI line fix on · fix from on-screen text');
  assert.equal(r2[4]!.text, 'outline, on the strip');
  assert.equal(r2[5]!.text, 'cover (frosted soft) 78–90 %');
  assert.equal(r2[6]!.text, 'one part');
  const extras = withFilmMusic();
  extras.subtitles.balanced = true;
  extras.subtitles.raised = true;
  extras.subtitles.hold = true;
  extras.recognition.splitAtCuts = true;
  extras.audio.loudness = true;
  const r3 = summaryRows(extras);
  assert.equal(r3[0]!.text, 'FunASR · Fun-ASR-Nano-2512 · Chinese · new line at scene changes · fix from on-screen text');
  assert.equal(r3[3]!.text, 'music kept 0.8× · voice sped up · video slowed · loudness evened');
  assert.equal(r3[4]!.text, 'outline, bottom · even lines · clear of TikTok · held to read');
});

test('spokenOf / withSpoken: English and Chinese set a recognition the server accepts; other settings stay', () => {
  const o = opts();
  assert.equal(spokenOf(o), 'zh');
  const en = withSpoken(o, 'en');
  assert.equal(spokenOf(en), 'en');
  assert.deepEqual({ ...en, recognition: o.recognition }, o);
  assert.equal(o.recognition.engine, 'funasr');
  assert.doesNotThrow(() => validateOptions(en));
  assert.doesNotThrow(() => validateOptions(withSpoken(en, 'zh')));
  assert.equal(spokenOf(withSpoken(en, 'zh')), 'zh');
  const ja = { ...o, recognition: { ...o.recognition, sourceLanguage: 'ja' as const } };
  assert.equal(spokenOf(ja), 'other');
  assert.equal(withSpoken(en, 'en').recognition.llmCorrection, o.recognition.llmCorrection);
});

test('afterDubOnly (same rule as src/testing/testpart.ts): the look and loudness need only a burn; the voice does not', () => {
  const a = opts();
  const loud = opts();
  loud.audio.loudness = true;
  loud.subtitles.hold = true;
  assert.equal(afterDubOnly(a, loud), true);
  const voice = opts();
  voice.voice.rate = '+20%';
  assert.equal(afterDubOnly(a, voice), false);
  const music = opts();
  music.audio.music = { file: 'a.mp3', volume: 0.25 };
  assert.equal(afterDubOnly(a, music), true);
});

test('units 48-50: the hide row names the zoom, a measured blur strength and the glow; zoom far from an edge is an error', () => {
  const hideRow = (sub: Partial<ReturnType<typeof opts>['subtitles']>) => summaryRows({ ...opts(), subtitles: { ...opts().subtitles, ...sub } }).find((r) => r.key === 'hide')!.text;
  assert.equal(hideRow({ hide: 'zoom', band: { top: 0.85, height: 0.08 } }), 'zoom past it 85–93 %');
  assert.equal(hideRow({ hide: 'blur', band: { top: 0.8, height: 0.06 }, blurStrength: 0.17, glow: true }), 'blur 80–86 % · strength set for this movie · darkened behind lines');
  assert.equal(hideRow({ hide: 'blur', band: { top: 0.8, height: 0.06 } }), 'blur 80–86 %');
  const far = { ...opts(), subtitles: { ...opts().subtitles, hide: 'zoom' as const, band: { top: 0.5, height: 0.08 } } };
  assert.deepEqual(optionErrors(far).map((e) => e.field), ['hide']);
});

test('withTarget switches the language and the voice together; the server accepts both results; Khmer is never stored', () => {
  const en = withTarget(opts(), 'en');
  assert.deepEqual(en.target, { language: 'en' });
  assert.equal(en.voice.role, 'en-US-AvaNeural'); // A Khmer voice cannot read English
  assert.equal(targetOf(en), 'en');
  assert.equal(targetName(en), 'English');
  validateOptions(en);
  const back = withTarget(en, 'km');
  assert.equal('target' in back, false);
  assert.equal(back.voice.role, 'km-KH-SreymomNeural');
  assert.deepEqual(back, opts());
  validateOptions(back);
  const andrew = opts();
  andrew.voice.role = 'km-KH-PisethNeural';
  assert.equal(withTarget(andrew, 'km').voice.role, 'km-KH-PisethNeural');
  const english = withTarget(opts(), 'en');
  english.voice.role = 'en-US-AndrewNeural';
  assert.equal(withTarget(english, 'en').voice.role, 'en-US-AndrewNeural');
  assert.equal(targetName(opts()), 'Khmer');
});

test('English speech made into English is an error on the page, as on the server; the summary names the target and voice', () => {
  const o = withSpoken(withTarget(opts(), 'en'), 'en');
  assert.match(optionErrors(o).find((e) => e.field === 'language')?.message ?? '', /nothing to translate/);
  assert.throws(() => validateOptions(o), /nothing to translate/);
  assert.equal(optionErrors(withSpoken(withTarget(opts(), 'en'), 'zh')).length, 0);
  assert.equal(optionErrors(withSpoken(opts(), 'en')).length, 0);
  const rows = summaryRows(withTarget(opts(), 'en'));
  assert.match(rows.find((r) => r.key === 'translation')!.text, /→ English/);
  assert.match(rows.find((r) => r.key === 'voice')!.text, /^Ava /);
  assert.match(summaryRows(opts()).find((r) => r.key === 'translation')!.text, /→ Khmer/);
  assert.match(summaryRows(opts()).find((r) => r.key === 'voice')!.text, /^Sreymom /);
});

test('changing the language is never a burn-only change', () => {
  const km = opts();
  const en = withTarget(km, 'en');
  assert.equal(afterDubOnly(km, en), false);
  assert.ok(changedSections(km, en).includes('target'));
});

test('Subtitles only drops music, loudness and the hide, and the server accepts the result; off again removes it', () => {
  const o = opts();
  o.audio.music = { file: 'a.mp3', volume: 0.2 };
  o.audio.loudness = true;
  o.subtitles.hide = 'blur';
  o.subtitles.burn = false;
  const on = withSubtitlesOnly(o, true);
  assert.equal(on.voice.off, true);
  assert.equal(on.audio.music, undefined);
  assert.equal(on.audio.loudness, undefined);
  assert.equal(on.subtitles.hide, 'none');
  assert.equal(on.subtitles.burn, true);
  assert.deepEqual(validateOptions(on), on);
  assert.equal('off' in withSubtitlesOnly(on, false).voice, false);
  assert.equal(summaryRows(on).find((r) => r.key === 'sound')!.text, 'original sound');
});

test('spokenTranslatorNote: Chinese + Google + Khmer only', () => {
  const zh = withSpoken(opts(), 'zh');
  zh.translation.engine = 'google';
  assert.match(spokenTranslatorNote(zh), /local model/);
  zh.translation.engine = 'local-llm';
  assert.equal(spokenTranslatorNote(zh), '');
  const en = withSpoken(opts(), 'en');
  en.translation.engine = 'google';
  assert.equal(spokenTranslatorNote(en), '');
});

test('withSourceLanguage: Chinese moves a Whisper engine to FunASR; other engines and languages stay', () => {
  const whisper = withSpoken(opts(), 'en');
  for (const lang of ['zh-cn', 'zh-tw', 'yue'] as const) {
    const r = withSourceLanguage(whisper, lang);
    assert.deepEqual([r.recognition.engine, r.recognition.model, r.recognition.sourceLanguage], ['funasr', 'Fun-ASR-Nano-2512', lang]);
    assert.doesNotThrow(() => validateOptions(r));
  }
  assert.equal(withSourceLanguage(whisper, 'ja').recognition.engine, 'faster-whisper');
  const qwen = { ...opts(), recognition: { ...opts().recognition, engine: 'qwen-asr' as const, model: '1.7B' } };
  assert.equal(withSourceLanguage(qwen, 'zh-cn').recognition.engine, 'qwen-asr');
  assert.equal(whisper.recognition.engine, 'faster-whisper');
});

test('chineseOnWhisper: only a Chinese language on a Whisper engine', () => {
  const zh = opts();
  assert.equal(chineseOnWhisper(zh), false);
  const whisperZh = { ...zh, recognition: { ...zh.recognition, engine: 'faster-whisper' as const, model: 'large-v3-turbo' } };
  assert.equal(chineseOnWhisper(whisperZh), true);
  assert.equal(chineseOnWhisper(withSpoken(zh, 'en')), false);
});

test('my voice is listed for Khmer only, read as "My voice", and never with a voice per speaker', () => {
  assert.ok(VOICE_CHOICES.km.some((v) => v.value === 'my-voice'));
  assert.ok(!VOICE_CHOICES.en.some((v) => v.value === 'my-voice'));
  const mine = structuredClone(defaultOptions);
  mine.voice.role = 'my-voice';
  assert.deepEqual(optionErrors(mine), []);
  assert.match(summaryRows(mine).find((r) => r.key === 'voice')!.text, /^My voice · /);
  assert.equal(withTarget(mine, 'en').voice.role, 'en-US-AvaNeural');
  mine.voice.mode = 'auto';
  mine.speakers.diarize = true;
  assert.deepEqual(optionErrors(mine).map((e) => e.field), ['voice']);
  assert.throws(() => validateOptions(mine), /options\.voice\.mode/);
});
