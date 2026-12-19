import { useEffect, useRef } from 'preact/hooks';
import { RunClock } from './ui/RunClock.js';
import { Icon, type IconName } from './ui/Icon.js';
import { focusView, useRoute } from './router.js';
import { hrefOf, type Route } from './logic/route.js';
import { headerStatus } from './logic/status.js';
import { dataStore } from './state/data.js';
import { setTheme, themeStore } from './state/theme.js';
import { liveStore } from './state/live.js';
import { dismissToast, toastStore } from './state/toast.js';
import { useStore } from './state/store.js';
import { useInbox } from './state/useInbox.js';
import { HomeView } from './views/home/HomeView.js';
import { NewMovieView } from './views/new/NewMovieView.js';
import { LibraryView } from './views/library/LibraryView.js';
import { MovieView } from './views/movie/MovieView.js';
import { MovieSettingsView } from './views/movie/MovieSettingsView.js';
import { PostView } from './views/movie/PostView.js';
import { LinesView } from './views/movie/LinesView.js';
import { CheckEditView } from './views/movie/CheckEditView.js';
import { CutView } from './views/movie/CutView.js';
import { ClipEditView } from './views/movie/ClipEditView.js';
import { PartEditView } from './views/movie/PartEditView.js';
import { SyncView } from './views/movie/SyncView.js';
import { ReportView } from './views/movie/ReportView.js';
import { SettingsView } from './views/settings/SettingsView.js';
import { ScheduleView } from './views/schedule/ScheduleView.js';
import { AnalyticsView } from './views/analytics/AnalyticsView.js';
import { BestTimesView } from './views/besttimes/BestTimesView.js';
import { PostProgress } from './ui/PostProgress.js';
import { CopyJobs } from './views/movie/PartsTable.js';
import { Player } from './views/player/Player.js';
import { AgentDrawer } from './views/agent/AgentDrawer.js';
import { agentStore, toggleAgent } from './state/agent.js';

const APP_NAME = 'KhmerDub';

// The logo (master copy: web/logo.svg): a speech bubble for the dubbing, an H whose uprights are film strips. the sky
// fill with the H in --on-accent (never white on sky).
function BrandMark() {
  return (
    <svg class="brand-mark" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <path style={{ fill: 'var(--accent)' }} d="M8 2h16a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H13l-5 4.5V26a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6z" />
      <path style={{ fill: 'var(--on-accent)' }} d="M8.5 6h5v6h5V6h5v16h-5v-6h-5v6h-5z" />
      <path style={{ fill: 'var(--accent)' }} d="M10.25 8h1.5v1.5h-1.5zm0 5.25h1.5v1.5h-1.5zm0 5.25h1.5V20h-1.5zm10-10.5h1.5v1.5h-1.5zm0 5.25h1.5v1.5h-1.5zm0 5.25h1.5V20h-1.5z" />
    </svg>
  );
}

const NAV: { label: string; short?: string; icon: IconName; route: Route; active: (r: Route) => boolean }[] = [
  { label: 'Home', icon: 'home', route: { name: 'home' }, active: (r) => r.name === 'home' },
  { label: 'New movie', short: 'New', icon: 'plus', route: { name: 'new', step: 'source' }, active: (r) => r.name === 'new' },
  { label: 'Library', icon: 'film', route: { name: 'library' }, active: (r) => r.name === 'library' || r.name === 'movie' || r.name === 'movieSettings' || r.name === 'lines' || r.name === 'check' || r.name === 'post' || r.name === 'cut' || r.name === 'clipEdit' || r.name === 'partEdit' || r.name === 'sync' || r.name === 'report' },
  { label: 'Schedule', icon: 'calendar', route: { name: 'schedule' }, active: (r) => r.name === 'schedule' },
  { label: 'Analytics', icon: 'activity', route: { name: 'analytics' }, active: (r) => r.name === 'analytics' },
  { label: 'Best times', short: 'Times', icon: 'clock', route: { name: 'bestTimes' }, active: (r) => r.name === 'bestTimes' },
  { label: 'Settings', icon: 'settings', route: { name: 'settings' }, active: (r) => r.name === 'settings' },
];

function Badge({ tone, children, hidden }: { tone: 'warn' | 'accent' | 'muted'; children: string; hidden?: string }) {
  return (
    <span class={`badge tone-${tone}`}>
      {children}
      {hidden && <span class="sr"> {hidden}</span>}
    </span>
  );
}

function useBadges() {
  const inbox = useInbox();
  const running = useStore(liveStore, (s) => !!s.snap?.running);
  const movies = useStore(dataStore, (s) => s.history.length);
  return { home: inbox.length > 0 ? <Badge tone="warn" hidden={inbox.length === 1 ? 'needs you' : 'need you'}>{String(inbox.length)}</Badge> : running ? <Badge tone="accent">1 running</Badge> : null, library: movies > 0 ? <Badge tone="muted" hidden="movies">{String(movies)}</Badge> : null };
}

function Nav({ route, bottom }: { route: Route; bottom?: boolean }) {
  const badges = useBadges();
  const items = NAV.map((n) => (
    <li key={n.label}>
      <a class="navlink" href={hrefOf(n.route)} aria-current={n.active(route) ? 'page' : undefined}>
        <Icon name={n.icon} size={bottom ? 22 : 18} />
        <span class={bottom ? undefined : 'nl-label'}>{bottom ? (n.short ?? n.label) : n.label}</span>
        {n.label === 'Home' ? badges.home : n.label === 'Library' ? badges.library : null}
      </a>
    </li>
  ));
  return (
    <nav class={bottom ? 'bottomnav' : 'topnav'} aria-label="Main">
      <ul>{items}</ul>
    </nav>
  );
}

function HeaderStatus({ inboxCount }: { inboxCount: number }) {
  const snap = useStore(liveStore, (s) => s.snap);
  const connection = useStore(liveStore, (s) => s.connection);
  const st = headerStatus(snap, inboxCount, connection);
  return (
    <a class={`statuspill tone-${st.tone}`} href="#home" title="Go to Home">
      {snap?.running && <span class="spin" aria-hidden="true" />}
      <span class="st-text" role="status">
        {st.text}
        {st.wide && <span class="wide-only">{st.wide}</span>}
      </span>
      {snap?.running && snap.startedAt ? (
        <span aria-hidden="true">
          {' · '}
          <RunClock startedAt={snap.startedAt} />
        </span>
      ) : null}
    </a>
  );
}

function ThemeSwitch() {
  const theme = useStore(themeStore, (s) => s.theme);
  return (
    <div class="themeswitch" role="group" aria-label="Colour theme">
      <button type="button" aria-pressed={theme === 'light'} aria-label="Light" title="Light" onClick={() => setTheme('light')}>
        <Icon name="sun" size={18} />
      </button>
      <button type="button" aria-pressed={theme === 'dark'} aria-label="Dark" title="Dark" onClick={() => setTheme('dark')}>
        <Icon name="moon" size={18} />
      </button>
    </div>
  );
}

function AgentToggle() {
  const open = useStore(agentStore, (s) => s.open);
  return (
    <button id="agent-toggle" type="button" class="agent-toggle" aria-expanded={open} aria-label="Assistant" title="Assistant: record and read your results" onClick={() => toggleAgent()}>
      <Icon name="message" size={18} />
      <span class="agent-toggle-label">Assistant</span>
    </button>
  );
}

function Toasts() {
  const toasts = useStore(toastStore, (s) => s.toasts);
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          <span>{t.text}</span>
          {t.actionHref && (
            <a href={t.actionHref} onClick={() => dismissToast(t.id)}>
              {t.actionLabel ?? 'Open'}
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

function View({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <HomeView />;
    case 'new':
      return <NewMovieView step={route.step} />;
    case 'library':
      return <LibraryView />;
    case 'schedule':
      return <ScheduleView videoId={route.videoId} />;
    case 'analytics':
      return <AnalyticsView />;
    case 'bestTimes':
      return <BestTimesView />;
    case 'movie':
      return <MovieView id={route.id} />;
    case 'movieSettings':
      return <MovieSettingsView id={route.id} />;
    case 'lines':
      return <LinesView id={route.id} ep={route.ep} />;
    case 'check':
      return <CheckEditView key={`${route.id}/${route.ep}`} id={route.id} ep={route.ep} />;
    case 'post':
      return <PostView id={route.id} ep={route.ep} />;
    case 'cut':
      return <CutView id={route.id} ep={route.ep} />;
    case 'clipEdit':
      return <ClipEditView id={route.id} n={route.n} />;
    case 'partEdit':
      return <PartEditView id={route.id} ep={route.ep} />;
    case 'sync':
      return <SyncView id={route.id} ep={route.ep} />;
    case 'report':
      return <ReportView id={route.id} />;
    case 'settings':
      return <SettingsView section={route.section} />;
  }
}

function useDocumentTitle(inboxCount: number) {
  const snap = useStore(liveStore, (s) => s.snap);
  const connection = useStore(liveStore, (s) => s.connection);
  const st = headerStatus(snap, inboxCount, connection);
  const eps = snap?.progress?.episodes.filter((e) => e.status !== 'cancelled') ?? [];
  const finished = !snap?.running && eps.length > 0 && eps.every((e) => e.status === 'done');
  const title = snap?.running ? `● ${st.text.split(' · ')[0]} · ${APP_NAME}` : inboxCount > 0 ? `(${inboxCount}) ${APP_NAME}` : finished ? `✓ Done · ${APP_NAME}` : APP_NAME;
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function App() {
  const route = useRoute();
  const inbox = useInbox();
  useDocumentTitle(inbox.length);
  const first = useRef(true);
  const href = hrefOf(route);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    focusView(route);
    // Only a change of address moves focus eslint-disable-next-line react-hooks/exhaustive-deps
  }, [href]);
  return (
    <>
      <a
        class="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault(); // The address must not change
          document.querySelector<HTMLElement>('main [data-heading]')?.focus();
        }}
      >
        Skip to content
      </a>
      <header class="header">
        <div class="header-in">
          <a class="brand" href="#home">
            <BrandMark />
            <span class="brand-name">{APP_NAME}</span>
          </a>
          <Nav route={route} />
          <div class="header-end">
            <HeaderStatus inboxCount={inbox.length} />
            <AgentToggle />
            <ThemeSwitch />
          </div>
        </div>
      </header>
      {/* Unit 97: every page is 100% wide up to --page-max (layout.css); only the part editor has its own class. */}
      <main id="main" class={route.name === 'partEdit' || route.name === 'check' ? 'editor' : undefined}>
        <View route={route} />
      </main>
      <Nav route={route} bottom />
      <AgentDrawer />
      <Toasts />
      <PostProgress />
      <CopyJobs />
      <Player />
    </>
  );
}
