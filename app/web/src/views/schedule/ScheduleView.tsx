import { useEffect, useRef, useState } from 'preact/hooks';
import { setLeaveGuard } from '../../router.js';
import * as api from '../../api/client.js';
import type { Platform, PlanPart, ScheduleData, TiktokMode } from '../../api/types.js';
import { plural } from '../../logic/format.js';
import { addDays, atIso, DOW, peakAt, platformsFor, partPlatforms, PLATFORM_NAMES, BANDS, cellOpen, dropTime, isoDay, monday, newMovies, partsToPlan, postedParts, type Band, zoneText } from '../../logic/schedule.js';
import { planKey } from '../../logic/posted.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { useMedia } from '../../state/media.js';
import { applySchedule, loadSchedule, scheduleStore, useScheduleRefresh } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { NeedsAttention } from './NeedsAttention.js';
import { PartsRail } from './PartsRail.js';
import { PostEditor } from './PostEditor.js';
import { ScheduleBar } from './ScheduleBar.js';
import { StateLegend } from './StateLegend.js';
import { WeekGrid } from './WeekGrid.js';
import { useScheduleDrag, type Dragged, type DragView, type DropTarget } from './useScheduleDrag.js';

const SIDE_EDITOR = '(min-width: 1200px)';
const WIDE = '(min-width: 900px)';

const keyOf = (p: { videoId: string; ep: string }) => planKey(p.videoId, p.ep);

function nextTime(d: ScheduleData, platforms: Platform[]): string {
  const now = new Date();
  const taken = new Set(d.plan.posts.map((p) => Date.parse(p.at)));
  for (const p of platforms) {
    const t = d.insights.best[p]?.next.find((x) => !taken.has(Date.parse(x)));
    if (t) return t;
  }
  const evening = BANDS[2]!;
  for (let i = 0; i < 60; i++) {
    const day = isoDay(addDays(now, i));
    if (!cellOpen(day, evening, now)) continue;
    const min = dropTime(d.plan.posts, day, evening, now);
    if (!d.plan.posts.some((p) => Date.parse(p.at) === Date.parse(atIso(day, min)))) return atIso(day, min);
  }
  return atIso(isoDay(addDays(now, 1)), evening.at);
}

export function ScheduleView({ videoId }: { videoId?: string | undefined }) {
  const data = useStore(scheduleStore, (s) => s.data);
  const loadError = useStore(scheduleStore, (s) => s.error);
  const [week, setWeek] = useState(() => monday(new Date()));
  const [selected, setSelected] = useState<string | null>(null);
  // The open editor has changes not saved: closing it, opening another post or pressing Schedule asks first.
  // ponytail: the browser's own confirm box; a styled dialog if it looks out of place
  const unsaved = useRef(false);
  const leave = () => !unsaved.current || confirm('This post has changes you have not saved. Press Cancel to go back and press Save, or OK to throw them away.');
  useEffect(() => {
    setLeaveGuard(leave);
    return () => setLeaveGuard(null);
  }, []);
  const [placing, setPlacing] = useState<PlanPart | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState<{ day: string; min: number; label: string } | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const wide = useMedia(WIDE);
  const wideSide = useMedia(SIDE_EDITOR);

  const drop = useAction(async (item: Dragged, t: DropTarget) => {
    const d = scheduleStore.get().data;
    if (!d) return;
    if (t.kind === 'rail') {
      if (item.kind !== 'post') return;
      applySchedule(await api.removePost(item.post.id));
      if (selected === item.post.id) setSelected(null);
      return `${item.label} taken off the week.`;
    }
    const at = atIso(t.day, t.min);
    if (item.kind === 'part') {
      await addDraft(item.part.videoId, item.part.ep, at, platformsNow(d, item.part), item.label);
      return 'Draft added. Check it, then press Schedule.';
    }
    if (Date.parse(at) === Date.parse(item.post.at)) return;
    applySchedule(await api.changePost(item.post.id, { at }));
    return item.post.state === 'draft' ? undefined : 'Moved, and back to draft: press Schedule to send it again.';
  });
  const drag = useScheduleDrag({ posts: data?.plan.posts.filter((p) => !p.immediate) ?? [], daysAhead: data?.plan.daysAhead ?? 7, onDrop: (i, t) => void drop.run(i, t) });

  useScheduleRefresh();

  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!videoId) return void (shown.current = null);
    if (!data || shown.current === videoId) return;
    shown.current = videoId;
    const mine = data.plan.posts
      .filter((p) => p.videoId === videoId && !p.immediate && ['scheduled', 'draft', 'hold'].includes(p.state))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const p = mine.find((x) => x.state === 'scheduled') ?? mine[0];
    if (!p) return void toast('Nothing of this movie is on the schedule.');
    setWeek(monday(new Date(p.at)));
    pick(p.id);
    setTimeout(() => document.querySelector('.sch-card.is-selected')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }, [data, videoId]);

  function pick(id: string) {
    if (id !== selected && !leave()) return;
    setSelected(id);
    if (!matchMedia(SIDE_EDITOR).matches) requestAnimationFrame(() => editor.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  const platformsNow = (d: ScheduleData, part: PlanPart): Platform[] => {
    const free = partPlatforms(part, d.plan.posts, [...new Set(d.setup.accounts.map((a) => a.platform))]).filter((x) => !x.on).map((x) => x.platform);
    const usual = free.filter((p) => platformsFor(part.ep).includes(p));
    return usual.length ? usual : free;
  };

  async function addDraft(videoId: string, ep: string, at: string, platforms: Platform[], label: string) {
    const before = new Set(scheduleStore.get().data?.plan.posts.map((p) => p.id));
    const when = new Date(at);
    setWeek(monday(when));
    setPending({ day: at.slice(0, 10), min: when.getHours() * 60 + when.getMinutes(), label });
    let d;
    try {
      d = await api.addPost(videoId, ep, { at, platforms });
    } finally {
      setPending(null);
    }
    applySchedule(d);
    const made = d.plan.posts.find((p) => !before.has(p.id));
    if (made) {
      pick(made.id);
      setWeek(monday(new Date(made.at)));
    }
  }

  const plan = useAction(async (p: PlanPart) => {
    if (!data) return;
    setPlanning(keyOf(p));
    try {
      const platforms = platformsNow(data, p);
      await addDraft(p.videoId, p.ep, nextTime(data, platforms), platforms, `${p.title} · ${p.partTitle}`);
    } finally {
      setPlanning(null);
    }
    return 'Draft added. Check it, then press Schedule.';
  });
  const place = useAction(async (day: string, band: Band) => {
    if (!data || !placing) return;
    await addDraft(placing.videoId, placing.ep, atIso(day, dropTime(data.plan.posts, day, band, new Date())), platformsNow(data, placing), `${placing.title} · ${placing.partTitle}`);
    setPlacing(null);
    return 'Draft added. Check it, then press Schedule.';
  });
  const send = useAction(async (tiktok: TiktokMode | null) => {
    const r = await api.confirmPosts(tiktok);
    applySchedule(r);
    setAsking(false);
    return r.queued ? `${plural(r.queued, 'post')} scheduled.` : 'Nothing to schedule.';
  });
  const mark = useAction(async (p: PlanPart, platform: Platform, on: boolean) => {
    await api.setPosted(p.videoId, p.ep, on, platform);
    await loadSchedule();
    return `${p.partTitle}: ${on ? 'marked posted' : 'no longer marked'} on ${PLATFORM_NAMES[platform]}.`;
  });

  if (!data) {
    return (
      <>
        <h1 data-heading tabIndex={-1}>Schedule</h1>
        {loadError ? <ErrorBox message={loadError} /> : <p class="muted" role="status">Loading…</p>}
      </>
    );
  }

  const post = data.plan.posts.find((p) => p.id === selected) ?? null;
  const part = post && data.parts.find((p) => keyOf(p) === keyOf(post));
  const s = data.setup;
  const connected = [...new Set(s.accounts.map((a) => a.platform))];
  const rail = partsToPlan(data.parts, data.plan.posts, connected);
  const open = marking ? data.parts.find((p) => keyOf(p) === marking) : undefined;
  if (open && !rail.includes(open)) rail.unshift(open);
  const gridPosts = data.plan.posts.filter((p) => !p.immediate);
  const weekStart = isoDay(week);
  const weekEnd = isoDay(addDays(week, 6));
  const weekPosts = gridPosts.filter((p) => { const d = isoDay(new Date(p.at)); return d >= weekStart && d <= weekEnd; });

  return (
    <>
      <header class="sch-top">
        <div>
          <h1 data-heading tabIndex={-1}>Schedule</h1>
          {s.configured && !s.error && s.accounts.length > 0 && (
            <ul class="sch-accounts" aria-label="Posting to">
              {s.accounts.map((a) => (
                <li key={a.id} class={`sch-acct is-${a.platform}`}>
                  <span class="sch-acct-dot" aria-hidden="true" />
                  {PLATFORM_NAMES[a.platform]} <span class="hint">{a.username}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>
      {!s.configured ? (
        <Callout tone="warn" title="Posting isn't set up" actions={<Button kind="link" href="#settings/keys">Add the Zernio key</Button>}>
          You can plan now. To post, add your Zernio key in Settings, and connect your accounts at zernio.com.
        </Callout>
      ) : s.error ? (
        <Callout tone="error" title="Zernio">{s.error}</Callout>
      ) : !s.accounts.length ? (
        <Callout tone="warn" title="No account connected">No Facebook, TikTok or YouTube account is connected in Zernio. Connect one at zernio.com, then reload. Your drafts can't get a platform until then.</Callout>
      ) : null}
      <ScheduleBar
        posts={data.plan.posts}
        hasCover={(v, ep) => !!data.parts.find((x) => x.videoId === v && x.ep === ep)?.coverAt}
        asking={asking}
        busy={send.busy}
        error={send.error}
        onAsk={() => leave() && setAsking(true)}
        onNo={() => setAsking(false)}
        onYes={(tiktok) => void send.run(tiktok)}
        onFix={pick}
      />
      <NeedsAttention posts={data.plan.posts} onOpen={pick} />
      <div class="sch-layout">
        <aside class="sch-side">
          {post && wideSide ? (
            <PostEditor key={`${post.id}|${post.at}|${post.state}|${JSON.stringify(post.captions)}`} post={post} titles={data.titles[post.videoId] ?? null} accounts={s.accounts} durationSec={part?.durationSec ?? 0} wide={!!part?.wide} onClose={() => leave() && setSelected(null)} onDirty={(d) => (unsaved.current = d)} />
          ) : (
        <PartsRail parts={rail} posted={postedParts(data.parts, data.plan.posts, connected)} fresh={newMovies(data.parts, data.plan.posts, connected)} posts={data.plan.posts} connected={connected} marking={marking} onMarking={setMarking} onMark={(p, pl, on) => void mark.run(p, pl, on)} placing={placing ? keyOf(placing) : null} busyKey={planning} onPlan={(p) => void plan.run(p)} onPlace={setPlacing} source={drag.source} dropping={drag.view?.item.kind === 'post' ? (drag.view.target?.kind === 'rail' ? 'over' : 'can') : 'no'} moving={drag.view?.item.kind === 'part' ? keyOf(drag.view.item.part) : null} />
          )}
        </aside>
        <div class="sch-main">
          {drag.view && <DragLine view={drag.view} label={drag.label(drag.view)} />}
          <WeekGrid
            posts={gridPosts}
            coverOf={(v, ep) => data.parts.some((x) => x.videoId === v) ? data.parts.find((x) => x.videoId === v && x.ep === ep)?.coverAt : null}
            start={week}
            wide={wide}
            drag={drag.view}
            dragLabel={drag.view ? drag.label(drag.view) : ''}
            source={drag.source}
            wasDrag={drag.wasDrag}
            selectedId={selected}
            placing={placing ? `${placing.title} · ${placing.partTitle}` : null}
            onWeek={(d) => setWeek(monday(d))}
            pending={pending}
            onPick={pick}
            onPlace={(day, band) => void place.run(day, band)}
          />
          <div class="sch-legend-row">
            <StateLegend posts={weekPosts} />
            <span class="hint mono">{zoneText()}</span>
          </div>
          <ErrorBox message={place.error || plan.error || drop.error || mark.error} />
          <div ref={editor}>{post && !wideSide && <PostEditor key={`${post.id}|${post.at}|${post.state}|${JSON.stringify(post.captions)}`} post={post} titles={data.titles[post.videoId] ?? null} accounts={s.accounts} durationSec={part?.durationSec ?? 0} wide={!!part?.wide} onClose={() => leave() && setSelected(null)} onDirty={(d) => (unsaved.current = d)} />}</div>
        </div>
      </div>
      {drag.view && (
        <div class="sch-ghost" aria-hidden="true" style={{ transform: `translate(${Math.min(drag.view.x + 10, window.innerWidth - 300)}px, ${drag.view.y - 24}px) rotate(-2deg)` }} /* kept inside the window near the right edge (unit 97f) */>
          <img src={api.thumbUrl(drag.view.item.kind === 'part' ? drag.view.item.part.videoId : drag.view.item.post.videoId)} alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
          <span>
            {drag.view.item.label}
            <em class="mono">{ghostWhen(drag.view)}{drag.label(drag.view)}</em>
            {drag.why(drag.view) && <small class="sch-ghost-why">{drag.why(drag.view)}</small>}
          </span>
        </div>
      )}
    </>
  );
}

function ghostWhen(v: DragView): string {
  const t = v.target;
  if (!t || t.kind === 'rail') return '';
  return `${DOW[new Date(`${t.day}T00:00`).getDay()]!.toUpperCase()} `;
}

function DragLine({ view, label }: { view: DragView; label: string }) {
  const t = view.target;
  const where = !t ? '' : t.kind === 'rail' ? ' → off the week' : ` → ${DOW[new Date(`${t.day}T00:00`).getDay()]!.toUpperCase()} ${new Date(`${t.day}T00:00`).getDate()} · ${label}`;
  const peak = t && t.kind !== 'rail' ? peakAt(t.min) : null;
  return (
    <p class="sch-dragline mono" role="status">
      Moving {view.item.label}{where}{peak ? ` · inside the ${peak.name.replace('Peak ', '')} peak` : ''} · Esc cancels{view.item.kind === 'post' ? ' · drop on the list to take it off' : ''}
    </p>
  );
}
