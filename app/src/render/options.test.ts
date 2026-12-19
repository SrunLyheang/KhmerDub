import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type Options, bandFromCrop, bandToCrop, DEFAULT_MUSIC, defaultOptions, defaultsFor, ENGINE_MODELS, deletePreset, loadPresets, loadSettings, MAX_PRESETS, savePreset, saveSettings, validateFx, validateOptions } from './options.js';

function mutated(change: (o: any) => void): unknown {
  const o = structuredClone(defaultOptions);
  change(o);
  return o;
}

test('defaults are valid', () => {
  assert.deepEqual(validateOptions(defaultOptions), defaultOptions);
});

const broken: [string, (o: any) => void, RegExp][] = [
  ['unknown key', (o) => (o.voice.speed = 1), /options\.voice\.speed/],
  ['missing key', (o) => delete o.audio.slowVideo, /options\.audio\.slowVideo/],
  ['bad engine', (o) => (o.recognition.engine = 'whisperx'), /options\.recognition\.engine/],
  ['bad language', (o) => (o.recognition.sourceLanguage = 'fr'), /options\.recognition\.sourceLanguage/],
  ['bad role', (o) => (o.voice.role = 'en-US-Guy'), /options\.voice\.role/],
  ['rate without sign', (o) => (o.voice.rate = '10%'), /options\.voice\.rate/],
  ['volume without %', (o) => (o.voice.volume = '+10'), /options\.voice\.volume/],
  ['pitch in %', (o) => (o.voice.pitch = '+5%'), /options\.voice\.pitch/],
  ['not a boolean', (o) => (o.subtitles.burn = 'yes'), /options\.subtitles\.burn/],
  ['negative speaker count', (o) => (o.speakers.count = -1), /options\.speakers\.count/],
  ['minRest >= min', (o) => (o.episodes.minRestMin = 10), /options\.episodes/],
  ['min >= max', (o) => (o.episodes.maxMin = 10), /options\.episodes/],
  ['zero minRest', (o) => (o.episodes.minRestMin = 0), /options\.episodes/],
  ['auto without diarize', (o) => (o.voice.mode = 'auto'), /options\.speakers\.diarize/],
  ['single with diarize', (o) => (o.speakers.diarize = true), /options\.speakers\.diarize/],
  ['bad translator', (o) => (o.translation.engine = 'baidu'), /options\.translation\.engine/],
  ['my voice with a voice per speaker', (o) => { o.voice.role = 'my-voice'; o.voice.mode = 'auto'; o.speakers.diarize = true; }, /options\.voice\.mode/],
  ['my voice in English', (o) => { o.voice.role = 'my-voice'; o.target = { language: 'en' }; }, /options\.voice\.role/],
  ['music too quiet', (o) => (o.audio.backgroundVolume = 0.05), /options\.audio\.backgroundVolume/],
  ['music too loud', (o) => (o.audio.backgroundVolume = 4.5), /options\.audio\.backgroundVolume/],
  ['bad subtitle style', (o) => (o.subtitles.style = 'blur'), /options\.subtitles\.style/],
  ['bad subtitle position', (o) => (o.subtitles.position = 'middle'), /options\.subtitles\.position/],
  ['bad hide', (o) => (o.subtitles.hide = 'inpaint'), /options\.subtitles\.hide/],
  ['band too thin', (o) => (o.subtitles.band = { top: 0.5, height: 0.01 }), /options\.subtitles\.band/],
  ['band past the bottom', (o) => (o.subtitles.band = { top: 0.9, height: 0.2 }), /options\.subtitles\.band/],
  ['band missing a field', (o) => (o.subtitles.band = { top: 0.5 }), /options\.subtitles\.band\.height/],
];
for (const [name, change, field] of broken) {
  test(`rejects: ${name}`, () => assert.throws(() => validateOptions(mutated(change)), field));
}

test('new jobs default to DeepSeek and music 0.8; options saved before units 18/20 read as Google and 2.5', () => {
  assert.equal(defaultOptions.translation.engine, 'deepseek');
  assert.equal(defaultOptions.audio.backgroundVolume, 0.8);
  const old = mutated((o) => {
    delete o.translation;
    delete o.audio.backgroundVolume;
  });
  const o = validateOptions(old);
  assert.deepEqual(o.translation, { engine: 'google', review: false });
  assert.equal(o.audio.backgroundVolume, 2.5);
});

test('the translation check is off by default; options saved before unit 25 read as off', () => {
  assert.equal(defaultOptions.translation.review, false);
  const old = mutated((o) => {
    o.translation = { engine: 'deepseek' };
  });
  assert.deepEqual(validateOptions(old).translation, { engine: 'deepseek', review: false });
  assert.throws(() => validateOptions(mutated((o) => (o.translation.review = 'yes'))), /translation\.review/);
});

test('new jobs default to outline at the bottom; options saved before unit 20 read the same', () => {
  const band = { top: 0.78, height: 0.12 };
  assert.deepEqual(defaultOptions.subtitles, { burn: true, style: 'outline', position: 'bottom', hide: 'none', cover: 'frostedSoft', band, fx: { grade: 'auto', clean: 'sharpen', deband: true }, textSize: 'auto' });
  const o = validateOptions(mutated((o) => (o.subtitles = { burn: false })));
  assert.deepEqual(o.subtitles, { burn: false, style: 'outline', position: 'bottom', hide: 'none', cover: 'frostedSoft', band });
});

test('cover is accepted, a missing cover look reads as frostedSoft, a bad one is refused; jobs keep crop', () => {
  assert.equal(validateOptions(mutated((o) => (o.subtitles.hide = 'cover'))).subtitles.hide, 'cover');
  assert.equal(validateOptions(mutated((o) => delete o.subtitles.cover)).subtitles.cover, 'frostedSoft');
  assert.throws(() => validateOptions(mutated((o) => (o.subtitles.cover = 'glass'))), /subtitles\.cover/);
  assert.equal(validateOptions(mutated((o) => (o.subtitles.hide = 'crop'))).subtitles.hide, 'crop');
});

test('settings and presets that say crop load as cover', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crop-'));
  const crop = mutated((o) => ((o.subtitles.hide = 'crop'), delete o.subtitles.cover));
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(crop));
  assert.equal((await loadSettings(path.join(dir, 'settings.json'), [])).subtitles.hide, 'cover');
  await fs.writeFile(path.join(dir, 'presets.json'), JSON.stringify({ Old: crop }));
  const [p] = await loadPresets(path.join(dir, 'presets.json'));
  assert.ok(p && 'options' in p && p.options.subtitles.hide === 'cover' && p.options.subtitles.cover === 'frostedSoft');
});

test('accepts a consistent auto-voice setup', () => {
  validateOptions(mutated((o) => ((o.voice.mode = 'auto'), (o.speakers.diarize = true), (o.voice.pitch = '-5Hz'))));
});

test('settings round trip, missing file and invalid file', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'settings-'));
  const file = path.join(dir, 'settings.json');

  assert.deepEqual(await loadSettings(file, []), defaultOptions);

  assert.equal(validateOptions(mutated((o) => (o.voice.rate = 'auto'))).voice.rate, 'auto');
  const custom = validateOptions(mutated((o) => (o.voice.rate = '+10%')));
  await saveSettings(custom, file);
  assert.deepEqual(await loadSettings(file, []), custom);

  await fs.writeFile(file, '{"voice": 1}');
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await loadSettings(file, []), defaultOptions);
  } finally {
    console.warn = warn;
  }
});

test('presets (unit 27): 1-40 character names, at most 12, broken file means none, an outdated preset lists its error', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'presets-'));
  const file = path.join(dir, 'presets.json');
  await assert.rejects(savePreset('  ', defaultOptions, false, file), /name/);
  await assert.rejects(savePreset('x'.repeat(41), defaultOptions, false, file), /name/);
  for (let i = 0; i < MAX_PRESETS; i++) await savePreset(`P${i}`, defaultOptions, false, file);
  await assert.rejects(savePreset('one more', defaultOptions, false, file), /at most 12/);
  await savePreset('p0', defaultOptions, true, file);
  await deletePreset('P1', file);
  assert.equal((await loadPresets(file)).length, MAX_PRESETS - 1);

  await fs.writeFile(file, JSON.stringify({ Old: { ...defaultOptions, voice: { ...defaultOptions.voice, role: 'gone' } } }));
  const [old] = await loadPresets(file);
  assert.ok(old && 'error' in old && /voice\.role/.test(old.error));
  await fs.writeFile(file, '{ not json');
  assert.deepEqual(await loadPresets(file), []);
});

test('more engines, translators and languages; an engine that cannot hear the language is refused', () => {
  const pick = (engine: string, sourceLanguage: string, translator = 'microsoft') =>
    validateOptions(mutated((o) => ((o.recognition = { engine, sourceLanguage }), (o.translation.engine = translator))));
  assert.equal(pick('qwen-asr', 'ja', 'gemini').recognition.engine, 'qwen-asr');
  assert.equal(pick('gemini-asr', 'th', 'local-llm').translation.engine, 'local-llm');
  assert.equal(pick('funasr', 'yue').recognition.sourceLanguage, 'yue');
  assert.throws(() => pick('funasr', 'fr'), /funasr can't recognise "fr"/);
  assert.throws(() => pick('firered', 'ja'), /firered can't recognise "ja"/);
  assert.throws(() => pick('whisper.cpp', 'auto'), /recognition.engine: must be one of/);
  assert.throws(() => pick('funasr', 'xx'), /sourceLanguage: must be one of/);
});

test('model must belong to the engine; options saved before it read as the default model, no LLM correction', () => {
  const withModel = (engine: string, model: string) => validateOptions(mutated((o) => ((o.recognition.engine = engine), (o.recognition.model = model))));
  assert.equal(withModel('faster-whisper', 'tiny').recognition.model, 'tiny');
  assert.equal(withModel('gemini-asr', 'gemini-3.5-transcribe').recognition.model, 'gemini-3.5-transcribe');
  assert.throws(() => withModel('funasr', 'tiny'), /recognition.model: must be one of/);
  assert.throws(() => withModel('faster-whisper', 'tiny.en'), /recognition.model/);
  assert.throws(() => validateOptions(mutated((o) => (o.recognition.llmCorrection = 'yes'))), /llmCorrection/);
  for (const engine of ['faster-whisper', 'qwen-asr', 'firered']) {
    const old = validateOptions(mutated((o) => (o.recognition = { engine, sourceLanguage: 'auto' })));
    assert.deepEqual([old.recognition.model, old.recognition.llmCorrection], [ENGINE_MODELS[engine as keyof typeof ENGINE_MODELS][0], false]);
  }
});

test('modelFile points at the weights file, so a half-downloaded folder is not "downloaded"', async () => {
  const { modelFile } = await import('./options.js');
  assert.equal(modelFile('funasr', 'Fun-ASR-Nano-2512'), 'Fun-ASR-Nano-2512/model.pt');
  assert.equal(modelFile('qwen-asr', '1.7B'), 'models--Qwen--Qwen3-ASR-1.7B-hf/model.safetensors');
  assert.match(modelFile('faster-whisper', 'tiny')!, /\/model\.bin$/);
});

test('subtitles.logo takes a corner, refuses anything else, and stays absent when off', () => {
  for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
    const o = structuredClone(defaultOptions);
    o.subtitles.logo = corner;
    assert.equal(validateOptions(o).subtitles.logo, corner);
  }
  assert.equal('logo' in validateOptions(defaultOptions).subtitles, false);
  assert.throws(() => validateOptions({ ...defaultOptions, subtitles: { ...defaultOptions.subtitles, logo: 'middle' } }), /logo/);
});

test('episodes.onePart: true is kept, anything else is refused, and it stays absent when off', () => {
  const one = structuredClone(defaultOptions);
  one.episodes.onePart = true;
  assert.equal(validateOptions(one).episodes.onePart, true);
  assert.equal('onePart' in validateOptions(defaultOptions).episodes, false);
  assert.throws(() => validateOptions({ ...defaultOptions, episodes: { ...defaultOptions.episodes, onePart: false } }), /onePart/);
});

test('audio.loudness: true is kept, anything else is refused, and it stays absent when off', () => {
  const on = structuredClone(defaultOptions);
  on.audio.loudness = true;
  assert.equal(validateOptions(on).audio.loudness, true);
  assert.equal('loudness' in validateOptions(defaultOptions).audio, false);
  assert.throws(() => validateOptions({ ...defaultOptions, audio: { ...defaultOptions.audio, loudness: false } }), /audio\.loudness/);
});

test('subtitles.balanced: true is kept, anything else is refused, and it stays absent when off', () => {
  const on = structuredClone(defaultOptions);
  on.subtitles.balanced = true;
  assert.equal(validateOptions(on).subtitles.balanced, true);
  assert.equal('balanced' in validateOptions(defaultOptions).subtitles, false);
  assert.throws(() => validateOptions({ ...defaultOptions, subtitles: { ...defaultOptions.subtitles, balanced: 'yes' } }), /subtitles\.balanced/);
});

test('subtitles.raised: true is kept, anything else is refused, and it stays absent when off', () => {
  const on = structuredClone(defaultOptions);
  on.subtitles.raised = true;
  assert.equal(validateOptions(on).subtitles.raised, true);
  assert.equal('raised' in validateOptions(defaultOptions).subtitles, false);
  assert.throws(() => validateOptions({ ...defaultOptions, subtitles: { ...defaultOptions.subtitles, raised: false } }), /subtitles\.raised/);
});

test('recognition.splitAtCuts: true is kept, anything else is refused, and it stays absent when off', () => {
  const on = structuredClone(defaultOptions);
  on.recognition.splitAtCuts = true;
  assert.equal(validateOptions(on).recognition.splitAtCuts, true);
  assert.equal('splitAtCuts' in validateOptions(defaultOptions).recognition, false);
  assert.throws(() => validateOptions({ ...defaultOptions, recognition: { ...defaultOptions.recognition, splitAtCuts: false } }), /splitAtCuts/);
});

test('recognition.fixFromScreen (unit 134): on by default, absent on older jobs stays absent, false is refused', () => {
  assert.equal(validateOptions(defaultOptions).recognition.fixFromScreen, true);
  const old = structuredClone(defaultOptions);
  delete old.recognition.fixFromScreen;
  assert.equal('fixFromScreen' in validateOptions(old).recognition, false);
  assert.throws(() => validateOptions({ ...defaultOptions, recognition: { ...defaultOptions.recognition, fixFromScreen: false as unknown as true } }), /fixFromScreen/);
});

test('subtitles.hold: true is kept, anything else is refused, and it stays absent when off', () => {
  const on = structuredClone(defaultOptions);
  on.subtitles.hold = true;
  assert.equal(validateOptions(on).subtitles.hold, true);
  assert.equal('hold' in validateOptions(defaultOptions).subtitles, false);
  assert.throws(() => validateOptions({ ...defaultOptions, subtitles: { ...defaultOptions.subtitles, hold: 1 } }), /subtitles\.hold/);
});

test('units 48-50: blurStrength 0.10-0.25, glow only true, zoom only near an edge; options without them read as before', () => {
  const sub = (over: object) => ({ ...defaultOptions, subtitles: { ...defaultOptions.subtitles, ...over } });
  assert.equal(validateOptions(sub({ hide: 'blur', blurStrength: 0.17 })).subtitles.blurStrength, 0.17);
  assert.throws(() => validateOptions(sub({ blurStrength: 0.3 })), /blurStrength: must be 0.10-0.25/);
  assert.throws(() => validateOptions(sub({ blurStrength: '0.2' })), /blurStrength: must be a number/);
  assert.equal(validateOptions(sub({ glow: true })).subtitles.glow, true);
  assert.throws(() => validateOptions(sub({ glow: false })), /glow: must be true, or left out/);
  assert.equal(validateOptions(sub({ keep60: true })).subtitles.keep60, true);
  assert.throws(() => validateOptions(sub({ keep60: false })), /subtitles\.keep60: must be true, or left out/);
  assert.throws(() => validateOptions(sub({ keep60: 'yes' })), /subtitles\.keep60: must be true, or left out/);
  assert.equal('keep60' in validateOptions(sub({})).subtitles, false);
  assert.equal(validateOptions(sub({ hide: 'zoom', band: { top: 0.85, height: 0.08 } })).subtitles.hide, 'zoom');
  assert.equal(validateOptions(sub({ hide: 'zoom', band: { top: 0.02, height: 0.1 } })).subtitles.hide, 'zoom');
  assert.throws(() => validateOptions(sub({ hide: 'zoom', band: { top: 0.78, height: 0.12 } })), /too far from the edge/);
  const old = validateOptions(defaultOptions).subtitles;
  assert.deepEqual(['blurStrength' in old, 'glow' in old], [false, false]);
});

test('episodes.twoParts: true is kept, false or together with onePart is refused, and it stays absent when off', () => {
  const two = structuredClone(defaultOptions);
  two.episodes.twoParts = true;
  assert.equal(validateOptions(two).episodes.twoParts, true);
  assert.equal('twoParts' in validateOptions(defaultOptions).episodes, false);
  assert.throws(() => validateOptions({ ...defaultOptions, episodes: { ...defaultOptions.episodes, twoParts: false } }), /twoParts/);
  assert.throws(() => validateOptions({ ...defaultOptions, episodes: { ...defaultOptions.episodes, twoParts: true, onePart: true } }), /cannot both/);
});

test('episodes.cliffhanger: true is kept, false is refused, and it stays absent when off', () => {
  const c = structuredClone(defaultOptions);
  c.episodes.cliffhanger = true;
  assert.equal(validateOptions(c).episodes.cliffhanger, true);
  assert.equal('cliffhanger' in validateOptions(defaultOptions).episodes, false);
  assert.throws(() => validateOptions({ ...defaultOptions, episodes: { ...defaultOptions.episodes, cliffhanger: false } }), /cliffhanger/);
});

test('the default track is part of the defaults only where its file exists', async () => {
  assert.equal(defaultsFor([]).audio.music, undefined);
  assert.deepEqual(defaultsFor([]), defaultOptions);
  assert.deepEqual(defaultsFor(['x.mp3', DEFAULT_MUSIC.file]).audio.music, DEFAULT_MUSIC);
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'settings-')), 'settings.json');
  assert.equal((await loadSettings(file, [])).audio.music, undefined);
  assert.deepEqual((await loadSettings(file, [DEFAULT_MUSIC.file])).audio.music, DEFAULT_MUSIC);
  const checked = validateOptions(defaultOptions);
  assert.deepEqual(checked, defaultOptions);
  assert.ok(!('music' in checked.audio));
});

test('bandToCrop and bandFromCrop move a strip between the source frame and the cropped picture', () => {
  const crop = { x: 0, y: 0.342, w: 1, h: 0.317 };
  const c = bandToCrop({ top: 0.611, height: 0.04 }, crop)!;
  assert.equal(c.top.toFixed(3), '0.849');
  assert.equal(c.height.toFixed(3), '0.126');
  const back = bandFromCrop(c, crop);
  assert.ok(Math.abs(back.top - 0.611) < 1e-9 && Math.abs(back.height - 0.04) < 1e-9);
  assert.equal(bandToCrop({ top: 0.1, height: 0.05 }, crop), null);
  assert.equal(bandToCrop({ top: 0.7, height: 0.05 }, crop), null);
  assert.equal(bandToCrop({ top: 0.64, height: 0.06 }, crop), null);
  const half = bandToCrop({ top: 0.63, height: 0.05 }, crop)!;
  assert.ok(half.top >= 0 && half.height >= 0.03 && half.top + half.height <= 1 + 1e-9);
});

test('subtitles.template is optional; classic is never stored; a template needs the Outline style', () => {
  const plain = validateOptions(defaultOptions);
  assert.ok(!('template' in plain.subtitles));
  assert.deepEqual(validateOptions(mutated((o) => { o.subtitles.template = 'classic'; })), plain);
  for (const id of ['pop', 'dramaBox', 'gold', 'neon', 'rose'] as const) {
    const o = validateOptions(mutated((x) => { x.subtitles.template = id; }));
    assert.equal(o.subtitles.template, id);
    assert.deepEqual(validateOptions(o), o);
  }
  assert.throws(() => validateOptions(mutated((o) => { o.subtitles.template = 'nope'; })), /subtitles\.template/);
  assert.throws(() => validateOptions(mutated((o) => { o.subtitles.style = 'box'; o.subtitles.template = 'neon'; })), /subtitles\.template: a template sets its own look: style must be "outline"/);
  assert.equal(validateOptions(mutated((o) => { o.subtitles.style = 'box'; o.subtitles.template = 'classic'; })).subtitles.style, 'box');
});

test('raised is not a default; an old saved setting without it stays without it', () => {
  assert.ok(!('raised' in defaultOptions.subtitles));
  assert.ok(!('raised' in validateOptions(defaultOptions).subtitles));
});

test('validateFx: known choices pass, unknown ones and an empty object do not', () => {
  assert.deepEqual(validateFx({ fill: true, grade: 'auto', clean: 'denoise' }, 'fx'), { fill: true, grade: 'auto', clean: 'denoise' });
  assert.throws(() => validateFx({ grade: 'plaid' }, 'fx'), /grade: must be one of/);
  assert.throws(() => validateFx({ blur: 1 }, 'fx'), /unknown option/);
  assert.throws(() => validateFx({}, 'fx'), /empty/);
  assert.deepEqual(validateFx({ bars: true, light: 'darker', punch: 'big', grade: 'bw' }, 'fx'), { bars: true, light: 'darker', punch: 'big', grade: 'bw' });
  assert.deepEqual(validateFx({ fade: true, tilt: 'big', punch: 'huge', texture: 'glow', grade: 'shift' }, 'fx'), { fade: true, tilt: 'big', punch: 'huge', texture: 'glow', grade: 'shift' });
  assert.deepEqual(validateFx({ deband: true }, 'fx'), { deband: true });
  assert.throws(() => validateFx({ bars: false }, 'fx'), /bars: must be true/);
});

test('voice.off is true or left out, and keeps the original sound and the Chinese line', () => {
  const off = () => { const o = structuredClone(defaultOptions); o.voice.off = true; delete o.audio.music; delete o.audio.loudness; o.subtitles.hide = 'none'; o.subtitles.burn = true; return o; };
  assert.deepEqual(validateOptions(off()), off());
  assert.equal('off' in validateOptions(defaultOptions).voice, false);
  assert.throws(() => validateOptions({ ...off(), voice: { ...off().voice, off: false as unknown as true } }), /voice\.off: must be true/);
  const bad = (fn: (o: ReturnType<typeof off>) => void, re: RegExp) => { const o = off(); fn(o); assert.throws(() => validateOptions(o), re); };
  bad((o) => (o.audio.music = { file: 'a.mp3', volume: 0.15 }), /audio\.music: Subtitles only/);
  bad((o) => (o.audio.loudness = true), /audio\.loudness: Subtitles only/);
  bad((o) => (o.subtitles.hide = 'blur'), /subtitles\.hide: Subtitles only/);
  bad((o) => (o.subtitles.burn = false), /subtitles\.burn: Subtitles only/);
});

test('audio.timing "overlap" and audio.cutPauses are optional; steady voice needs slow video off', () => {
  const steady = () => { const o = structuredClone(defaultOptions); Object.assign(o.audio, { timing: 'overlap', cutPauses: true, ttsSpeedup: false, slowVideo: false }); return o; };
  assert.deepEqual(validateOptions(steady()), steady());
  const plain = validateOptions(defaultOptions).audio;
  assert.equal('timing' in plain || 'cutPauses' in plain, false);
  const bad = (fn: (o: Options) => void, re: RegExp) => { const o = steady(); fn(o); assert.throws(() => validateOptions(o), re); };
  const sped = steady(); sped.audio.ttsSpeedup = true;
  assert.equal(validateOptions(sped).audio.ttsSpeedup, true);
  bad((o) => (o.audio.slowVideo = true), /audio\.timing: .*turn off slow video/);
  bad((o) => (o.audio.timing = 'fast' as 'overlap'), /audio\.timing: must be "overlap"/);
  bad((o) => (o.audio.cutPauses = false as unknown as true), /audio\.cutPauses: must be true/);
  const cutOnly = structuredClone(defaultOptions); cutOnly.audio.cutPauses = true;
  assert.equal(validateOptions(cutOnly).audio.cutPauses, true);
  bad((o) => (o.subtitles.burn = false), /audio\.cutPauses: .*burned subtitles/);
  bad((o) => (o.episodes.cliffhanger = true), /audio\.cutPauses: .*cliffhanger/);
  bad((o) => { o.voice.off = true; delete o.audio.music; delete o.audio.loudness; o.subtitles.hide = 'none'; }, /audio\.cutPauses: Subtitles only/);
});

test('audio.speedPauses is optional, never with cutPauses, and has cutPauses\' rules', () => {
  const sped = () => { const o = structuredClone(defaultOptions); o.audio.speedPauses = true; return o; };
  assert.deepEqual(validateOptions(sped()), sped());
  assert.equal('speedPauses' in validateOptions(defaultOptions).audio, false);
  const bad = (fn: (o: Options) => void, re: RegExp) => { const o = sped(); fn(o); assert.throws(() => validateOptions(o), re); };
  bad((o) => (o.audio.speedPauses = false as unknown as true), /audio\.speedPauses: must be true/);
  bad((o) => (o.audio.cutPauses = true), /audio\.speedPauses: .*either cut or sped up/);
  bad((o) => (o.subtitles.burn = false), /audio\.speedPauses: .*burned subtitles/);
  bad((o) => (o.episodes.cliffhanger = true), /audio\.speedPauses: .*cliffhanger/);
  bad((o) => { o.voice.off = true; delete o.audio.music; delete o.audio.loudness; o.subtitles.hide = 'none'; }, /audio\.speedPauses: Subtitles only/);
});

test('audio.hqSeparation: optional, true or left out; default = Spleeter', () => {
  assert.equal('hqSeparation' in validateOptions(defaultOptions).audio, false);
  const hq = structuredClone(defaultOptions); hq.audio.hqSeparation = true;
  assert.deepEqual(validateOptions(hq), hq);
  hq.audio.hqSeparation = false as unknown as true;
  assert.throws(() => validateOptions(hq), /audio\.hqSeparation: must be true/);
});

test('partAudio puts a part\'s sound over the movie\'s; nothing set = the movie as it is', async () => {
  const { partAudio } = await import('./options.js');
  const audio: Options['audio'] = { ...structuredClone(defaultOptions.audio), separateVocals: true, backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.15 } };
  assert.deepEqual(partAudio(audio, null), { audio, loop: true });
  assert.deepEqual(partAudio(audio, {}), { audio, loop: true });
  const r = partAudio(audio, { backgroundVolume: 1.2, music: { file: 'b.mp3', volume: 0.3 }, loop: false });
  assert.equal(r.audio.backgroundVolume, 1.2);
  assert.deepEqual(r.audio.music, { file: 'b.mp3', volume: 0.3 });
  assert.equal(r.loop, false);
  assert.equal('music' in partAudio(audio, { music: { file: null, volume: 0.15 } }).audio, false);
  assert.deepEqual(partAudio({ ...audio, music: { auto: true, volume: 0.2, fetch: true } }, { music: { auto: true, volume: 0.1 } }).audio.music, { auto: true, volume: 0.1, fetch: true });
  assert.deepEqual(audio.music, { file: 'a.mp3', volume: 0.15 });
});

test('checkPartSound keeps only what differs from the movie, and checks ranges and tracks', async () => {
  const { checkPartSound } = await import('./options.js');
  const audio: Options['audio'] = { ...structuredClone(defaultOptions.audio), separateVocals: true, backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.15 } };
  const tracks = ['a.mp3', 'b.mp3'];
  const ok = (v: unknown) => checkPartSound(v, audio, false, tracks);
  assert.equal(ok({ backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.15 } }), null);
  assert.equal(ok(null), null);
  assert.deepEqual(ok({ backgroundVolume: 0.6, music: { file: 'a.mp3', volume: 0.3 } }), { music: { file: 'a.mp3', volume: 0.3 } });
  assert.deepEqual(ok({ loop: false }), { loop: false });
  assert.deepEqual(ok({ music: { file: null, volume: 0.15 }, loop: false }), { music: { file: null, volume: 0.15 } });
  assert.deepEqual(ok({ music: { auto: true, volume: 0.15 }, loop: false }), { music: { auto: true, volume: 0.15 } });
  assert.equal(checkPartSound({ music: { file: null, volume: 0.15 } }, { ...audio, music: undefined }, false, tracks), null);
  const bad = (v: unknown, re: RegExp, a = audio, off = false) => assert.throws(() => checkPartSound(v, a, off, tracks), re);
  bad({ backgroundVolume: 5 }, /backgroundVolume: must be between 0.1 and 4/);
  bad({ backgroundVolume: 1 }, /does not separate the voice/, { ...audio, separateVocals: false });
  bad({ music: { file: 'c.mp3', volume: 0.2 } }, /c\.mp3 is not in app\/music/);
  bad({ music: { file: '../x.mp3', volume: 0.2 } }, /sound\.music\.file/);
  bad({ music: { file: 'a.mp3', volume: 2 } }, /sound\.music\.volume/);
  bad({ music: { auto: true, volume: 0.2, fetch: true } }, /fetch/);
  bad({ loop: true }, /sound\.loop/);
  bad({ voice: 2 }, /sound\.voice: unknown/);
  bad({ music: { file: 'b.mp3', volume: 0.2 } }, /Subtitles only/, audio, true);
  bad([], /must be an object/);
});

test('my voice is a Khmer choice, one voice only', () => {
  const o = validateOptions(mutated((x) => (x.voice.role = 'my-voice')));
  assert.equal(o.voice.role, 'my-voice');
  assert.equal(o.voice.mode, 'single');
});
