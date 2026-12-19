// Rules about an Options object that the page needs. Pure.
import type { EpisodePresets, Language, Options, TargetLanguage, VoiceRole } from '../api/types.js';
import { zoomFactor } from '../../../src/render/optionRules.js';
import { ENGINE_LANGUAGES, engineLabel, languageLabel, shortLabel, translatorLabel } from './catalog.js';

export { KEY_SITES } from './catalog.js';

export type LengthPreset = keyof EpisodePresets | 'custom';
export const LENGTH_LABELS: Record<keyof EpisodePresets, string> = {
  shorts: 'YouTube Shorts up to 3 min',
  short: 'Short 3–5 min',
  medium: 'Medium 5–10 min',
  standard: 'Standard 10–20 min',
  long: 'Long 20–30 min',
};

export function lengthPresetOf(e: Options['episodes'], presets: EpisodePresets): LengthPreset {
  const hit = (Object.keys(presets) as (keyof EpisodePresets)[]).find((k) => {
    const p = presets[k];
    return p.minMin === e.minMin && p.maxMin === e.maxMin && p.minRestMin === e.minRestMin;
  });
  return hit ?? 'custom';
}

// The server's own rules (src/render/optionRules.ts is pure), so the page and the server never disagree.
export { afterDubOnly, bandFromCrop, bandToCrop, changedSections, sameOptions, zoomFactor } from '../../../src/render/optionRules.js';

export const BLUR_STRENGTHS = [0.13, 0.17, 0.2, 0.25] as const;

export const TARGET_CHOICES: { value: TargetLanguage; label: string }[] = [{ value: 'km', label: 'Khmer' }, { value: 'en', label: 'English' }];
export const targetOf = (o: Pick<Options, 'target'>): TargetLanguage => o.target?.language ?? 'km';
export const targetName = (o: Pick<Options, 'target'>): string => (targetOf(o) === 'en' ? 'English' : 'Khmer');
export const VOICE_CHOICES: Record<TargetLanguage, { value: VoiceRole; label: string }[]> = {
  km: [{ value: 'km-KH-SreymomNeural', label: 'Sreymom (female)' }, { value: 'km-KH-PisethNeural', label: 'Piseth (male)' }, { value: 'my-voice', label: 'My voice (cloned)' }],
  en: [{ value: 'en-US-AvaNeural', label: 'Ava (female)' }, { value: 'en-US-AndrewNeural', label: 'Andrew (male)' }],
};
// The user's own voice (OmniVoice clones app/voice/km.wav). One voice only, so never "a voice per speaker".
export const MY_VOICE: VoiceRole = 'my-voice';
const voiceName = (role: VoiceRole): string => (role === MY_VOICE ? 'My voice' : role.split('-')[2]!.replace(/Neural$/, ''));
// The same options for another target: the voice must belong to it (the first one is the default), and Khmer is never
// stored.
export function withTarget(o: Options, target: TargetLanguage): Options {
  const next = structuredClone(o);
  if (target === 'km') delete next.target;
  else next.target = { language: target };
  if (!VOICE_CHOICES[target].some((v) => v.value === next.voice.role)) next.voice.role = VOICE_CHOICES[target][0]!.value;
  return next;
}

export function withSubtitlesOnly(o: Options, on: boolean): Options {
  const next = structuredClone(o);
  if (!on) {
    delete next.voice.off;
    return next;
  }
  next.voice.off = true;
  delete next.audio.music;
  delete next.audio.loudness;
  next.subtitles.hide = 'none';
  next.subtitles.burn = true;
  return next;
}

export const SECTION_NAMES: Record<string, string> = {
  target: 'Language',
  recognition: 'Recognition',
  translation: 'Translation',
  voice: 'Voice',
  audio: 'Audio',
  speakers: 'Speakers',
  subtitles: 'Subtitles',
};

export interface OptionError {
  field: 'language' | 'episodes' | 'hide' | 'template' | 'voice';
  message: string;
}

export function optionErrors(o: Options): OptionError[] {
  const errs: OptionError[] = [];
  const heard = ENGINE_LANGUAGES[o.recognition.engine];
  if (heard && !heard.includes(o.recognition.sourceLanguage)) {
    errs.push({ field: 'language', message: `${shortLabel(engineLabel(o.recognition.engine))} can't recognise ${languageLabel(o.recognition.sourceLanguage)}. Pick Auto-detect, or another speech engine.` });
  }
  if (targetOf(o) === 'en' && o.recognition.sourceLanguage === 'en') errs.push({ field: 'language', message: 'The video is already in English, so there is nothing to translate. Pick another spoken language, or make the episodes in Khmer.' });
  const e = o.episodes;
  if (!(0 < e.minRestMin && e.minRestMin < e.minMin && e.minMin < e.maxMin)) errs.push({ field: 'episodes', message: 'From must be less than To.' });
  if (o.subtitles.template && o.subtitles.style !== 'outline') errs.push({ field: 'template', message: 'A ready-made look sets its own style: use Outline, or pick Classic.' }); // Mirrors the server
  if (o.voice.role === MY_VOICE && o.voice.mode !== 'single') errs.push({ field: 'voice', message: 'Your own voice is one voice: pick One voice, or an Edge voice.' }); // Mirrors the server
  if (o.subtitles.hide === 'zoom' && zoomFactor(o.subtitles.band) === null) errs.push({ field: 'hide', message: 'The text is too far from the edge: zooming would cut too much. Use Cover.' });
  return errs;
}

export type SummarySection = 'speech' | 'translation' | 'voice' | 'sound' | 'subtitles' | 'hide' | 'length';
export interface SummaryRow {
  key: SummarySection;
  label: string;
  text: string;
}

const COVER_WORDS = { solid: 'solid bar', frosted: 'frosted', frostedSoft: 'frosted soft' } as const;
const pct = (n: number) => Math.round(n * 100);

export function summaryRows(o: Options, opts: { onePart?: boolean; presets?: EpisodePresets } = {}): SummaryRow[] {
  const sub = o.subtitles;
  const onStrip = sub.hide === 'blur' || sub.hide === 'cover';
  const band = `${pct(sub.band.top)}–${pct(sub.band.top + sub.band.height)} %`;
  const len = opts.presets ? lengthPresetOf(o.episodes, opts.presets) : 'custom';
  return [
    {
      key: 'speech',
      label: 'Speech',
      text: [shortLabel(engineLabel(o.recognition.engine)), o.recognition.model, languageLabel(o.recognition.sourceLanguage), ...(o.recognition.llmCorrection ? ['AI line fix on'] : []), ...(o.recognition.splitAtCuts ? ['new line at scene changes'] : []), ...(o.recognition.fixFromScreen ? ['fix from on-screen text'] : [])].filter(Boolean).join(' · '),
    },
    { key: 'translation', label: 'Translation', text: `${shortLabel(translatorLabel(o.translation.engine))} → ${targetName(o)}${o.translation.review ? ' · you check it' : ''}` },
    {
      key: 'voice',
      label: 'Voice',
      text: o.voice.off ? 'Subtitles only, no voice' : [voiceName(o.voice.role), o.voice.rate === 'auto' ? 'auto speed' : o.voice.rate, o.voice.mode === 'auto' ? 'a voice per speaker' : 'one voice'].join(' · '),
    },
    {
      key: 'sound',
      label: 'Sound',
      text: o.voice.off ? 'original sound' : [o.audio.separateVocals ? `music kept ${o.audio.backgroundVolume}×` : 'no music', ...(o.audio.separateVocals && o.audio.hqSeparation ? ['cleaner separation'] : []), ...(o.audio.timing ? ['steady voice'] : []), ...(o.audio.cutPauses ? ['pauses cut'] : []), ...(o.audio.speedPauses ? ['pauses sped up'] : []), ...(o.audio.ttsSpeedup ? ['voice sped up'] : []), ...(o.audio.slowVideo ? ['video slowed'] : []), ...(o.audio.loudness ? ['loudness evened'] : []), ...(o.audio.music ? ['auto' in o.audio.music ? 'AI music per scene' : `your music ${o.audio.music.file}`] : [])].join(' · '),
    },
    {
      key: 'subtitles',
      label: 'Subtitles',
      text: sub.burn
        ? [`${sub.style === 'box' ? 'dark box' : 'outline'}, ${onStrip ? 'on the strip' : o.voice.off ? 'next to the Chinese line' : sub.position}`, ...(sub.balanced ? ['even lines'] : []), ...(sub.textSize === 'big' || sub.textSize === 'huge' ? [`${sub.textSize} text`] : []), ...(sub.raised && !onStrip && sub.position === 'bottom' ? ['clear of TikTok'] : []), ...(sub.hold ? ['held to read'] : [])].join(' · ')
        : 'off',
    },
    {
      key: 'hide',
      label: 'Text in picture',
      text: o.voice.off ? `kept, Khmer line beside it ${band}`
        : sub.hide === 'none' ? 'off'
        : sub.hide === 'cover' ? `cover (${COVER_WORDS[sub.cover]}) ${band}`
        : sub.hide === 'zoom' ? `zoom past it ${band}`
        : sub.hide === 'blur' ? [`blur ${band}`, ...(sub.blurStrength !== undefined ? ['strength set for this movie'] : []), ...(sub.glow ? ['darkened behind lines'] : [])].join(' · ')
        : `${sub.hide} ${band}`,
    },
    {
      key: 'length',
      label: 'Parts',
      text: opts.onePart || o.episodes.onePart ? 'one part' : o.episodes.twoParts ? 'two parts' : len === 'custom' ? `Custom ${o.episodes.minMin}–${o.episodes.maxMin} min` : LENGTH_LABELS[len],
    },
  ];
}

export type Spoken = 'en' | 'zh' | 'other';
const SPOKEN_RECOGNITION: Record<Exclude<Spoken, 'other'>, Pick<Options['recognition'], 'engine' | 'sourceLanguage' | 'model'>> = {
  en: { engine: 'faster-whisper', sourceLanguage: 'en', model: 'large-v3-turbo' },
  zh: { engine: 'funasr', sourceLanguage: 'zh-cn', model: 'Fun-ASR-Nano-2512' },
};
export function spokenOf(o: Options): Spoken {
  const r = o.recognition;
  for (const k of ['en', 'zh'] as const) {
    const want = SPOKEN_RECOGNITION[k];
    if (r.engine === want.engine && r.sourceLanguage === want.sourceLanguage && r.model === want.model) return k;
  }
  return 'other';
}
// Google never sees the glossary or the Khmer style rules (only AI translators get them), which matters most for
// Chinese. Shown under the Chinese choice while Google translates to Khmer; '' otherwise.
export function spokenTranslatorNote(o: Options): string {
  return spokenOf(o) === 'zh' && o.translation.engine === 'google' && targetOf(o) === 'km'
    ? 'Google skips your glossary and Khmer style rules; the local model follows them (Look & sound → Translator).'
    : '';
}
export function withSpoken(o: Options, spoken: Exclude<Spoken, 'other'>): Options {
  const next = structuredClone(o);
  next.recognition = { ...next.recognition, ...SPOKEN_RECOGNITION[spoken] };
  return next;
}
const CHINESE: readonly Language[] = ['zh-cn', 'zh-tw', 'yue'];
export function withSourceLanguage(o: Options, lang: Language): Options {
  const next = structuredClone(o);
  next.recognition.sourceLanguage = lang;
  if (CHINESE.includes(lang) && (next.recognition.engine === 'faster-whisper' || next.recognition.engine === 'openai-whisper')) {
    next.recognition.engine = SPOKEN_RECOGNITION.zh.engine;
    next.recognition.model = SPOKEN_RECOGNITION.zh.model;
  }
  return next;
}
// True when a Chinese movie is set to a Whisper engine: the Look & sound hint offers the switch (same rule as
// withSourceLanguage).
export const chineseOnWhisper = (o: Options): boolean => withSourceLanguage(o, o.recognition.sourceLanguage).recognition.engine !== o.recognition.engine;
