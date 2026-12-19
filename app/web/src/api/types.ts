// Hand-written mirrors of what the server sends and accepts. No imports (the root and the web tsconfig both read it),
// no DOM. src/server/web-contract.ts checks these against the server's own types: if one drifts, `npm run check` fails.

export type Engine = 'funasr' | 'faster-whisper' | 'openai-whisper' | 'qwen-asr' | 'firered' | 'gemini-asr' | 'openai-asr' | 'bailian-asr' | 'elevenlabs-asr' | 'siliconflow-asr';
export type Translator = 'deepseek' | 'google' | 'microsoft' | 'm2m100' | 'chatgpt' | 'gemini' | 'zhipuai' | 'local-llm' | 'openrouter' | 'siliconflow';
export type Language =
  | 'auto' | 'zh-cn' | 'zh-tw' | 'yue' | 'en' | 'ja' | 'ko' | 'fr' | 'de' | 'es' | 'pt' | 'pt-br' | 'it' | 'ru' | 'hu' | 'pl' | 'nl' | 'sv' | 'uk' | 'cs'
  | 'el' | 'nb' | 'ro' | 'bg' | 'fi' | 'vi' | 'th' | 'id' | 'ms' | 'fil' | 'km' | 'lo' | 'my' | 'hi' | 'ur' | 'bn' | 'ar' | 'tr' | 'fa' | 'kk' | 'uz' | 'he';
export type CoverLook = 'solid' | 'frosted' | 'frostedSoft';

export type TargetLanguage = 'km' | 'en';
export type VoiceRole = 'km-KH-SreymomNeural' | 'km-KH-PisethNeural' | 'my-voice' | 'en-US-AvaNeural' | 'en-US-AndrewNeural';

export interface Options {
  target?: { language: 'en' };
  recognition: { engine: Engine; sourceLanguage: Language; model: string; llmCorrection: boolean; splitAtCuts?: true; fixFromScreen?: true };
  translation: { engine: Translator; review: boolean };
  voice: {
    mode: 'single' | 'auto';
    role: VoiceRole;
    rate: string;
    volume: string;
    pitch: string;
    off?: true;
  };
  audio: { separateVocals: boolean; ttsSpeedup: boolean; slowVideo: boolean; backgroundVolume: number; loudness?: true; music?: { file: string; volume: number } | { auto: true; volume: number; fetch?: true }; timing?: 'overlap'; cutPauses?: true; speedPauses?: true; hqSeparation?: true };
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
    textSize?: 'auto' | 'big' | 'huge';
    hold?: true;
    blurStrength?: number;
    glow?: true;
    flip?: true; // Mirror the picture left to right
    keep60?: true;
    fx?: Fx;
    crop?: Crop;
    template?: TemplateId;
    overlay?: Omit<TextOverlay, 'id' | 'start' | 'end'>;
  };
  episodes: { minMin: number; maxMin: number; minRestMin: number; onePart?: true; twoParts?: true; cliffhanger?: true };
}

export type EpisodeStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'review';

export interface Episode {
  id: string;
  title: string;
  start: number;
  end: number;
  file: string;
  status: EpisodeStatus;
  stage?: string;
  detail?: string;
  error?: string;
  output?: string;
  missingClips?: number;
  audit?: string;
  auditSevere?: number;
  reviewed?: boolean;
  dubbed?: string;
  dubbedSound?: string;
  heard?: string;
}

export interface Progress {
  videoId: string;
  url: string;
  title: string;
  durationSec: number;
  createdAt: string;
  options: Options;
  episodes: Episode[];
  libraryFolder?: string;
  testPart?: 'waiting' | 'approved';
  languageOk?: true;
  loaded?: true;
  seedFrom?: string;
  reuse?: { from: string; stages: string[] };
}

export type ReuseStage = 'split' | 'recognize' | 'translate' | 'dub' | 'burn';
export interface ReusePlan {
  sameParts: boolean;
  stages: { stage: ReuseStage; reused: boolean }[];
}

export type QueueStatus = 'waiting' | 'running' | 'done' | 'failed' | 'interrupted' | 'review' | 'test-part' | 'download' | 'look';

export interface QueueRow {
  id: string;
  kind: 'url' | 'job';
  videoId: string;
  status: QueueStatus;
  addedAt: string;
  title: string;
  error?: string;
  held?: true;
  next?: true;
  durationSec?: number;
  mode?: 'single' | 'cut';
  etaSec?: number;
  pct?: number;
  fetch?: true;
  fetchPct?: number | null;
  url?: string;
  options?: Options;
}

export interface Snapshot {
  running: boolean;
  videoId: string | null;
  progress: Progress | null;
  message?: string;
  startedAt?: number;
  load?: LoadProgress;
  queue: { paused: boolean; items: QueueRow[] };
}

export interface HistoryEpisode {
  id: string;
  title: string;
  status: EpisodeStatus;
  output?: string;
  speeds: { speed: string; bytes: number }[];
  posted?: string;
  marked?: Platform[];
  error?: string;
}

export interface HistoryJob {
  videoId: string;
  title: string;
  url: string;
  createdAt: string;
  durationSec: number;
  libraryFolder?: string;
  loaded?: boolean;
  testPart?: 'waiting' | 'approved';
  replaces?: string;
  youtubeAt?: string;
  youtubeMarked?: true;
  episodes: HistoryEpisode[];
}

export interface MovieDisk {
  bytes: number;
  speedBytes: number;
  workBytes: number;
}

export interface Disk {
  freeBytes: number;
  totalBytes: number;
  speedCopyBytes: number;
  perMovie: Record<string, MovieDisk>;
}

export type KeyName = 'deepseek' | 'chatgpt' | 'gemini' | 'openrouter' | 'siliconflow' | 'zhipuai' | 'openai-asr' | 'bailian' | 'elevenlabs' | 'zernio' | 'zernio2';
export type Keys = Record<KeyName, { saved: boolean; savedAt?: string; fromEnv?: boolean }>;

// A link saved for later on Home (jobs/saved.json); skipped = links not saved and why.
export interface SavedLink { videoId: string; url: string; site: string; savedAt: string; downloaded: boolean }
export interface SavedSkip { link: string; why: string }
export type SavedPreset = { name: string; options: Options } | { name: string; error: string };
export interface UiSettings {
  notify: boolean;
  proxy: string;
  blocked: boolean;
  supported: boolean; // False on Windows (notifications are Mac-only)
}
export type Models = Record<Engine, { name: string; downloaded: boolean | null }[]>;
export interface Cue {
  n: number;
  start: number;
  end: number;
  zh: string;
  km: string;
}
export type Genders = Record<string, 'male' | 'female'>;
export type EpisodePresets = Record<'shorts' | 'short' | 'medium' | 'standard' | 'long', Options['episodes']>;

export interface Settings {
  options: Options;
  defaults: Options;
  presets: EpisodePresets;
}

export interface StartResult {
  videoId: string;
  existing: boolean;
  started: boolean;
  added: boolean;
}
export type LoadStage = 'info' | 'video' | 'audio' | 'merging' | 'checking';
export interface LoadProgress {
  videoId: string;
  stage: LoadStage;
  title?: string;
  downloaded?: number;
  total?: number;
  speed?: number;
  eta?: number;
}

export interface LoadResult {
  videoId: string;
  existing: boolean;
  loaded: boolean;
  title: string;
  durationSec: number;
}
export type UploadResult = LoadResult | StartResult;
export interface ContinueResult {
  started: boolean;
  added: boolean;
  changed: string[];
  redo: boolean;
}
export type FindTextResult = { ok: true; band: { top: number; height: number }; frames: number; blurStrength?: number; tooStrong?: boolean } | { ok: false; error: string; outside?: true };
export type FindPictureResult = { ok: true; crop: Crop; frames: number } | { ok: false; error: string };
export type BlurStrengthResult = { blurStrength: number; tooStrong: boolean };

export interface PreviewParams {
  videoId: string;
  at: number;
  plain?: boolean;
  noText?: boolean;
  style?: 'outline' | 'box';
  position?: 'bottom' | 'top';
  hide?: Options['subtitles']['hide'];
  cover?: CoverLook;
  bandTop?: number;
  bandHeight?: number;
  logo?: LogoCorner;
  balanced?: true;
  raised?: true;
  textSize?: 'auto' | 'big' | 'huge';
  blurStrength?: number;
  glow?: true;
  flip?: true;
  fx?: Fx;
  crop?: Crop;
  template?: TemplateId;
  overlay?: Options['subtitles']['overlay'];
  lang?: 'en';
  beside?: true;
}
export type TemplateId = 'pop' | 'dramaBox' | 'gold' | 'neon' | 'rose'; // Keep in step with src/render/templates.ts
export interface Crop { x: number; y: number; w: number; h: number }
export type LogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

// The posting schedule (GET /api/schedule and the routes that change it). Mirrors src/posting/schedule.ts, src/posting/insights.ts,
// src/posting/advisor.ts and src/posting/zernio.ts; src/server/web-contract.ts checks it.
export type Platform = 'facebook' | 'tiktok' | 'youtube';
export type TiktokMode = 'draft' | 'post';
export type PostState = 'draft' | 'hold' | 'sending' | 'scheduled' | 'posted' | 'failed';
export interface Account {
  id: string;
  platform: Platform;
  username: string;
  key: 1 | 2;
}
export interface PostResultView {
  platform: Platform;
  username: string;
  status: string;
  url: string | null;
  error: string | null;
  draft: boolean;
}
export interface PlannedPost {
  id: string;
  videoId: string;
  ep: string;
  title: string;
  partTitle: string;
  sourceUrl: string | null;
  at: string;
  platforms: Platform[];
  tiktok: TiktokMode | null;
  ai: boolean;
  ytShort?: boolean;
  ytLong?: boolean;
  ytNoMusic?: boolean;
  fbDraft?: boolean;
  ytDraft?: boolean;
  shortFailed?: boolean;
  caption: string;
  captions: Partial<Record<Platform, string>>;
  speed: string;
  state: PostState;
  holdUntil: string | null;
  error: string | null;
  results: PostResultView[];
  removedWithVideo: boolean;
  uploaded?: number | null;
  onePart: boolean;
  whole?: boolean;
  immediate: boolean;
}
export interface PlanPart {
  videoId: string;
  ep: string;
  title: string;
  partTitle: string;
  durationSec: number;
  wide?: true;
  ready: boolean;
  whole: boolean;
  posted?: string;
  sent: Platform[];
  marked: Platform[];
  coverAt?: string;
}
export type Factor = 'weekday' | 'slot' | 'hour';
export interface InsightGroup {
  platform: Platform;
  factor: Factor;
  value: string;
  n: number;
  medianViews: number;
  enough: boolean;
}
export interface PlatformBest {
  hours: InsightGroup[];
  weekdays: InsightGroup[];
  next: string[];
}
export interface InsightsView {
  readAt: string | null;
  error: string | null;
  posts: number;
  minGroup: number;
  groups: InsightGroup[];
  best: Record<Platform, PlatformBest>;
  top: { platform: Platform; title: string; views: number; postedAt: string | null; engagement: number }[];
  trend: { recent: number; before: number; nRecent: number; nBefore: number } | null;
}
export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export interface Advice {
  createdAt: string;
  basis: 'your data' | 'general';
  summary: string;
  times: { platform: Platform; weekday: Weekday; hour: number; why: string }[];
  suggestions: { videoId: string; ep: string; platform: Platform; at: string; why: string }[];
}
export interface ScheduleData {
  setup: { configured: boolean; accounts: Account[]; error: string | null };
  plan: { posts: PlannedPost[]; daysAhead: number; planDays: number };
  parts: PlanPart[];
  insights: InsightsView;
  advice: Advice | null;
  adviceSkip: string[]; // Movies never to be suggested again
  titles: Record<string, MovieTitles | null>;
}
export interface MovieTitles {
  en: string;
  km: string;
  yt?: string;
  by: 'deepseek' | 'owner';
  at: string;
  history?: Omit<MovieTitles, 'history' | 'options'>[];
  options?: { facebook?: { en: string; km: string }[]; youtube?: string[] };
}
export interface CaptionSettings {
  template: string;
  hashtags: Record<Platform, string>;
  youtubeBody: string;
}

// The Analytics board (GET /api/analytics), mirrors src/posting/analytics.ts; src/server/web-contract.ts checks it.
export interface AnalyticsMetric {
  id: string;
  label: string;
  kind: 'count' | 'percent';
  value: number | null;
  previous: number | null;
  change: number | null;
  breakdown: Record<string, number> | null;
}
export interface AnalyticsPostRow {
  id: string;
  topic: string;
  url: string | null;
  platform: Platform;
  platformName: string;
  postedOn: string;
  views: number;
  totalViews: number;
  interactions: number;
  rate: number | null;
  series: { date: string; views: number }[];
}
export interface AnalyticsInsight {
  id: string;
  kind: 'trend' | 'weekday' | 'platform' | 'post';
  tone: 'up' | 'down';
  headline: string;
  body: string;
  evidence: string[];
  actions: string[];
}
export interface AnalyticsBoard {
  updated: string | null;
  range: { id: string | null; label: string; start: string; end: string; days: number; previousStart: string; previousEnd: string };
  platform: string;
  platforms: { id: Platform; name: string; views: number; interactions: number; rate: number | null; change: number | null }[];
  metrics: AnalyticsMetric[];
  series: { date: string; views: number; previous: number }[];
  topPosts: AnalyticsPostRow[];
  postsTotal: number;
  postsPages: number;
  insights: AnalyticsInsight[];
}
export interface AnalyticsPage {
  page: number;
  pages: number;
  total: number;
  posts: AnalyticsPostRow[];
}
export interface AnalyticsQuery {
  range: string;
  platform: string;
  start?: string | null;
  end?: string | null;
}

// A movie's cover (GET /api/cover), mirrors src/library/covers.ts status.
export type LogoSpot = 'top-left' | 'top-center' | 'bottom-left' | 'bottom-center' | 'bottom-right' | 'none';
export type LogoPos = LogoSpot | { x: number; y: number };
export interface CoverStatus {
  cover: boolean;
  at: string | null;
  logo: LogoPos | null;
  aspect: number | null;
  spots: readonly LogoSpot[];
  thumbs: Platform[];
  landscape: boolean;
  landscapeAt: string | null;
  parts: { ep: string; title: string; number: number; image: boolean }[];
}
export interface GeminiPrompt {
  prompt: string;
  story?: string;
  headline: string;
  hook?: string;
  aspect: '9:16' | '16:9' | '1:1';
  style?: 'anime' | 'real';
  kind?: 'story' | 'default';
  at: string;
}

// The assistant's chat (GET /api/agent), mirrors src/posting/agent.ts; src/server/web-contract.ts checks it.
export interface AgentOutcome {
  ok: boolean;
  text: string;
}
export interface AgentTurn {
  role: 'user' | 'assistant';
  content: string;
  at: string;
  done?: AgentOutcome[];
  options?: string[];
}
export interface AgentView {
  turns: AgentTurn[];
  busy: boolean;
  ready: boolean; // A DeepSeek key is saved
}

// Picture effects (src/render/options.ts Fx); every key optional, the whole object absent when none is on.
export interface Fx {
  fill?: true;
  landscape?: true;
  bars?: true;
  deband?: true;
  fade?: true;
  tilt?: 'small' | 'big';
  light?: 'brighter' | 'darker';
  punch?: 'small' | 'big' | 'huge';
  grade?: 'auto' | 'warm' | 'cool' | 'vivid' | 'cinematic' | 'bw' | 'sepia' | 'shift';
  clean?: 'sharpen' | 'denoise';
  texture?: 'vignette' | 'grain' | 'glow' | 'film';
  border?: 'white' | 'black' | 'gold';
}

export type ClipLength = 'auto' | '180';
export interface Clip {
  n: number;
  ep: string;
  file: string;
  start: number;
  end: number;
  from: number;
  to: number;
  hook: string;
  reason: string;
  edited?: string;
}
export interface ClipSet {
  made: string;
  count: number;
  length: ClipLength | 'hand';
  cta: string;
  hook?: boolean;
  clips: Clip[];
}

export type Mood = 'tense' | 'action' | 'sad' | 'romantic' | 'happy' | 'calm' | 'mysterious';
export type TrackMoods = Record<string, { moods: Mood[]; by: 'app' | 'owner'; error?: string }>;

export interface MusicPlan {
  lines: string;
  tracks: string;
  sections: { start: number; end: number; mood: Mood; file: string; wanted?: Mood }[];
}

export interface LineStyle {
  position?: 'top' | 'bottom';
  size?: 'small' | 'big' | 'huge';
  colour?: 'yellow' | 'red' | 'cyan' | 'green';
}
export interface LineEdit extends LineStyle {
  start?: number;
  end?: number;
  hidden?: true;
}
export interface Cut {
  start: number;
  end: number;
}
export interface Speed {
  start: number;
  end: number;
  speed: number;
}
export interface TextOverlay {
  id: number;
  start: number;
  end: number;
  text: string;
  x: number;
  y: number;
  size: 'small' | 'normal' | 'big' | 'huge';
  colour: 'white' | 'yellow' | 'red' | 'cyan' | 'green';
  box: boolean;
}
export interface PartEditLists {
  lines: Record<string, LineEdit>;
  splits: number[];
  cuts: Cut[];
  texts: TextOverlay[];
  speeds: Speed[];
  captions?: boolean;
  music?: EditMusic | null;
  partSpeed?: number;
}
export interface EditMusic {
  file: string | null;
  volume: number;
  voice?: number;
}
export interface PartEditData {
  durationSec: number;
  burn: boolean;
  lines: Cue[];
  edit: PartEditLists | null;
  stale: boolean;
  preview: string;
  strip: { step: number; count: number; waveWidth: number };
  madeMusic?: Options['audio']['music'] | null;
}

export interface ClipEditData {
  clip: Clip;
  cta: string;
  hand?: boolean;
  video: string;
  durationSec: number;
  lines: { n: number; start: number; end: number; text: string }[];
}

export type PartSound = {
  backgroundVolume?: number;
  music?: { file: string | null; volume: number } | { auto: true; volume: number };
  loop?: false;
};

export interface SavedVoice { seconds: number; words: string; savedAt: string }
export interface PendingVoice { seconds: number; guess: string; note?: string }
export interface VoiceState { saved: SavedVoice | null; pending: PendingVoice | null }
