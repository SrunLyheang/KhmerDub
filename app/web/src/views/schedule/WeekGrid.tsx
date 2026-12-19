import { useEffect, useState } from 'preact/hooks';
import type { PlannedPost, PostState } from '../../api/types.js';
import { addDays, bandOf, BANDS, cellOpen, DOW, timeOfDay, dayName, isoDay, minutesOf, MOVABLE, partNumber, PEAKS, PLATFORM_NAMES, slotFrac, slotRange, STATE_WORD, tiktokWay, tintOf, weekCells, type Band } from '../../logic/schedule.js';
import type { IconName } from '../../ui/Icon.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';
import { Cover } from '../../ui/Cover.js';
import { PostStatePill } from '../../ui/PostStatePill.js';
import type { Dragged, DragView } from './useScheduleDrag.js';

const TILES_MAX = 3;
const TILES_SHOWN = 3;
const STATE_ICON: Record<PostState, IconName> = { draft: 'calendar', hold: 'clock', sending: 'send', scheduled: 'clock', posted: 'check', failed: 'alert' };
const shortTime = (min: number) => timeOfDay(min).replace(':00', '').replace(' AM', 'a').replace(' PM', 'p');
const PLATFORM_SHORT: Record<string, string> = { tiktok: 'TT', facebook: 'FB', youtube: 'YT' };

export function WeekGrid(p: {
  posts: PlannedPost[];
  start: Date;
  wide: boolean;
  selectedId: string | null;
  placing: string | null;
  drag: DragView | null;
  dragLabel: string;
  source: (item: Dragged) => (e: PointerEvent) => void;
  wasDrag: () => boolean;
  onWeek: (d: Date) => void;
  onPick: (id: string) => void;
  onPlace: (day: string, band: Band) => void;
  pending: { day: string; min: number; label: string } | null;
  coverOf: (videoId: string, ep: string) => string | null | undefined;
}) {
  const now = new Date();
  const [more, setMore] = useState<string | null>(null);
  useEffect(() => {
    if (!more) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || p.drag) return;
      const [day, band] = more.split('|');
      setMore(null);
      document.getElementById(`more-${day}-${band}`)?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [more, !!p.drag]);
  useEffect(() => void (p.drag && setMore(null)), [!!p.drag]); // A row dragged out of the pop-up: it closes, so it never covers a slot
  const cells = weekCells(p.posts, p.start);
  const days = [...cells.keys()];
  const today = isoDay(now);
  const thisWeek = days.includes(today);
  const end = addDays(p.start, 6);
  const dragging = !!p.drag;
  const t = p.drag?.target;

  const tiktokMark = (post: PlannedPost, short = false) => {
    const way = tiktokWay(post);
    return way && (
      <span class={`sch-tt is-${way}`} title={way === 'public' ? 'TikTok: public' : 'TikTok: draft in the TikTok app'}>
        <Icon name={way === 'public' ? 'globe' : 'inbox'} size={12} /> {short ? (way === 'public' ? 'Public' : 'Draft') : `TikTok ${way}`}
      </span>
    );
  };

  const item = (post: PlannedPost, kind: 'card' | 'tile' | 'pop') => {
    const movable = MOVABLE.has(post.state);
    const at = new Date(post.at);
    const way = tiktokWay(post);
    const n = partNumber(post.ep);
    const said = `${post.title} · ${post.partTitle}, ${dayName(at)} ${timeOfDay(minutesOf(at))}, ${STATE_WORD[post.state]}${way ? `, TikTok ${way}` : ''}`;
    const platforms = post.platforms.length ? (
      <span class="sch-plats">{post.platforms.map((x) => <span key={x} class="sch-plat" title={PLATFORM_NAMES[x]}>{PLATFORM_SHORT[x]}</span>)}{tiktokMark(post, true)}</span>
    ) : <span class="sch-plat is-none">No platform</span>;
    return (
      <article
        key={post.id}
        class={`sch-item is-${kind} state-${post.state} ${post.id === p.selectedId ? 'is-selected' : ''} ${p.drag?.item.kind === 'post' && p.drag.item.post.id === post.id ? 'is-dragged' : ''}`}
        tabIndex={0}
        role="button"
        aria-label={said}
        onPointerDown={movable ? (p.source({ kind: 'post', post, label: `${post.title} · ${post.partTitle}` }) as never) : undefined}
        onClick={() => !p.wasDrag() && p.onPick(post.id)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          p.onPick(post.id);
        }}
      >
        {kind === 'card' ? (
          <>
            <span class="sch-item-top">
              <span class="mono sch-item-time">{timeOfDay(minutesOf(at))}</span>
              <PostStatePill state={post.state} />
            </span>
            {/* the title on its own full-width line: beside the cover a day column left it ~50 px ("#tikt oks...") */}
            <span class="sch-item-title clamp" title={post.title}>{post.title}</span>
            <span class="sch-item-mid">
              <Cover videoId={post.videoId} ep={post.ep} coverAt={p.coverOf(post.videoId, post.ep)} size={14} class="sch-item-cover">
                {n !== null && <span class="sch-badge mono">{n}</span>}
              </Cover>
              <span class="sch-item-text">
                <span class="hint">{post.partTitle}</span>
              </span>
            </span>
            {platforms}
          </>
        ) : kind === 'tile' ? (
          <>
            <Cover videoId={post.videoId} ep={post.ep} coverAt={p.coverOf(post.videoId, post.ep)} size={14} class="sch-tile-cover">
              {n !== null && <span class="sch-badge mono">{n}</span>}
            </Cover>
            <span class="sch-tile-text">
              <span class="sch-tile-top">
                <span class="mono">{timeOfDay(minutesOf(at))}</span>
                <span class={`sch-state-ico is-${post.state}`} title={STATE_WORD[post.state]}><Icon name={STATE_ICON[post.state]} size={12} /><span class="sr">{STATE_WORD[post.state]}</span></span>
              </span>
            </span>
            <span class="sch-tile-title clamp" title={post.title}>{post.title}</span>
          </>
        ) : (
          <>
            {/* every pop row has the grip cell (the row is six columns); only a movable one shows and acts as a grip */}
            {kind === 'pop' && <span class="sch-grip-in" data-grip={movable ? '' : undefined} aria-hidden="true">{movable && <Icon name="grip" size={14} />}</span>}
            <span class="mono sch-item-time">{timeOfDay(minutesOf(at))}</span>
            {kind === 'pop' ? (
              <Cover videoId={post.videoId} ep={post.ep} coverAt={p.coverOf(post.videoId, post.ep)} size={12} class="sch-item-cover is-small">{n !== null && <span class="sch-badge mono">{n}</span>}</Cover>
            ) : (
              <span class={`sch-chip-n mono mv${tintOf(post.videoId)}`}>{n ?? 'F'}</span>
            )}
            <span class="sch-item-title">{post.title}{kind === 'pop' && <span class="hint"> · {post.partTitle}</span>}</span>
            {kind === 'pop' ? <>{platforms}<PostStatePill state={post.state} /></> : <span class={`sch-state-ico is-${post.state}`} title={STATE_WORD[post.state]}><Icon name={STATE_ICON[post.state]} size={12} /><span class="sr">{STATE_WORD[post.state]}</span></span>}
          </>
        )}
        {movable && kind !== 'pop' && (
          <span class="sch-grip" data-grip aria-hidden="true">
            <Icon name="grip" size={14} />
          </span>
        )}
      </article>
    );
  };

  const slot = (day: string, band: Band, list: PlannedPost[]) => {
    if (list.length === 0) return null;
    if (list.length === 1) return item(list[0]!, 'card');
    const id = `${day}|${band.id}`;
    const first = minutesOf(new Date(list[0]!.at));
    const last = minutesOf(new Date(list[list.length - 1]!.at));
    const shown = list.length > TILES_MAX ? list.slice(0, TILES_SHOWN) : list;
    return (
      <>
        <span class="sch-slot-head mono">{list.length} posts · {shortTime(first)}–{shortTime(last)}</span>
        <div class="sch-tiles">{shown.map((post) => item(post, 'tile'))}</div>
        {list.length > TILES_MAX && (
          <button type="button" id={`more-${day}-${band.id}`} class="sch-more" aria-expanded={more === id} onClick={() => setMore(more === id ? null : id)}>
            + {list.length - TILES_SHOWN} more
          </button>
        )}
        {more === id && (
          <div class="sch-pop" role="dialog" aria-label={`${dayName(new Date(`${day}T00:00`))} · ${band.name} · ${list.length} posts`}>
            <header class="sch-pop-head">
              <strong>{DOW[new Date(`${day}T00:00`).getDay()]} {new Date(`${day}T00:00`).getDate()} · {band.name} · {list.length} posts</strong>
              <Button kind="ghost" size="sm" icon="x" ariaLabel="Close" onClick={() => { setMore(null); document.getElementById(`more-${day}-${band.id}`)?.focus(); }} />
            </header>
            {list.map((post) => item(post, 'pop'))}
          </div>
        )}
      </>
    );
  };

  const card = (post: PlannedPost, compact: boolean) => {
    const movable = MOVABLE.has(post.state);
    const at = new Date(post.at);
    const way = tiktokWay(post);
    return (
      <article
        key={post.id}
        class={`sch-card state-${post.state} ${compact ? 'is-compact' : ''} ${post.id === p.selectedId ? 'is-selected' : ''} ${p.drag?.item.kind === 'post' && p.drag.item.post.id === post.id ? 'is-dragged' : ''}`}
        tabIndex={0}
        role="button"
        aria-label={`${post.title} · ${post.partTitle}, ${dayName(at)} ${timeOfDay(minutesOf(at))}, ${STATE_WORD[post.state]}${way ? `, TikTok ${way}` : ''}`}
        onPointerDown={movable ? (p.source({ kind: 'post', post, label: `${post.title} · ${post.partTitle}` }) as never) : undefined}
        onClick={() => !p.wasDrag() && p.onPick(post.id)}
        onKeyDown={(e) => {
          // A button opens on Enter and Space; Space must not scroll the page.
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          p.onPick(post.id);
        }}
      >
        {compact ? (
          <span class="sch-compact">
            <Cover videoId={post.videoId} ep={post.ep} coverAt={p.coverOf(post.videoId, post.ep)} size={14} class="sch-compact-cover" />
            <span class="sch-card-body">
              <span class="num sch-compact-time" title={STATE_WORD[post.state]}>{timeOfDay(minutesOf(at))}</span>
              <span class="sch-topic">{post.partTitle}</span>
              {tiktokMark(post, true)}
            </span>
          </span>
        ) : (
          <>
            <Cover videoId={post.videoId} ep={post.ep} coverAt={p.coverOf(post.videoId, post.ep)}>
              <span class="ov ov-bl num">{timeOfDay(minutesOf(at))}</span>
              <span class="ov ov-tr"><PostStatePill state={post.state} /></span>
            </Cover>
            <span class="sch-card-body">
              <span class="sch-topic"><strong>{post.partTitle}</strong> <span class="sch-movie">{post.title}</span></span>
              <span class="hint">{post.platforms.map((x) => PLATFORM_NAMES[x]).join(' + ') || 'No platform yet'}</span>
              {tiktokMark(post)}
            </span>
          </>
        )}
        {movable && (
          <span class="sch-grip" data-grip aria-hidden="true">
            <Icon name="grip" size={14} />
          </span>
        )}
      </article>
    );
  };

  // A dropped part while the server writes its caption: a card in its slot at once, so the drop never looks lost.
  const pendingCard = (day: string, band: Band | null) =>
    p.pending && p.pending.day === day && (!band || bandOf(p.pending.min).id === band.id) ? (
      <div class="sch-card is-pending" role="status">
        <span class="sch-card-body">
          <span class="sch-pending-line">
            <span class="spin" aria-hidden="true" />
            <span class="num">{timeOfDay(p.pending.min)}</span>
          </span>
          <span class="sch-topic">{p.pending.label}</span>
          <span class="hint">Writing caption…</span>
        </span>
      </div>
    ) : null;

  const marker = (day: string, band: Band) => {
    if (!t || t.kind !== 'slot' || t.day !== day || t.band.id !== band.id) return null;
    const r = slotRange(day, band, now);
    const at = slotFrac(r, t.min);
    const ticks: number[] = [];
    for (let m = r.lo; m <= r.hi; m += 30) ticks.push(m);
    const except = p.drag?.item.kind === 'post' ? p.drag.item.post.id : null;
    const taken = p.posts.filter((x) => x.id !== except && isoDay(new Date(x.at)) === day).map((x) => minutesOf(new Date(x.at))).filter((m) => m >= r.lo && m <= r.hi);
    const pct = (m: number) => `${slotFrac(r, m) * 100}%`;
    return (
      <div class="sch-slot" aria-hidden="true">
        <div class="sch-ruler">
          {PEAKS.filter((k) => k.to > r.lo && k.from < r.hi).map((k) => (
            <span key={k.name} class="sch-peak" style={{ top: pct(Math.max(k.from, r.lo)), height: `${(slotFrac(r, Math.min(k.to, r.hi)) - slotFrac(r, Math.max(k.from, r.lo))) * 100}%` }}><span class="mono">{k.name}</span></span>
          ))}
          {ticks.map((m) => <span key={m} class={`sch-tick${m % 60 === 0 ? ' is-hour' : ''}`} style={{ top: pct(m) }}>{m % 60 === 0 && <span class="mono">{timeOfDay(m).replace(':00', '')}</span>}</span>)}
          {taken.map((m) => <span key={`t${m}`} class="sch-taken" style={{ top: pct(m) }} />)}
        </div>
        <div class="sch-slot-mark" style={{ top: `${at * 100}%` }}>
          <span class="mono">{p.dragLabel}</span>
        </div>
      </div>
    );
  };

  const nowLine = (day: string, band: Band) => {
    const m = minutesOf(now);
    if (day !== today || m < band.from || m >= band.to) return null;
    return (
      <div class="sch-now" style={{ top: `${((m - band.from) / (band.to - band.from)) * 100}%` }}>
        <span class="num">Now {timeOfDay(m)}</span>
      </div>
    );
  };

  const place = (day: string, band: Band, open: boolean) =>
    p.placing && open ? (
      <Button kind="ghost" icon="plus" class="sch-place" ariaLabel={`Place ${p.placing} on ${dayName(new Date(`${day}T00:00`))}, ${band.name}`} onClick={() => p.onPlace(day, band)}>
        Place here
      </Button>
    ) : null;

  return (
    <section class={`card sch-week ${dragging ? 'is-dragging' : ''}`} aria-label="Week">
      <header class="card-head">
        <h2>
          <Icon name="calendar" /> {dayName(p.start).split(', ')[1]} – {dayName(end).split(', ')[1]}
          {thisWeek && <span class="hint"> · this week</span>}
        </h2>
        <div class="card-actions">
          <Button icon="left" ariaLabel="Previous week" onClick={() => p.onWeek(addDays(p.start, -7))} />
          {!thisWeek && <Button kind="link" onClick={() => p.onWeek(now)}>This week</Button>}
          <Button icon="right" ariaLabel="Next week" onClick={() => p.onWeek(addDays(p.start, 7))} />
        </div>
      </header>
      <p class="hint" title="YouTube takes a one-part movie (the full video or a 3-minute Short) and the full video of a longer movie; a part of a longer movie goes as a Short.">
        {p.placing ? <>Pick a free slot for <strong>{p.placing}</strong>.</> : 'Drag a part onto a day; its height in the slot sets the time. Drag a card back to the list to take it off.'}
      </p>
      {p.wide ? (
        <div class="sch-cal" role="grid" aria-label="Posts this week">
          <div role="row" class="sch-cal-row">
            <span role="columnheader" class="sch-corner"><span class="sr">Time of day</span></span>
            {days.map((day) => {
              const d = new Date(`${day}T00:00`);
              return (
                <span key={day} role="columnheader" class={`sch-day-head ${day === today ? 'is-today' : ''} ${day < today ? 'is-past' : ''} ${t && t.kind === 'slot' && t.day === day ? 'is-hover' : ''}`}>
                  <span class="hint">{DOW[d.getDay()]}{day === today ? ' · Today' : ''}</span>
                  <span class="sch-num num">{d.getDate()}</span>
                  <span class="mono sch-day-count">{(() => { const n = [...(cells.get(day)?.values() ?? [])].flat().length; return n ? `${n} post${n === 1 ? '' : 's'}` : 'free'; })()}</span>
                </span>
              );
            })}
          </div>
          {BANDS.map((band) => (
            <div role="row" class="sch-cal-row" key={band.id}>
              <span role="rowheader" class="sch-band">
                <span>{band.name}</span>
                <span class="hint num">from {timeOfDay(band.lo).replace(':00', '')}</span>
              </span>
              {days.map((day) => {
                const list = cells.get(day)?.get(band.id) ?? [];
                const open = cellOpen(day, band, now);
                const target = t?.kind === 'slot' && t.day === day && t.band.id === band.id;
                return (
                  <div key={day} role="gridcell" data-drop-day={day} data-drop-band={band.id} class={`sch-cal-cell ${day === today ? 'is-today' : ''} ${open ? (dragging ? 'is-ok' : '') : 'is-past'} ${target ? 'is-target' : ''}`}>
                    {nowLine(day, band)}
                    {slot(day, band, list)}
                    {list.length === 0 && open && !dragging && !p.placing && <span class="sch-drop-hint hint">Drop a part here</span>}
                    {pendingCard(day, band)}
                    {place(day, band, open)}
                    {marker(day, band)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <div class="sch-stack">
          {days
            .filter((day) => day >= today || (cells.get(day) && [...cells.get(day)!.values()].some((l) => l.length)))
            .map((day) => {
              const d = new Date(`${day}T00:00`);
              const list = [...(cells.get(day)?.values() ?? [])].flat();
              const target = t?.kind === 'day' && t.day === day;
              return (
                <div key={day} data-drop-day={day} class={`sch-stack-day ${day === today ? 'is-today' : ''} ${target ? 'is-target' : ''}`}>
                  <span class="sch-day-head">
                    <span class="hint">{DOW[d.getDay()]}{day === today ? ' · Today' : ''}</span>
                    <span class="sch-num num">{d.getDate()}</span>
                  </span>
                  <div class="sch-stack-list">
                    {pendingCard(day, null)}
                    {list.length ? list.map((post) => card(post, false)) : p.pending?.day === day ? null : <span class="hint sch-empty">{day < today ? 'Nothing posted' : dragging ? 'Drop here' : 'Drop a part here'}</span>}
                    {target && <span class="sch-drop-time num">{p.dragLabel}</span>}
                    {p.placing && day >= today && BANDS.map((b) => place(day, b, cellOpen(day, b, now)))}
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}
