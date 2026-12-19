import { PRESETS_FILE, SETTINGS_FILE } from '../core/config.js';
import { isMusicName, listMusic } from '../music/music.js';
import { TEMPLATE_IDS, type TemplateId } from './templates.js';
import { readJson, writeJsonAtomic } from '../core/atomic.js';
import { checkTexts, type TextOverlay } from './partEdit.js';
import { bandFromCrop, bandToCrop, zoomFactor } from './optionRules.js';

// Pure strip rules, shared with the page.
export { bandFromCrop, bandToCrop, zoomFactor };

export const LOGO_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type LogoCorner = (typeof LOGO_CORNERS)[number];
export type MovieText = Omit<TextOverlay, 'id' | 'start' | 'end'>;
export const checkMovieText = (raw: unknown, lang: TargetLanguage, path: string): MovieText => {
  try {
    const own = typeof raw === 'object' && raw !== null ? Object.keys(raw).find((k) => k === 'id' || k === 'start' || k === 'end') : undefined;
    if (own) throw new Error(`unknown field ${own}`);
    const { id: _i, start: _s, end: _e, ...t } = checkTexts([{ ...(raw as object), id: 1, start: 0, end: 1000 }], 1000, lang)[0]!;
    return t;
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message.replace(/^text 1: /, '')}`);
  }
};
export const TEXT_SIZES = ['auto', 'big', 'huge'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

// The language the episodes are made in. Khmer is the default and is never stored (see Options.target).
export const TARGETS = ['km', 'en'] as const;
export type TargetLanguage = (typeof TARGETS)[number];
// Edge voices per target, first = the default one (female). Keep in step with run_episode.py ROLES and
// speaker_gender.py VOICES. 'my-voice' = the user's own voice, cloned by pyVideoTrans's OmniVoice from
// app/voice/km.wav (run_episode.py + my_voice.py ROLE). Khmer only, one voice only (never the fallback of "a voice
// per speaker").
export const MY_VOICE = 'my-voice';
export const VOICE_ROLES = {
  km: ['km-KH-SreymomNeural', 'km-KH-PisethNeural', MY_VOICE],
  en: ['en-US-AvaNeural', 'en-US-AndrewNeural'],
} as const;
export type VoiceRole = (typeof VOICE_ROLES)[TargetLanguage][number];
export const targetOf = (o: { target?: { language: TargetLanguage } }): TargetLanguage => o.target?.language ?? 'km';

export interface Options {
  // Model: which model the engine loads; llmCorrection: pyVideoTrans's rephrase=1 (an AI re-splits the lines)
  // splitAtCuts: a short line never joins the line before across a scene cut (runner: scene_sync.guard_vad_merges).
  // fixFromScreen a heard line almost the same as the burned-in subtitle takes the on-screen words. Absent when off,
  // so older jobs stay equal.
  recognition: { engine: Engine; sourceLanguage: Language; model: string; llmCorrection: boolean; splitAtCuts?: true; fixFromScreen?: true };
  translation: { engine: Translator; review: boolean };
  target?: { language: 'en' };
  voice: {
    mode: 'single' | 'auto';
    role: VoiceRole; // Must be one of VOICE_ROLES[target]
    rate: string;
    volume: string;
    pitch: string;
    off?: true;
  };
  // Music: one extra track from app/music/ under the dub (music.ts). Absent when off, so older jobs stay equal.
  // loudness: even every part to -14 LUFS after the dub (loudness.ts). Absent when off, so older jobs stay equal.
  // timing 'overlap' = steady voice (one pace, lines may overlap a little); cutPauses = the Khmer voice's pauses are
  // cut out of the part (through the editor's cuts) and the music is laid after the cuts. Absent = off. speedPauses =
  // those pauses are sped up instead (the editor's speeds, up to 4×). Never both. Absent = off. hqSeparation: UVR
  // HQ_4 instead of Spleeter (less voice leak, ~10 min per 27-min part on the M5 CPU). Absent = Spleeter.
  audio: { separateVocals: boolean; ttsSpeedup: boolean; slowVideo: boolean; backgroundVolume: number; loudness?: true; music?: Music; timing?: 'overlap'; cutPauses?: true; speedPauses?: true; hqSeparation?: true };
  speakers: { diarize: boolean; count: number };
  subtitles: {
    burn: boolean;
    style: 'outline' | 'box';
    position: 'bottom' | 'top';
    hide: 'none' | 'blur' | 'cover' | 'crop' | 'zoom';
    cover: CoverLook;
    band: { top: number; height: number };
    logo?: LogoCorner;
    balanced?: true;
    raised?: true;
    textSize?: TextSize;
    hold?: true;
    blurStrength?: number;
    glow?: true;
    fx?: Fx;
    flip?: true; // Mirror the picture left to right (after crop and hide, before the lines and logo, so those stay readable); absent = off
    keep60?: true;
    crop?: Crop;
    template?: TemplateId; // A ready-made Khmer look; absent = Classic (today's), which is never stored. Needs style "outline"
    overlay?: MovieText;
  };
  episodes: { minMin: number; maxMin: number; minRestMin: number; onePart?: true; twoParts?: true; cliffhanger?: true };
}

export type CoverLook = 'solid' | 'frosted' | 'frostedSoft';

export const ENGINES = ['funasr', 'faster-whisper', 'openai-whisper', 'qwen-asr', 'firered', 'gemini-asr', 'openai-asr', 'bailian-asr', 'elevenlabs-asr', 'siliconflow-asr'] as const;
export const TRANSLATORS = ['deepseek', 'google', 'microsoft', 'm2m100', 'chatgpt', 'gemini', 'zhipuai', 'local-llm', 'openrouter', 'siliconflow'] as const;
export const LANGUAGES = ['auto', 'zh-cn', 'zh-tw', 'yue', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'pt-br', 'it', 'ru', 'hu', 'pl', 'nl', 'sv', 'uk', 'cs', 'el', 'nb', 'ro', 'bg', 'fi', 'vi', 'th', 'id', 'ms', 'fil', 'km', 'lo', 'my', 'hi', 'ur', 'bn', 'ar', 'tr', 'fa', 'kk', 'uz', 'he'] as const;
export type Engine = (typeof ENGINES)[number];
export type Translator = (typeof TRANSLATORS)[number];
export type Language = (typeof LANGUAGES)[number];
export const ENGINE_LANGUAGES: Partial<Record<Engine, readonly Language[]>> = {
  funasr: ['auto', 'zh-cn', 'zh-tw', 'en', 'ja', 'yue'],
  firered: ['auto', 'zh-cn', 'zh-tw', 'en', 'yue'],
};

const WHISPER = ['large-v3-turbo', 'tiny', 'base', 'small', 'medium', 'large-v2', 'large-v3'] as const;
export const ENGINE_MODELS: Record<Engine, readonly string[]> = {
  funasr: ['Fun-ASR-Nano-2512', 'Fun-ASR-MLT-Nano-2512', 'paraformer-zh', 'SenseVoiceSmall'],
  'faster-whisper': WHISPER,
  'openai-whisper': WHISPER,
  'qwen-asr': ['1.7B', '0.6B'],
  firered: [''],
  'gemini-asr': ['gemini-3.5-transcribe'],
  'openai-asr': ['gpt-4o-transcribe'],
  'bailian-asr': ['qwen3-asr-flash'],
  'elevenlabs-asr': ['scribe_v2'],
  'siliconflow-asr': ['Qwen/Qwen3-ASR-1.7B'],
};

const FASTER_REPO: Record<string, string> = { 'large-v3-turbo': 'mobiuslabsgmbh--faster-whisper-large-v3-turbo' };
export function modelFile(engine: Engine, model: string): string | undefined {
  switch (engine) {
    case 'faster-whisper':
      return `models--${FASTER_REPO[model] ?? `Systran--faster-whisper-${model}`}/model.bin`;
    case 'openai-whisper':
      return `${model}.pt`;
    case 'funasr':
      return `${model === 'paraformer-zh' ? 'speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch' : model}/model.pt`;
    case 'qwen-asr':
      return `models--Qwen--Qwen3-ASR-${model}-hf/model.safetensors`;
    default:
      return undefined;
  }
}

export const defaultOptions: Options = {
  recognition: { engine: 'funasr', sourceLanguage: 'zh-cn', model: 'Fun-ASR-Nano-2512', llmCorrection: false, fixFromScreen: true },
  translation: { engine: 'deepseek', review: false },
  voice: { mode: 'single', role: 'km-KH-SreymomNeural', rate: '+10%', volume: '+0%', pitch: '+0Hz' },
  audio: { separateVocals: true, ttsSpeedup: true, slowVideo: true, backgroundVolume: 0.8 },
  speakers: { diarize: false, count: 0 },
  subtitles: { burn: true, style: 'outline', position: 'bottom', hide: 'none', cover: 'frostedSoft', band: { top: 0.78, height: 0.12 }, fx: { grade: 'auto', clean: 'sharpen', deband: true }, textSize: 'auto' },
  episodes: { minMin: 10, maxMin: 20, minRestMin: 5 },
};

// The user's default track. It lives in the git-ignored app/music/, so it is part of the defaults only where the file
// exists; otherwise a fresh install (and every test) would be refused at start (audit 1: C1, H1).
export const DEFAULT_MUSIC = { file: 'Fight (By Beat Brothers) Lyrics.mp3', volume: 0.15 } as const;
export function defaultsFor(tracks: string[]): Options {
  const o = structuredClone(defaultOptions);
  if (tracks.includes(DEFAULT_MUSIC.file)) o.audio.music = { ...DEFAULT_MUSIC };
  return o;
}

export const EPISODE_PRESETS = {
  shorts: { minMin: 2.5, maxMin: 3, minRestMin: 1 }, // Never over 3:00, so each part can go to YouTube as a Short
  short: { minMin: 3, maxMin: 5, minRestMin: 1.5 },
  medium: { minMin: 5, maxMin: 10, minRestMin: 2.5 },
  standard: { minMin: 10, maxMin: 20, minRestMin: 5 },
  long: { minMin: 20, maxMin: 30, minRestMin: 10 },
} as const;
export type Preset = keyof typeof EPISODE_PRESETS;

type Rec = Record<string, unknown>;

function section(input: unknown, path: string, keys: string[]): Rec {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error(`${path}: must be an object`);
  const o = input as Rec;
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new Error(`${path}.${k}: unknown option`);
  for (const k of keys) if (!(k in o)) throw new Error(`${path}.${k}: missing`);
  return o;
}

function oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[]): T {
  if (!allowed.includes(v as T)) throw new Error(`${path}: must be one of ${allowed.join(', ')}`);
  return v as T;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') throw new Error(`${path}: must be true or false`);
  return v;
}

function matching(v: unknown, path: string, re: RegExp, example: string): string {
  if (typeof v !== 'string' || !re.test(v)) throw new Error(`${path}: must look like ${example}`);
  return v;
}

function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${path}: must be a number`);
  return v;
}

export type Music = { file: string; volume: number } | { auto: true; volume: number; fetch?: true };
export const isAutoMusic = (m: Music | undefined): m is { auto: true; volume: number; fetch?: true } => !!m && 'auto' in m;

function musicOption(v: unknown, path: string): Music {
  if (typeof v === 'object' && v !== null && 'auto' in v) {
    const m = section(v, path, ['auto', 'volume', ...('fetch' in v ? ['fetch'] : [])]);
    if (m.auto !== true) throw new Error(`${path}.auto: must be true`);
    if ('fetch' in m && m.fetch !== true) throw new Error(`${path}.fetch: must be true when present`);
    const volume = num(m.volume, `${path}.volume`);
    if (volume < 0.05 || volume > 1) throw new Error(`${path}.volume: must be between 0.05 and 1`);
    return { auto: true, volume, ...(m.fetch ? { fetch: true as const } : {}) };
  }
  const m = section(v, path, ['file', 'volume']);
  if (typeof m.file !== 'string' || !isMusicName(m.file)) throw new Error(`${path}.file: must be a plain file name in app/music/ ending in .mp3, .m4a, .wav, .aac or .ogg`);
  const volume = num(m.volume, `${path}.volume`);
  if (volume < 0.05 || volume > 1) throw new Error(`${path}.volume: must be between 0.05 and 1`);
  return { file: m.file, volume };
}

export type PartSound = {
  backgroundVolume?: number;
  music?: { file: string | null; volume: number } | { auto: true; volume: number };
  loop?: false;
};

// The audio settings one part is made with: the movie's, with this part's changes on top. `loop` is apart because the
// runner's options.audio has no such key (run_episode.py checks every key). "bed mode": the film's separated
// background is left out of pyVideoTrans's dub (embed_bgm) and laid back by Node, dipped under the voices. Not with
// slow video: pyVideoTrans slows the picture piece by piece and its flat mix stays.
export const bedMode = (a: Options['audio']): boolean => a.separateVocals && !a.slowVideo;

export function partAudio(audio: Options['audio'], sound: PartSound | null | undefined): { audio: Options['audio']; loop: boolean } {
  const out: Options['audio'] = { ...audio };
  if (sound?.backgroundVolume !== undefined) out.backgroundVolume = sound.backgroundVolume;
  const m = sound?.music;
  if (m && 'auto' in m) out.music = { auto: true, volume: m.volume, ...(isAutoMusic(audio.music) && audio.music.fetch ? { fetch: true as const } : {}) };
  else if (m && m.file === null) delete out.music;
  else if (m) out.music = { file: m.file!, volume: m.volume };
  return { audio: out, loop: sound?.loop !== false };
}

export function checkPartSound(v: unknown, audio: Options['audio'], voiceOff: boolean, tracks?: readonly string[]): PartSound | null {
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('sound: must be an object');
  const o = v as Rec;
  for (const k of Object.keys(o)) if (!['backgroundVolume', 'music', 'loop'].includes(k)) throw new Error(`sound.${k}: unknown setting`);
  const s: PartSound = {};
  if (o.backgroundVolume !== undefined) {
    const b = num(o.backgroundVolume, 'sound.backgroundVolume');
    if (b < 0.1 || b > 4) throw new Error('sound.backgroundVolume: must be between 0.1 and 4');
    if (!audio.separateVocals && b !== audio.backgroundVolume) throw new Error('sound.backgroundVolume: this movie does not separate the voice (Look & sound → Separate the voice)');
    s.backgroundVolume = b;
  }
  if (o.music !== undefined) {
    const m = o.music as Rec;
    if (typeof m === 'object' && m !== null && 'file' in m && m.file === null) {
      section(m, 'sound.music', ['file', 'volume']);
      const volume = num(m.volume, 'sound.music.volume');
      if (volume < 0.05 || volume > 1) throw new Error('sound.music.volume: must be between 0.05 and 1');
      s.music = { file: null, volume };
    } else {
      const picked = musicOption(m, 'sound.music');
      if ('fetch' in picked) throw new Error('sound.music.fetch: unknown setting');
      if (!('auto' in picked) && tracks && !tracks.includes(picked.file)) throw new Error(`sound.music.file: ${picked.file} is not in app/music/`);
      if (voiceOff) throw new Error('sound.music: Subtitles only keeps the film\'s own sound: no music');
      s.music = picked;
    }
  }
  if (o.loop !== undefined && o.loop !== false) throw new Error('sound.loop: must be false when present');
  if (o.loop === false) s.loop = false;

  if (s.backgroundVolume === audio.backgroundVolume) delete s.backgroundVolume;
  const made = audio.music;
  if (s.music) {
    const m = s.music;
    const same = 'auto' in m ? isAutoMusic(made) && made.volume === m.volume
      : m.file === null ? !made
      : !!made && !isAutoMusic(made) && made.file === m.file && made.volume === m.volume;
    if (same) delete s.music;
  }
  const { audio: eff } = partAudio(audio, s);
  if (!eff.music || isAutoMusic(eff.music)) delete s.loop;
  return Object.keys(s).length ? s : null;
}

// Options saved before lack these fields. Every such job was translated with Google, mixed at the fixed music level
// 2.5 and burned with outlined subtitles at the bottom, so that is what they read as (a resumed job keeps its result,
// invariant 13).
function migrate(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const o: Rec = { ...(input as Rec) };
  if (!('translation' in o)) o.translation = { engine: 'google' };
  if (typeof o.translation === 'object' && o.translation !== null && !('review' in o.translation)) o.translation = { ...o.translation, review: false };
  if (typeof o.audio === 'object' && o.audio !== null && !('backgroundVolume' in o.audio)) o.audio = { ...o.audio, backgroundVolume: 2.5 };
  if (typeof o.subtitles === 'object' && o.subtitles !== null && !('style' in o.subtitles)) o.subtitles = { style: 'outline', position: 'bottom', ...o.subtitles };
  if (typeof o.subtitles === 'object' && o.subtitles !== null && !('hide' in o.subtitles)) o.subtitles = { ...o.subtitles, hide: 'none', band: { top: 0.78, height: 0.12 } };
  if (typeof o.subtitles === 'object' && o.subtitles !== null && !('cover' in o.subtitles)) o.subtitles = { ...o.subtitles, cover: 'frostedSoft' };
  if (typeof o.recognition === 'object' && o.recognition !== null) {
    const r = o.recognition as Rec;
    const models = ENGINE_MODELS[r.engine as Engine];
    if (!('model' in r)) o.recognition = { ...r, model: models ? models[0] : '' };
    if (!('llmCorrection' in (o.recognition as Rec))) o.recognition = { ...(o.recognition as Rec), llmCorrection: false };
  }
  return o;
}

function cropToCover(input: unknown): unknown {
  const sub = (input as Rec | null)?.subtitles as Rec | undefined;
  if (typeof sub !== 'object' || sub === null || sub.hide !== 'crop') return input;
  return { ...(input as Rec), subtitles: { ...sub, hide: 'cover' } };
}

export const FX_CHOICES = {
  grade: ['auto', 'warm', 'cool', 'vivid', 'cinematic', 'bw', 'sepia', 'shift'],
  light: ['brighter', 'darker'],
  punch: ['small', 'big', 'huge'],
  tilt: ['small', 'big'],
  clean: ['sharpen', 'denoise'],
  texture: ['vignette', 'grain', 'glow', 'film'],
  border: ['white', 'black', 'gold'],
} as const;
export const FX_FLAGS = ['fill', 'landscape', 'bars', 'fade', 'deband'];
export interface Fx {
  fill?: true;
  landscape?: true; // Tall picture on a blurred copy of itself, in a wide 16:9 frame (the mirror of fill)
  deband?: true;
  fade?: true;
  tilt?: (typeof FX_CHOICES.tilt)[number];
  bars?: true;
  light?: (typeof FX_CHOICES.light)[number];
  punch?: (typeof FX_CHOICES.punch)[number];
  grade?: (typeof FX_CHOICES.grade)[number];
  clean?: (typeof FX_CHOICES.clean)[number];
  texture?: (typeof FX_CHOICES.texture)[number];
  border?: (typeof FX_CHOICES.border)[number];
}
export function validateFx(v: unknown, path: string): Fx {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${path}: must be an object`);
  const o = v as Rec;
  for (const k of Object.keys(o)) if (!FX_FLAGS.includes(k) && !(k in FX_CHOICES)) throw new Error(`${path}.${k}: unknown option`);
  for (const k of FX_FLAGS) if (k in o && o[k] !== true) throw new Error(`${path}.${k}: must be true, or left out`);
  const fx: Fx = {
    ...('fill' in o ? { fill: true as const } : {}),
    ...('landscape' in o ? { landscape: true as const } : {}),
    ...('bars' in o ? { bars: true as const } : {}),
    ...('deband' in o ? { deband: true as const } : {}),
    ...('fade' in o ? { fade: true as const } : {}),
    ...('tilt' in o ? { tilt: oneOf(o.tilt, `${path}.tilt`, FX_CHOICES.tilt) } : {}),
    ...('light' in o ? { light: oneOf(o.light, `${path}.light`, FX_CHOICES.light) } : {}),
    ...('punch' in o ? { punch: oneOf(o.punch, `${path}.punch`, FX_CHOICES.punch) } : {}),
    ...('grade' in o ? { grade: oneOf(o.grade, `${path}.grade`, FX_CHOICES.grade) } : {}),
    ...('clean' in o ? { clean: oneOf(o.clean, `${path}.clean`, FX_CHOICES.clean) } : {}),
    ...('texture' in o ? { texture: oneOf(o.texture, `${path}.texture`, FX_CHOICES.texture) } : {}),
    ...('border' in o ? { border: oneOf(o.border, `${path}.border`, FX_CHOICES.border) } : {}),
  };
  if (Object.keys(fx).length === 0) throw new Error(`${path}: empty; leave it out`);
  return fx;
}
export interface Crop { x: number; y: number; w: number; h: number }
export function validateCrop(v: unknown, path: string): Crop {
  const c = section(v, path, ['x', 'y', 'w', 'h']);
  const [x, y, w, h] = (['x', 'y', 'w', 'h'] as const).map((k) => num(c[k], `${path}.${k}`));
  if (!(x! >= 0 && y! >= 0 && w! >= 0.3 && h! >= 0.3 && x! + w! <= 1 + 1e-9 && y! + h! <= 1 + 1e-9)) throw new Error(`${path}: need x, y ≥ 0, w and h ≥ 0.3, inside the frame`);
  return { x: x!, y: y!, w: w!, h: h! };
}

export function validateStrength(v: unknown, path: string): number {
  const n = num(v, path);
  if (!(n >= 0.1 && n <= 0.25)) throw new Error(`${path}: must be 0.10-0.25`);
  return n;
}

// Shared with the preview route: the strip must lie inside the picture and be 3-50 % of its height.
export function validateHide(hide: unknown, band: unknown, cover: unknown, path = 'subtitles'): Pick<Options['subtitles'], 'hide' | 'cover' | 'band'> {
  const h = oneOf(hide, `${path}.hide`, ['none', 'blur', 'cover', 'crop', 'zoom']);
  const c = oneOf(cover, `${path}.cover`, ['solid', 'frosted', 'frostedSoft']);
  const b = section(band, `${path}.band`, ['top', 'height']);
  const top = num(b.top, `${path}.band.top`);
  const height = num(b.height, `${path}.band.height`);
  if (!(top >= 0 && height >= 0.03 && height <= 0.5 && top + height <= 1)) throw new Error(`${path}.band: need top ≥ 0, height 0.03-0.5 and top + height ≤ 1`);
  if (h === 'zoom' && zoomFactor({ top, height }) === null) throw new Error(`${path}.hide: the text is too far from the edge to zoom past it (strip from 81 % down, or ending by 19 %): use Cover`);
  return { hide: h, cover: c, band: { top, height } };
}

export function validateOptions(input: unknown, path = 'options'): Options {
  const migrated = migrate(input);
  const withTarget = typeof migrated === 'object' && migrated !== null && 'target' in migrated;
  const o = section(migrated, path, ['recognition', 'translation', 'voice', 'audio', 'speakers', 'subtitles', 'episodes', ...(withTarget ? ['target'] : [])]);
  // Khmer is the default and is not stored, so {language: "km"} is dropped and a Khmer job's options never change
  // shape.
  const language = withTarget ? oneOf(section(o.target, `${path}.target`, ['language']).language, `${path}.target.language`, TARGETS) : 'km';

  const has = (k: string) => typeof o.recognition === 'object' && o.recognition !== null && k in o.recognition;
  const withSplit = has('splitAtCuts');
  const withFix = has('fixFromScreen');
  const r = section(o.recognition, `${path}.recognition`, ['engine', 'sourceLanguage', 'model', 'llmCorrection', ...(withSplit ? ['splitAtCuts'] : []), ...(withFix ? ['fixFromScreen'] : [])]);
  if (withSplit && r.splitAtCuts !== true) throw new Error(`${path}.recognition.splitAtCuts: must be true, or left out`);
  if (withFix && r.fixFromScreen !== true) throw new Error(`${path}.recognition.fixFromScreen: must be true, or left out`);
  const engine = oneOf(r.engine, `${path}.recognition.engine`, ENGINES);
  const recognition = {
    engine,
    sourceLanguage: oneOf(r.sourceLanguage, `${path}.recognition.sourceLanguage`, LANGUAGES),
    model: oneOf(r.model, `${path}.recognition.model`, ENGINE_MODELS[engine]),
    llmCorrection: bool(r.llmCorrection, `${path}.recognition.llmCorrection`),
    ...(withSplit ? { splitAtCuts: true as const } : {}),
    ...(withFix ? { fixFromScreen: true as const } : {}),
  };
  if (language === 'en' && recognition.sourceLanguage === 'en') throw new Error(`${path}.target.language: the video is already in English, there is nothing to translate`);
  const heard = ENGINE_LANGUAGES[recognition.engine];
  if (heard && !heard.includes(recognition.sourceLanguage)) {
    throw new Error(`${path}.recognition.sourceLanguage: ${recognition.engine} can't recognise "${recognition.sourceLanguage}". Pick Auto, or another engine`);
  }

  const t = section(o.translation, `${path}.translation`, ['engine', 'review']);
  const translation = {
    engine: oneOf(t.engine, `${path}.translation.engine`, TRANSLATORS),
    review: bool(t.review, `${path}.translation.review`),
  };

  const withOff = typeof o.voice === 'object' && o.voice !== null && 'off' in o.voice;
  const v = section(o.voice, `${path}.voice`, ['mode', 'role', 'rate', 'volume', 'pitch', ...(withOff ? ['off'] : [])]);
  if (withOff && v.off !== true) throw new Error(`${path}.voice.off: must be true, or left out`);
  const voice = {
    mode: oneOf(v.mode, `${path}.voice.mode`, ['single', 'auto']),
    role: oneOf<VoiceRole>(v.role, `${path}.voice.role`, VOICE_ROLES[language]),
    rate: matching(v.rate, `${path}.voice.rate`, /^(auto|[+-]\d+%)$/, '"+10%" or "auto"'),
    volume: matching(v.volume, `${path}.voice.volume`, /^[+-]\d+%$/, '"+0%"'),
    pitch: matching(v.pitch, `${path}.voice.pitch`, /^[+-]\d+Hz$/, '"+0Hz"'),
    ...(withOff ? { off: true as const } : {}),
  };

  const withLoud = typeof o.audio === 'object' && o.audio !== null && 'loudness' in o.audio;
  const withMusic = typeof o.audio === 'object' && o.audio !== null && 'music' in o.audio;
  const steady = (['timing', 'cutPauses', 'speedPauses', 'hqSeparation'] as const).filter((k) => typeof o.audio === 'object' && o.audio !== null && k in o.audio);
  const a = section(o.audio, `${path}.audio`, ['separateVocals', 'ttsSpeedup', 'slowVideo', 'backgroundVolume', ...(withLoud ? ['loudness'] : []), ...(withMusic ? ['music'] : []), ...steady]);
  if (withLoud && a.loudness !== true) throw new Error(`${path}.audio.loudness: must be true, or left out`);
  if (steady.includes('timing') && a.timing !== 'overlap') throw new Error(`${path}.audio.timing: must be "overlap", or left out`);
  if (steady.includes('cutPauses') && a.cutPauses !== true) throw new Error(`${path}.audio.cutPauses: must be true, or left out`);
  if (steady.includes('speedPauses') && a.speedPauses !== true) throw new Error(`${path}.audio.speedPauses: must be true, or left out`);
  if (steady.includes('hqSeparation') && a.hqSeparation !== true) throw new Error(`${path}.audio.hqSeparation: must be true, or left out`);
  const audio = {
    separateVocals: bool(a.separateVocals, `${path}.audio.separateVocals`),
    ttsSpeedup: bool(a.ttsSpeedup, `${path}.audio.ttsSpeedup`),
    slowVideo: bool(a.slowVideo, `${path}.audio.slowVideo`),
    backgroundVolume: num(a.backgroundVolume, `${path}.audio.backgroundVolume`),
    ...(withLoud ? { loudness: true as const } : {}),
    ...(withMusic ? { music: musicOption(a.music, `${path}.audio.music`) } : {}),
    ...(steady.includes('timing') ? { timing: 'overlap' as const } : {}),
    ...(steady.includes('cutPauses') ? { cutPauses: true as const } : {}),
    ...(steady.includes('speedPauses') ? { speedPauses: true as const } : {}),
    ...(steady.includes('hqSeparation') ? { hqSeparation: true as const } : {}),
  };
  if (audio.timing && audio.slowVideo) throw new Error(`${path}.audio.timing: steady voice places each line on its own time, so turn off slow video`);
  if (audio.backgroundVolume < 0.1 || audio.backgroundVolume > 4) throw new Error(`${path}.audio.backgroundVolume: must be between 0.1 and 4`);

  const s = section(o.speakers, `${path}.speakers`, ['diarize', 'count']);
  const count = num(s.count, `${path}.speakers.count`);
  if (!Number.isInteger(count) || count < 0) throw new Error(`${path}.speakers.count: must be 0 (automatic) or a positive whole number`);
  const speakers = { diarize: bool(s.diarize, `${path}.speakers.diarize`), count };

  const withLogo = typeof o.subtitles === 'object' && o.subtitles !== null && 'logo' in o.subtitles;
  const withBalanced = typeof o.subtitles === 'object' && o.subtitles !== null && 'balanced' in o.subtitles;
  const withRaised = typeof o.subtitles === 'object' && o.subtitles !== null && 'raised' in o.subtitles;
  const withTextSize = typeof o.subtitles === 'object' && o.subtitles !== null && 'textSize' in o.subtitles;
  const withHold = typeof o.subtitles === 'object' && o.subtitles !== null && 'hold' in o.subtitles;
  const withStrength = typeof o.subtitles === 'object' && o.subtitles !== null && 'blurStrength' in o.subtitles;
  const withGlow = typeof o.subtitles === 'object' && o.subtitles !== null && 'glow' in o.subtitles;
  const withFlip = typeof o.subtitles === 'object' && o.subtitles !== null && 'flip' in o.subtitles;
  const withKeep60 = typeof o.subtitles === 'object' && o.subtitles !== null && 'keep60' in o.subtitles;
  const withFx = typeof o.subtitles === 'object' && o.subtitles !== null && 'fx' in o.subtitles;
  const withCrop = typeof o.subtitles === 'object' && o.subtitles !== null && 'crop' in o.subtitles;
  const withTemplate = typeof o.subtitles === 'object' && o.subtitles !== null && 'template' in o.subtitles;
  const withOverlay = typeof o.subtitles === 'object' && o.subtitles !== null && 'overlay' in o.subtitles;
  const sub = section(o.subtitles, `${path}.subtitles`, ['burn', 'style', 'position', 'hide', 'cover', 'band', ...(withLogo ? ['logo'] : []), ...(withBalanced ? ['balanced'] : []), ...(withRaised ? ['raised'] : []), ...(withTextSize ? ['textSize'] : []), ...(withHold ? ['hold'] : []), ...(withStrength ? ['blurStrength'] : []), ...(withGlow ? ['glow'] : []), ...(withFlip ? ['flip'] : []), ...(withKeep60 ? ['keep60'] : []), ...(withFx ? ['fx'] : []), ...(withCrop ? ['crop'] : []), ...(withTemplate ? ['template'] : []), ...(withOverlay ? ['overlay'] : [])]);
  if (withGlow && sub.glow !== true) throw new Error(`${path}.subtitles.glow: must be true, or left out`);
  if (withFlip && sub.flip !== true) throw new Error(`${path}.subtitles.flip: must be true, or left out`);
  if (withKeep60 && sub.keep60 !== true) throw new Error(`${path}.subtitles.keep60: must be true, or left out`);
  if (withBalanced && sub.balanced !== true) throw new Error(`${path}.subtitles.balanced: must be true, or left out`);
  if (withRaised && sub.raised !== true) throw new Error(`${path}.subtitles.raised: must be true, or left out`);
  if (withHold && sub.hold !== true) throw new Error(`${path}.subtitles.hold: must be true, or left out`);
  // 'classic' is today's look and is never stored, so an old job and a new Classic one are the same options.
  const template = withTemplate ? oneOf(sub.template, `${path}.subtitles.template`, [...TEMPLATE_IDS, 'classic'] as const) : 'classic';
  const subtitles = {
    burn: bool(sub.burn, `${path}.subtitles.burn`),
    style: oneOf(sub.style, `${path}.subtitles.style`, ['outline', 'box']),
    position: oneOf(sub.position, `${path}.subtitles.position`, ['bottom', 'top']),
    ...validateHide(sub.hide, sub.band, sub.cover, `${path}.subtitles`),
    ...(withLogo ? { logo: oneOf(sub.logo, `${path}.subtitles.logo`, LOGO_CORNERS) } : {}),
    ...(withBalanced ? { balanced: true as const } : {}),
    ...(withRaised ? { raised: true as const } : {}),
    ...(withTextSize ? { textSize: oneOf(sub.textSize, `${path}.subtitles.textSize`, TEXT_SIZES) } : {}),
    ...(withHold ? { hold: true as const } : {}),
    ...(withStrength ? { blurStrength: validateStrength(sub.blurStrength, `${path}.subtitles.blurStrength`) } : {}),
    ...(withGlow ? { glow: true as const } : {}),
    ...(withFlip ? { flip: true as const } : {}),
    ...(withKeep60 ? { keep60: true as const } : {}),
    ...(withFx ? { fx: validateFx(sub.fx, `${path}.subtitles.fx`) } : {}),
    ...(withCrop ? { crop: validateCrop(sub.crop, `${path}.subtitles.crop`) } : {}),
    ...(template !== 'classic' ? { template } : {}),
    ...(withOverlay ? { overlay: checkMovieText(sub.overlay, language, `${path}.subtitles.overlay`) } : {}),
  };
  // The Dark box hides Chinese text under the line and a template cannot: one picker in the page, so one look in the
  // data.
  if (template !== 'classic' && subtitles.style !== 'outline') throw new Error(`${path}.subtitles.template: a template sets its own look: style must be "outline"`);

  const withOne = typeof o.episodes === 'object' && o.episodes !== null && 'onePart' in o.episodes;
  const withTwo = typeof o.episodes === 'object' && o.episodes !== null && 'twoParts' in o.episodes;
  const withCliff = typeof o.episodes === 'object' && o.episodes !== null && 'cliffhanger' in o.episodes;
  const e = section(o.episodes, `${path}.episodes`, ['minMin', 'maxMin', 'minRestMin', ...(withOne ? ['onePart'] : []), ...(withTwo ? ['twoParts'] : []), ...(withCliff ? ['cliffhanger'] : [])]);
  if (withCliff && e.cliffhanger !== true) throw new Error(`${path}.episodes.cliffhanger: must be true, or left out`);
  if (withOne && e.onePart !== true) throw new Error(`${path}.episodes.onePart: must be true, or left out`);
  if (withTwo && e.twoParts !== true) throw new Error(`${path}.episodes.twoParts: must be true, or left out`);
  if (withOne && withTwo) throw new Error(`${path}.episodes: onePart and twoParts cannot both be on`);
  const episodes = {
    minMin: num(e.minMin, `${path}.episodes.minMin`),
    maxMin: num(e.maxMin, `${path}.episodes.maxMin`),
    minRestMin: num(e.minRestMin, `${path}.episodes.minRestMin`),
    ...(withOne ? { onePart: true as const } : {}),
    ...(withTwo ? { twoParts: true as const } : {}),
    ...(withCliff ? { cliffhanger: true as const } : {}),
  };
  if (!(0 < episodes.minRestMin && episodes.minRestMin < episodes.minMin && episodes.minMin < episodes.maxMin)) {
    throw new Error(`${path}.episodes: need 0 < minRestMin < minMin < maxMin`);
  }

  // Pause cuts go through the burn (the editor's cuts), need a voice to find pauses in, and a cliffhanger trim would
  // cut the part again on the uncut subtitle times. sped-up pauses go the same way (the editor's speeds), so the same
  // rules; and a pause is cut or sped, not both.
  if (audio.cutPauses && audio.speedPauses) throw new Error(`${path}.audio.speedPauses: the pauses are either cut or sped up: pick one`);
  for (const k of ['cutPauses', 'speedPauses'] as const) {
    if (!audio[k]) continue;
    const done = k === 'cutPauses' ? 'cut' : 'sped up';
    if (voice.off) throw new Error(`${path}.audio.${k}: Subtitles only has no Khmer voice to find pauses in`);
    if (!subtitles.burn) throw new Error(`${path}.audio.${k}: the pauses are ${done} while the subtitles are burned: turn burned subtitles on`);
    if (episodes.cliffhanger) throw new Error(`${path}.audio.${k}: does not work with the cliffhanger ending yet: turn one off`);
  }
  if (voice.off) {
    if (audio.music) throw new Error(`${path}.audio.music: Subtitles only keeps the film's own sound: turn music off`);
    if (audio.loudness) throw new Error(`${path}.audio.loudness: Subtitles only keeps the film's own sound: turn loudness off`);
    if (subtitles.hide !== 'none') throw new Error(`${path}.subtitles.hide: Subtitles only places the line next to the Chinese one: hide must be "none"`);
    if (!subtitles.burn) throw new Error(`${path}.subtitles.burn: Subtitles only needs the subtitles burned in`);
  }

  // Auto voices need speaker labels; single voice must not pay for diarization.
  if (voice.mode === 'auto' && !speakers.diarize) throw new Error(`${path}.speakers.diarize: must be true when voice.mode is "auto"`);
  if (voice.mode === 'single' && speakers.diarize) throw new Error(`${path}.speakers.diarize: must be false when voice.mode is "single"`);
  if (voice.role === MY_VOICE && voice.mode !== 'single') throw new Error(`${path}.voice.mode: your own voice is one voice, so it must be "single"`);

  return { recognition, translation, voice, audio, speakers, subtitles, episodes, ...(language === 'en' ? { target: { language: 'en' as const } } : {}) };
}

// A bad settings file must never stop the app: warn and fall back.
export async function loadSettings(file = SETTINGS_FILE, tracks: string[] = listMusic()): Promise<Options> {
  try {
    const raw = await readJson(file);
    if (raw === undefined) return defaultsFor(tracks);
    const o = validateOptions(cropToCover(raw));
    o.subtitles.textSize ??= 'auto';
    return o;
  } catch (e) {
    console.warn(`settings ignored, using defaults: ${(e as Error).message}`);
    return defaultsFor(tracks);
  }
}

export async function saveSettings(options: Options, file = SETTINGS_FILE): Promise<void> {
  await writeJsonAtomic(file, validateOptions(options));
}

export const MAX_PRESETS = 12;
export type SavedPreset = { name: string; options: Options } | { name: string; error: string };

async function readPresetFile(file: string): Promise<Record<string, unknown>> {
  try {
    const raw = await readJson(file);
    if (raw === undefined) return {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('must be an object');
    return raw as Record<string, unknown>;
  } catch (e) {
    console.warn(`presets ignored: ${(e as Error).message}`);
    return {};
  }
}

export async function loadPresets(file = PRESETS_FILE): Promise<SavedPreset[]> {
  return Object.entries(await readPresetFile(file)).map(([name, o]) => {
    try {
      return { name, options: validateOptions(cropToCover(o), `preset "${name}"`) };
    } catch (e) {
      return { name, error: (e as Error).message };
    }
  });
}

export class PresetError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function savePreset(name: unknown, options: unknown, replace: boolean, file = PRESETS_FILE): Promise<void> {
  const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (n.length < 1 || n.length > 40) throw new PresetError('name: 1 to 40 characters');
  const valid = validateOptions(options);
  const all = await readPresetFile(file);
  const same = Object.keys(all).find((k) => k.toLowerCase() === n.toLowerCase());
  if (same && !replace) throw new PresetError(`a preset called “${same}” exists`, 409);
  if (!same && Object.keys(all).length >= MAX_PRESETS) throw new PresetError(`at most ${MAX_PRESETS} presets: delete one first`);
  if (same) delete all[same];
  await writeJsonAtomic(file, { ...all, [n]: valid });
}

export async function deletePreset(name: unknown, file = PRESETS_FILE): Promise<void> {
  const all = await readPresetFile(file);
  if (typeof name !== 'string' || !(name in all)) throw new PresetError('no such preset', 404);
  delete all[name];
  await writeJsonAtomic(file, all);
}
