// Type-only. Keeps web/src/api/types.ts honest: if a shape the server sends or accepts changes, `npm run typecheck`
// fails here. When it does, change types.ts to match the server, never the other way round.
import type * as Web from '../../web/src/api/types.js';
import type { Options, SavedPreset } from '../render/options.js';
import type { Progress } from '../core/progress.js';
import type { Snapshot } from './server.js';
import type { Cue } from '../translate/review.js';
import type { UiSettings } from './notify.js';
import type { history, MovieDisk } from '../library/library.js';
import type { publicKeys } from '../core/keys.js';
import type { LoadProgress } from '../source/ytdlp.js';

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const options: Same<Web.Options, Options> = true; // Sent both ways: must be identical
export const progress = (p: Progress): Web.Progress => p;
export const progressBack = (p: Web.Progress): Progress => p;
export const snap = (s: Omit<Snapshot, 'queue'>): Omit<Web.Snapshot, 'queue'> => s;
export const hist = (h: Awaited<ReturnType<typeof history>>[number]): Web.HistoryJob => h;
export const disk = (d: MovieDisk): Web.MovieDisk => d;
export const keys = (k: ReturnType<typeof publicKeys>): Web.Keys => k;
export const cue = (c: Cue): Web.Cue => c;
export const preset = (p: SavedPreset): Web.SavedPreset => p;
export const ui = (u: UiSettings & { blocked: boolean; supported: boolean }): Web.UiSettings => u;
export const loadProgress = (p: LoadProgress & { videoId: string }): Web.LoadProgress => p;
export const loadProgressBack = (p: Web.LoadProgress): LoadProgress & { videoId: string } => p;
import type { ShownPost, PartView } from '../posting/schedule.js';
import type { InsightsView } from '../posting/insights.js';
import type { Advice } from '../posting/advisor.js';
import type { Account } from '../posting/zernio.js';
export const shownPost = (p: ShownPost): Web.PlannedPost => p;
export const planPart = (p: PartView): Web.PlanPart => p;
export const insightsView = (i: InsightsView): Web.InsightsView => i;
export const advice = (a: Advice): Web.Advice => a;
export const account = (a: Account): Web.Account => a;
import type { Titles, CaptionSettings } from '../posting/captions.js';
export const titles = (t: Titles): Web.MovieTitles => t;
export const captionSettings: Same<Web.CaptionSettings, CaptionSettings> = true;
import type { Board, PostsPage } from '../posting/analytics.js';
export const analyticsBoard = (b: Board): Web.AnalyticsBoard => b;
export const analyticsPage = (p: PostsPage): Web.AnalyticsPage => p;
import type { Covers } from '../library/covers.js';
export const coverStatus = (c: Awaited<ReturnType<Covers['status']>>): Web.CoverStatus => c;
import type { GeminiPrompt } from '../library/coverPrompt.js';
export const geminiPrompt = (g: GeminiPrompt): Web.GeminiPrompt => g;
import type { Turn } from '../posting/agent.js';
export const agentTurn = (t: Turn): Web.AgentTurn => t;
import type { ClipSet, ClipLength } from '../library/clips.js';
export const clipSet = (s: ClipSet): Web.ClipSet => s;
export const clipLength: Same<Web.ClipLength, ClipLength> = true;
import type { Mood, publicMoods } from '../music/moods.js';
export const mood: Same<Web.Mood, Mood> = true;
export const trackMoods = (m: ReturnType<typeof publicMoods>): Web.TrackMoods => m;
import type { MusicPlan } from '../music/musicPlan.js';
export const musicPlan = (p: MusicPlan): Web.MusicPlan => p;
import type { Cut, LineEdit, LineStyle, TextOverlay } from '../render/partEdit.js';
export const lineStyle: Same<Web.LineStyle, LineStyle> = true;
export const lineEdit: Same<Web.LineEdit, LineEdit> = true;
export const cut: Same<Web.Cut, Cut> = true;
export const textOverlay: Same<Web.TextOverlay, TextOverlay> = true;
// Refactor #6 pilot: the Schedule routes are one table (scheduleApi.ts). server.ts answers through Answer<route> and
// client.ts sends through the route's req, so drift fails typecheck there. Pinned here: a request missing a field the
// route needs does not compile.
import type { ScheduleRoutes } from '../posting/scheduleApi.js';
// @ts-expect-error Add needs ep
export const addWithoutEp: ScheduleRoutes['POST /api/schedule/add']['req'] = { videoId: 'local-0a1b2c3d' };
