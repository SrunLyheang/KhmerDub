// Every request the page makes goes through here, one typed function per route. Components never call fetch.
import type {
  BlurStrengthResult, ContinueResult, Cue, Disk, Genders, EpisodePresets, FindPictureResult, FindTextResult, HistoryJob, KeyName, Keys, LoadProgress, LoadResult, Models, Options, PreviewParams,
  Progress, ReusePlan, SavedPreset, Settings, Snapshot, StartResult, UiSettings, ScheduleData, Platform, TiktokMode, CaptionSettings, CoverStatus, GeminiPrompt, LogoPos, AnalyticsBoard, AnalyticsPage, AnalyticsQuery,
  AgentView, PartSound, Crop, ClipLength, ClipSet, ClipEditData, PartEditLists, PartEditData, Mood, TrackMoods, MusicPlan, SavedLink, SavedSkip, VoiceState,
} from './types.js';
import type { SyncReport } from '../logic/syncReport.js';
import type { ReportData } from '../logic/report.js';
import type { PostFields, ScheduleRoutes } from '../../../src/posting/scheduleApi.js';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
  get isOptions(): boolean {
    return this.message.startsWith('options');
  }
}

const NO_ANSWER = 'No answer from the page server. Is npm run serve still running?';

async function call<T>(method: string, path: string, body?: unknown, allowFailure = false): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      ...(body === undefined && method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ApiError(NO_ANSWER, 0);
  }
  let j: { ok?: boolean; error?: string } & Record<string, unknown>;
  try {
    j = (await r.json()) as typeof j;
  } catch {
    throw new ApiError(`The page server answered with something unexpected (${r.status}).`, r.status);
  }
  if (!j.ok && !(allowFailure && r.status === 200)) throw new ApiError(String(j.error ?? `failed (${r.status})`), r.status);
  return j as T;
}

export async function head(url: string): Promise<Response> {
  try {
    return await fetch(url, { method: 'HEAD' });
  } catch {
    throw new ApiError(NO_ANSWER, 0);
  }
}

export async function getBlob(url: string): Promise<Blob | null> {
  let r: Response;
  try {
    r = await fetch(url);
  } catch {
    throw new ApiError(NO_ANSWER, 0);
  }
  return r.ok ? r.blob() : null;
}

const getJSON = <T>(path: string) => call<T>('GET', path);
const sendJSON = <T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body: unknown) => call<T>(method, path, body);
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

export const getSettings = () => getJSON<Settings>('/api/settings');
export const getJob = (videoId: string) => getJSON<Snapshot>(`/api/job?${q({ videoId })}`);
export const getHistory = async (): Promise<HistoryJob[]> => (await getJSON<{ jobs: HistoryJob[] }>('/api/history')).jobs;
export const getDisk = async (): Promise<Disk> => {
  const { freeBytes, totalBytes, speedCopyBytes, perMovie } = await getJSON<Disk>('/api/disk');
  return { freeBytes, totalBytes, speedCopyBytes, perMovie };
};
export const getKeys = async (): Promise<Keys> => (await getJSON<{ keys: Keys }>('/api/keys')).keys;
export const getPresets = async (): Promise<SavedPreset[]> => (await getJSON<{ presets: SavedPreset[] }>('/api/presets')).presets;
export const getModels = async (): Promise<Models> => (await getJSON<{ models: Models }>('/api/models')).models;
export const getUi = async (): Promise<UiSettings> => {
  const { notify, proxy, blocked, supported } = await getJSON<UiSettings>('/api/ui-settings');
  return { notify, proxy, blocked, supported };
};
export const getSrt = (videoId: string, ep: string) => getJSON<{ cues: Cue[]; genders: Genders }>(`/api/srt?${q({ videoId, ep })}`);
export const getSync = (videoId: string, ep: string) => getJSON<{ report: SyncReport; cues: Cue[] }>(`/api/sync?${q({ videoId, ep })}`);
export const getReport = (videoId: string) => getJSON<ReportData>(`/api/report?${q({ videoId })}`);
export const setIssueFixed = (videoId: string, key: string, fixed: boolean) => sendJSON<object>('POST', '/api/report/fixed', { videoId, key, fixed });
export type MusicList = { files: string[]; free: string[]; popular: string[]; moods?: TrackMoods; measured?: number; downloaded?: Record<string, { license: 'cc0' | 'by'; licenseVersion: string; creator: string; sourceUrl: string }> };
export const getMusic = async (): Promise<MusicList> => getJSON<MusicList>('/api/music');
export const copyProgress = (videoId: string, ep: string, speed: string) => getJSON<{ making: boolean; done: number | null }>(`/api/copy-progress?${q({ videoId, ep, speed })}`);
export const getMusicPlan =(videoId: string, ep: string) => getJSON<{ plan: MusicPlan | null }>(`/api/music-plan?videoId=${encodeURIComponent(videoId)}&ep=${encodeURIComponent(ep)}`).then((r) => r.plan);
export const fetchFreeMusic = (moods?: Mood[]) => sendJSON<MusicList & { added: string[]; failed: string[]; asked: Mood[] }>('POST', '/api/music/fetch', moods ? { moods } : {});
export const putMoods = (file: string, moods: Mood[]) => sendJSON<{ moods: TrackMoods }>('PUT', '/api/music/moods', { file, moods }).then((r) => r.moods);
export const getGlossary = async (): Promise<string> => (await getJSON<{ text: string }>('/api/glossary')).text;

// -- keys (a key goes in once and never comes back) ---
export const putKey = async (name: KeyName, key: string): Promise<Keys> => (await sendJSON<{ keys: Keys }>('PUT', '/api/keys', { name, key })).keys;
export const deleteKey = async (name: KeyName): Promise<Keys> => (await sendJSON<{ keys: Keys }>('DELETE', '/api/keys', { name })).keys;
export const testKey = async (name: KeyName): Promise<string> => (await sendJSON<{ result: string }>('POST', '/api/keys/test', { name })).result;

export const getSaved = async (): Promise<SavedLink[]> => (await getJSON<{ links: SavedLink[] }>('/api/saved')).links;
export const saveLinks = (links: string[]) => sendJSON<{ links: SavedLink[]; skipped: SavedSkip[] }>('POST', '/api/saved/add', { links });
export const unsaveLink = async (videoId: string): Promise<SavedLink[]> => (await sendJSON<{ links: SavedLink[] }>('POST', '/api/saved/remove', { videoId })).links;

export const putPreset = async (name: string, options: Options, replace: boolean): Promise<SavedPreset[]> =>
  (await sendJSON<{ presets: SavedPreset[] }>('PUT', '/api/presets', { name, options, replace })).presets;
export const deleteLogo = () => sendJSON<{ ok: true }>('DELETE', '/api/logo', {});
export const deletePreset = async (name: string): Promise<SavedPreset[]> => (await sendJSON<{ presets: SavedPreset[] }>('DELETE', '/api/presets', { name })).presets;
export const putUi = async (patch: { notify?: boolean; proxy?: string }): Promise<UiSettings> => {
  const { notify, proxy, blocked, supported } = await sendJSON<UiSettings>('PUT', '/api/ui-settings', patch);
  return { notify, proxy, blocked, supported };
};
export const notifyTest = async (): Promise<{ blocked: boolean }> => sendJSON('POST', '/api/notify-test', {});

export const putSrt = (videoId: string, ep: string, cues: Cue[], genders?: Genders, allowEmpty = false) => sendJSON<object>('PUT', '/api/srt', { videoId, ep, cues, genders, allowEmpty });
export const getPartSound = (videoId: string, ep: string) => getJSON<{ movie: Options['audio']; part: PartSound | null }>(`/api/part-sound?${q({ videoId, ep })}`);
export const putPartSound = (videoId: string, ep: string, sound: PartSound | null) => sendJSON<{ part: PartSound | null }>('PUT', '/api/part-sound', { videoId, ep, sound });
export const retranslate = async (videoId: string, ep: string, n: number, engine: 'deepseek' | 'google', maxLength?: number, why?: string, current?: string): Promise<string> =>
  (await sendJSON<{ text: string }>('POST', '/api/retranslate', { videoId, ep, n, engine, maxLength, why, current })).text;
export const reburn =(videoId: string, ep: string) => sendJSON<{ soundOnly?: boolean; burned?: boolean }>('POST', '/api/reburn', { videoId, ep });
export const cliffhanger = (videoId: string, ep: string) => sendJSON<{ n: number; km: string; reason: string; file: string }>('POST', '/api/cliffhanger', { videoId, ep });
export const trim = (videoId: string, ep: string, start: number, end: number) => sendJSON<{ file: string; length: number }>('POST', '/api/trim', { videoId, ep, start, end });
export const getClips = (videoId: string) => getJSON<{ set: ClipSet | null }>(`/api/clips?videoId=${encodeURIComponent(videoId)}`).then((r) => r.set);
export const getPartEdit = (videoId: string, ep: string) => getJSON<PartEditData>(`/api/part-edit?${q({ videoId, ep })}`);
export const putPartEdit = (videoId: string, ep: string, lists: PartEditLists) => sendJSON<{ burn: boolean }>('PUT', '/api/part-edit', { videoId, ep, ...lists });
export const partStripUrl = (videoId: string, ep: string, kind: 'frames' | 'wave') => `/api/part-strip?${q({ videoId, ep, kind })}`;
export const checkAudioUrl = (videoId: string, ep: string, track: 'bg' | 'zh') => `/api/check-audio?${q({ videoId, ep, track })}`;
export const getClip = (videoId: string, n: number) => getJSON<ClipEditData>(`/api/clip?videoId=${encodeURIComponent(videoId)}&n=${n}`);
export const editClip = (videoId: string, n: number, start: number, end: number) => sendJSON<{ set: ClipSet }>('POST', '/api/clips/edit', { videoId, n, start, end }).then((r) => r.set);
export const handClip = (videoId: string, ep: string, seconds: number, cta: string) => sendJSON<{ set: ClipSet }>('POST', '/api/clips/hand', { videoId, ep, seconds, cta }).then((r) => r.set);
export const makeClips = (videoId: string, count: number, length: ClipLength, cta: string, hook: boolean) => sendJSON<{ set: ClipSet }>('POST', '/api/clips', { videoId, count, length, cta, hook }).then((r) => r.set);
export const approve = (videoId: string, target: { ep: string } | { all: true }) => sendJSON<StartResult>('POST', '/api/approve', { videoId, ...target });
export const addGlossary = (zh: string, km: string) => sendJSON<{ added: boolean; line: string }>('POST', '/api/glossary', { zh, km });
export const putGlossary = async (text: string): Promise<string> => (await sendJSON<{ text: string }>('PUT', '/api/glossary', { text })).text;

export const findText = (videoId: string, crop?: Crop) => call<FindTextResult>('POST', '/api/find-text', { videoId, ...(crop && { crop }) }, true);
export const findPicture = (videoId: string) => call<FindPictureResult>('POST', '/api/find-picture', { videoId }, true);
export const blurStrength = (videoId: string, band: { top: number; height: number }, crop?: Crop) => sendJSON<BlurStrengthResult>('POST', '/api/blur-strength', { videoId, band, ...(crop && { crop }) });
export const freeSpace = (body: { what: 'speed' | 'work'; videoId: string } | { what: 'all-speed' }) =>
  sendJSON<{ moved: number; skipped: string[] }>('POST', '/api/free-space', body);
export const load = (url: string, options: Options) => sendJSON<LoadResult>('POST', '/api/load', { url, options });
export const grab = (url: string) => sendJSON<{ path: string }>('POST', '/api/grab', { url });
export const loadProgress = () => getJSON<{ ok: true; progress: LoadProgress | null }>('/api/load/progress').then((r) => r.progress);
export const grabProgress = () => getJSON<{ ok: true; progress: LoadProgress | null }>('/api/grab/progress').then((r) => r.progress);
export const cancelLoad = () => sendJSON<{ cancelled: boolean }>('POST', '/api/load/cancel', {});
export const startLoaded = (videoId: string, options: Options, testPart: boolean) => sendJSON<StartResult>('POST', '/api/start-loaded', { videoId, options, testPart });
export const testPartContinue = (videoId: string, extra: { options?: Options; redoPart1?: boolean } = {}) =>
  sendJSON<ContinueResult>('POST', '/api/test-part/continue', { videoId, ...extra });
export const testPartCancel = (videoId: string) => sendJSON<object>('POST', '/api/test-part/cancel', { videoId });
export const testPartStop = (videoId: string) => sendJSON<object>('POST', '/api/test-part/stop', { videoId });
export const setPosted = (videoId: string, ep: string, posted: boolean, platform?: Platform) => sendJSON<object>('POST', '/api/posted', { videoId, ep, posted, ...(platform ? { platform } : {}) });
export const start = (url: string, options: Options, testPart: boolean) => sendJSON<StartResult>('POST', '/api/start', { url, options, testPart });
export const quickQueue = (urls: string[], options: Options) => sendJSON<{ ok: true; added: number; skipped: number }>('POST', '/api/quick-queue', { urls, options });
export const retryQueueRow = (id: string) => sendJSON<StartResult>('POST', '/api/queue/retry', { id });
export const resume = (videoId: string, languageOk?: true) => sendJSON<StartResult>('POST', '/api/resume', { videoId, ...(languageOk ? { languageOk } : {}) });
export const redoPart = (videoId: string, ep: string) => sendJSON<StartResult>('POST', '/api/part/redo', { videoId, ep });
export const cancelPart = (videoId: string, epId: string, cancelled: boolean) => sendJSON<object>('POST', '/api/cancel', { videoId, epId, cancelled });
export const makeOnly = (videoId: string, make: string[]) => sendJSON<object>('POST', '/api/cancel', { videoId, make });
export const cancelRest = (videoId: string, cancelled: boolean) => sendJSON<object>('POST', '/api/cancel', { videoId, all: true, cancelled });
export const reveal = (videoId: string) => sendJSON<object>('POST', '/api/reveal', { videoId });
export const deleteMovie = (videoId: string) => sendJSON<object>('POST', '/api/delete', { videoId });
export const reusePlan = (videoId: string, options: Options) => sendJSON<ReusePlan>('POST', '/api/reuse', { videoId, options });
export const rerun = (videoId: string, options: Options) => sendJSON<StartResult>('POST', '/api/rerun', { videoId, options });
export const queue = (action: 'pause' | 'resume' | 'remove' | 'hold' | 'run-next' | 'move' | 'clear-finished', body: Record<string, unknown> = {}) =>
  sendJSON<object>('POST', `/api/queue/${action}`, body);

// -- the posting schedule. Every change answers with the whole view. --- Refactor #6 pilot: these calls read their
// request and answer types from src/posting/scheduleApi.ts, the table server.ts implements, so the page and the server can't
// drift apart without a type error.
const schedule = <K extends keyof ScheduleRoutes>(route: K, ...body: ScheduleRoutes[K]['req'] extends void ? [] : [ScheduleRoutes[K]['req']]) => {
  const [method, path] = route.split(' ') as ['GET' | 'POST', string];
  return call<ScheduleRoutes[K]['res']>(method, path, body[0]);
};
export type { PostFields };
export const getSchedule = () => schedule('GET /api/schedule');
export const addPost = (videoId: string, ep: string, fields: PostFields) => schedule('POST /api/schedule/add', { videoId, ep, ...fields });
export const changePost = (id: string, fields: PostFields) => schedule('POST /api/schedule/change', { id, ...fields });
export const removePost = (id: string) => schedule('POST /api/schedule/remove', { id });
export const confirmPosts = (tiktok: TiktokMode | null = null, only?: string[]) =>
  schedule('POST /api/schedule/confirm', { ...(tiktok ? { tiktok } : {}), ...(only ? { only } : {}) });
export const postFirstMinutes = async (id: string) => {
  await changePost(id, { ytFirst: true });
  return confirmPosts(null, [id]);
};
export interface FullPost { platform: string; username: string; status: string; url: string | null; error: string | null }
export const postFull = (videoId: string, all = false, speed = '1', caption?: string, ytShort = false, ytDraft = false) => sendJSON<{ ok: true }>('POST', '/api/post-full', { videoId, all, speed, ytShort, ...(ytDraft ? { ytDraft } : {}), ...(caption !== undefined ? { caption } : {}) });
export const cancelPost = (videoId: string, ep: string) => sendJSON<{ cancelled: boolean }>('POST', '/api/post/cancel', { videoId, ep });
export const viewFull = (videoId: string) => sendJSON<{ posts: FullPost[]; busy: boolean }>('POST', '/api/post-full/view', { videoId });
export const refreshInsights = () => sendJSON<ScheduleData>('POST', '/api/insights/refresh', {});
export const skipAdvice = (videoId: string, skip: boolean) => sendJSON<ScheduleData>('POST', '/api/advice/skip', { videoId, skip });
export const askAdvice = () => sendJSON<ScheduleData>('POST', '/api/advice', {});
export const getCaptions = () => getJSON<{ captions: CaptionSettings; defaults: CaptionSettings }>('/api/captions');
export const putCaptions = (c: CaptionSettings) => sendJSON<{ captions: CaptionSettings; defaults: CaptionSettings }>('PUT', '/api/captions', c);
export const renderCaption = (videoId: string, ep: string, write = false) => sendJSON<{ captions: Partial<Record<Platform, string>>; caption: string }>('POST', '/api/captions/render', { videoId, ep, ...(write ? { write } : {}) });
export const savePartTexts = (videoId: string, ep: string, captions: Partial<Record<Platform, string>>) => sendJSON<{ captions: Partial<Record<Platform, string>> }>('PUT', '/api/captions/part', { videoId, ep, captions });
export const writeYoutubeDescription = (videoId: string, ep: string) => sendJSON<{ description: string }>('POST', '/api/captions/youtube-description', { videoId, ep });
export const writeTitles = (videoId: string, kind: 'facebook' | 'youtube' = 'facebook') => sendJSON<ScheduleData>('POST', '/api/titles/write', { videoId, kind });
export const putTitles = (videoId: string, t: { en?: string; km?: string; yt?: string }) => sendJSON<ScheduleData>('PUT', '/api/titles', { videoId, ...t });

export const getAgent = () => getJSON<AgentView>('/api/agent');
export const sendAgent = (message: string) => sendJSON<AgentView>('POST', '/api/agent/send', { message });
export const clearAgent = () => sendJSON<AgentView>('POST', '/api/agent/clear', {});

const aq = (a: AnalyticsQuery, extra: Record<string, string> = {}) => q({ range: a.range, platform: a.platform, ...(a.start ? { start: a.start } : {}), ...(a.end ? { end: a.end } : {}), ...extra });
export const getAnalytics = async (a: AnalyticsQuery): Promise<AnalyticsBoard> => (await getJSON<{ board: AnalyticsBoard }>(`/api/analytics?${aq(a)}`)).board;
export const getAnalyticsPosts = (page: number, a: AnalyticsQuery) => getJSON<AnalyticsPage>(`/api/analytics/posts?${aq(a, { page: String(page) })}`);
export const refreshAnalytics = () => sendJSON<object>('POST', '/api/analytics/refresh', {});

export const getCover = async (videoId: string): Promise<CoverStatus & { prompt: GeminiPrompt | null; story: string | null; originalTitle: string }> => {
  const { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt, prompt, story, originalTitle } = await getJSON<CoverStatus & { prompt: GeminiPrompt | null; story: string | null; originalTitle?: string }>(`/api/cover?${q({ videoId })}`);
  return { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt, prompt, story, originalTitle: originalTitle ?? '' };
};
export const putOriginalTitle = async (videoId: string, title: string) => (await sendJSON<{ originalTitle: string }>('PUT', '/api/original-title', { videoId, title })).originalTitle;
export const fetchSiteCover = async (videoId: string): Promise<void> => void (await sendJSON('POST', '/api/cover/site', { videoId }));
export const setLogoSpot = async (videoId: string, spot: LogoPos): Promise<CoverStatus> => {
  const { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt } = await sendJSON<CoverStatus>('POST', '/api/cover/logo', { videoId, spot });
  return { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt };
};
export const setThumbPlatforms = async (videoId: string, platforms: Platform[]): Promise<CoverStatus> => {
  const { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt } = await sendJSON<CoverStatus>('POST', '/api/cover/platforms', { videoId, platforms });
  return { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt };
};
// The picture each app would get as its thumbnail for this part (url null: it posts without one, `note` says why).
export const previewCovers = async (videoId: string, ep: string) => (await sendJSON<{ apps: Record<'facebook' | 'tiktok' | 'youtube', { url: string | null; note: string }> }>('POST', '/api/cover/preview', { videoId, ep })).apps;
export const coverSourceUrl = (videoId: string, at: string | null, which: 'source' | 'landscape' = 'source') => `/files/${encodeURIComponent(videoId)}/cover/${which}${at ? `?v=${encodeURIComponent(at)}` : ''}`;
export const writeGeminiPrompt = async (videoId: string, retell = false, style: 'anime' | 'real' = 'anime', storyOnly = false): Promise<GeminiPrompt> => (await sendJSON<{ prompt: GeminiPrompt }>('POST', '/api/cover/prompt', { videoId, retell, style, storyOnly })).prompt;
export const useDefaultPrompt = async (videoId: string): Promise<GeminiPrompt> => (await sendJSON<{ prompt: GeminiPrompt }>('POST', '/api/cover/prompt', { videoId, mode: 'default' })).prompt;
export const removeCover = async (videoId: string): Promise<CoverStatus> => {
  const { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt } = await sendJSON<CoverStatus>('POST', '/api/cover/remove', { videoId });
  return { cover, at, logo, spots, thumbs, aspect, parts, landscape, landscapeAt };
};
export const coverUrl = (videoId: string, ep: string, at: string | null) => `/files/${encodeURIComponent(videoId)}/cover/${ep}.jpg${at ? `?v=${encodeURIComponent(at)}` : ''}`;

export const fileUrl = (videoId: string, ep: string, name: string) => `/files/${encodeURIComponent(videoId)}/${ep}/${name}`;
export const thumbUrl = (videoId: string) => `/files/${encodeURIComponent(videoId)}/thumb.jpg`;

const previewQuery = (p: PreviewParams): string => {
  const at = p.at.toFixed(1);
  if (p.plain) return q({ videoId: p.videoId, plain: '1', at });
  return q({
    videoId: p.videoId,
    style: p.style ?? 'outline',
    position: p.position ?? 'bottom',
    hide: p.hide ?? 'none',
    cover: p.cover ?? 'frostedSoft',
    bandTop: String(p.bandTop ?? 0.78),
    bandHeight: String(p.bandHeight ?? 0.12),
    ...(p.logo && { logo: p.logo }),
    ...(p.balanced && { balanced: '1' }),
    ...(p.raised && { raised: '1' }),
    ...(p.textSize && { textSize: p.textSize }),
    ...(p.glow && { glow: '1' }),
    ...(p.beside && { beside: '1' }),
    ...(p.noText && { text: '0' }),
    ...(p.flip && { flip: '1' }),
    ...(p.fx?.fill && { fill: '1' }),
    ...(p.fx?.landscape && { landscape: '1' }),
    ...(p.fx?.bars && { bars: '1' }),
    ...(p.fx?.fade && { fade: '1' }),
    ...(p.fx?.deband && { deband: '1' }),
    ...(p.fx?.tilt && { tilt: p.fx.tilt }),
    ...(p.fx?.light && { light: p.fx.light }),
    ...(p.fx?.punch && { punch: p.fx.punch }),
    ...(p.fx?.grade && { grade: p.fx.grade }),
    ...(p.fx?.clean && { clean: p.fx.clean }),
    ...(p.fx?.texture && { texture: p.fx.texture }),
    ...(p.fx?.border && { border: p.fx.border }),
    ...(p.template && { template: p.template }),
    ...(p.overlay && { overlay: JSON.stringify(p.overlay) }),
    ...(p.crop && { crop: `${p.crop.x},${p.crop.y},${p.crop.w},${p.crop.h}` }),
    ...(p.lang && { lang: p.lang }),
    ...(p.blurStrength !== undefined && { blurStrength: String(p.blurStrength) }),
    at,
  });
};
export const templateSampleUrl = (id: string, lang: 'km' | 'en') => `/api/template-sample?${q({ id, lang })}`;
export const subPreviewUrl = (p: PreviewParams) => `/api/sub-preview?${previewQuery(p)}`;

let lastBlob: string | null = null;
export async function fetchPreview(p: PreviewParams): Promise<{ url: string; at: number; pic: number }> {
  let r: Response;
  try {
    r = await fetch(subPreviewUrl(p));
  } catch {
    throw new ApiError(NO_ANSWER, 0);
  }
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(j.error ?? `preview failed (${r.status})`, r.status);
  }
  const at = Number(r.headers.get('X-Preview-At') ?? p.at);
  const url = URL.createObjectURL(await r.blob());
  if (lastBlob && !p.plain) URL.revokeObjectURL(lastBlob);
  if (!p.plain) lastBlob = url;
  const pic = Number(r.headers.get('X-Preview-Pic') ?? 1);
  return { url, at: Number.isFinite(at) ? at : p.at, pic: pic > 0 && pic <= 1 ? pic : 1 };
}

export type { Progress };
export type { EpisodePresets };
export const translateTitle = (text: string) => sendJSON<{ en: string }>('POST', '/api/translate-title', { text });

export const fetchVoice = async (): Promise<VoiceState> => {
  const { saved, pending } = await call<VoiceState>('GET', '/api/voice?lang=km');
  return { saved, pending };
};
export const saveVoice = async (words: string): Promise<VoiceState> => {
  const { saved, pending } = await call<VoiceState>('POST', '/api/voice/save', { lang: 'km', words, mine: true });
  return { saved, pending };
};
// `v` changes after each upload or save, so the player never plays the old clip from its cache.
export const voiceAudioUrl = (which: 'saved' | 'pending', v: string | number) => `/api/voice/audio?lang=km&which=${which}&v=${encodeURIComponent(String(v))}`;
