import { useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { uploadFile } from '../../api/upload.js';
import { loadSchedule } from '../../state/schedule.js';
import { toast } from '../../state/toast.js';
import type { PlanPart, Platform, PlannedPost } from '../../api/types.js';
import { clock } from '../../logic/format.js';
import { planKey } from '../../logic/posted.js';
import { partNumber, partPlatforms, PLATFORM_NAMES } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { FilterChips } from '../../ui/FilterChips.js';
import { Pill } from '../../ui/Pill.js';
import { Cover } from '../../ui/Cover.js';
import { Icon } from '../../ui/Icon.js';
import type { Dragged } from './useScheduleDrag.js';

const ON_WORD = { sent: 'posted', marked: 'marked posted', planned: 'planned' } as const;

const SHORT: Record<Platform, string> = { tiktok: 'TT', facebook: 'FB', youtube: 'YT' };

export function PartsRail({ parts, posted, fresh, posts, connected, marking, onMarking, placing, onPlan, onPlace, onMark, busyKey, source, dropping, moving }: { parts: PlanPart[]; posted: PlanPart[]; fresh: Set<string>; posts: PlannedPost[]; connected: Platform[]; marking: string | null; onMarking: (key: string | null) => void; placing: string | null; onPlan: (p: PlanPart) => void; onPlace: (p: PlanPart | null) => void; onMark: (p: PlanPart, platform: Platform, on: boolean) => void; busyKey: string | null; source: (item: Dragged) => (e: PointerEvent) => void; dropping: 'no' | 'can' | 'over'; moving?: string | null }) {
  const [watching, setWatching] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const pick = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState<number | null>(null);
  async function addOwn(file: File) {
    setAdding(0);
    try {
      const r = await uploadFile(file, 'ready', {} as never, {}, (l, t) => setAdding(l / t));
      await loadSchedule();
      toast(r.existing ? 'That video was already added.' : 'Added. It is in the list below.');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setAdding(null);
    }
  }
  const [show, setShow] = useState<'all' | 'new' | 'posted'>('all');
  const done = show === 'posted';
  const newCount = parts.filter((p) => fresh.has(p.videoId)).length;
  const needle = q.trim().toLowerCase();
  const shown = (done ? posted : parts).filter((p) => (show !== 'new' || fresh.has(p.videoId)) && (!needle || p.title.toLowerCase().includes(needle))).slice(0, 40);
  const groups: { videoId: string; title: string; list: PlanPart[] }[] = [];
  for (const p of shown) {
    const g = groups.find((x) => x.videoId === p.videoId);
    if (g) g.list.push(p);
    else groups.push({ videoId: p.videoId, title: p.title, list: [p] });
  }
  const solo = (g: { list: PlanPart[] }) => g.list.length === 1 && g.list[0]!.whole;
  return (
    <div data-drop-rail class={`sch-rail is-${dropping}`}>
    <Card id="parts-to-post" title={<>Parts to post <span class="mono sch-count">{parts.length}</span></>}>
      <input ref={pick} type="file" accept="video/*" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void addOwn(f); }} />
      <Button size="sm" kind="secondary" icon="plus" busy={adding !== null} busyLabel={`Adding… ${Math.round((adding ?? 0) * 100)}%`} onClick={() => pick.current?.click()}>Add my own video</Button>
      {parts.length + posted.length > 0 && <FilterChips label="Show" value={show} options={[{ value: 'all', label: 'All', count: parts.length }, { value: 'new', label: 'New', count: newCount }, { value: 'posted', label: 'Posted', count: posted.length }]} onChange={setShow} />}
      {parts.length + posted.length > 0 && (
        <div class="searchbox sch-find">
          <Icon name="search" size={16} />
          <input type="search" aria-label="Find a movie" placeholder="Find a movie" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        </div>
      )}
      {!done && parts.length > 0 && <p class="hint">Drag a part onto the week, or Plan it at the next good time.</p>}
      {shown.length === 0 ? (
        <EmptyState icon="check" text={done ? 'Nothing posted yet.' : 'Every part is planned or posted.'} />
      ) : (
        <ul class="sch-groups">
          {groups.map((g) => (
            <li key={g.videoId} class={`sch-group${solo(g) ? ' is-solo' : ''}`}>
              {!solo(g) && <div class="sch-group-head">
                <Cover videoId={g.videoId} ep="full" size={12} class="sch-group-cover" />
                <span class="sch-group-text">
                  <a class="sch-title-link" href={`#movie/${g.videoId}`}><strong class="clamp" title={`Open ${g.title} in the library`}>{g.title}</strong></a>
                  <span class="hint">{done ? `${g.list.length} posted` : g.list.length === 1 ? '1 part needs a time' : `${g.list.length} parts need a time`}</span>
                </span>
              </div>}
              <ul class="sch-parts">
                {g.list.map((p) => {
                  const key = planKey(p.videoId, p.ep);
                  const picked = placing === key;
                  const open = marking === key;
                  const on = partPlatforms(p, posts, connected);
                  const n = partNumber(p.ep);
                  const isMoving = moving === key;
                  return (
                    <li key={key} class={`sch-tile${picked ? ' is-placing' : ''}${!p.ready ? ' is-making' : ''}${isMoving ? ' is-moving' : ''}`} aria-current={picked ? 'true' : undefined} onPointerDown={p.ready && !done ? (source({ kind: 'part', part: p, label: `${p.title} · ${p.partTitle}` }) as never) : undefined}>
                      <span class="sch-grip" data-grip aria-hidden="true">{p.ready && !done && <Icon name="grip" size={14} />}</span>
                      <button type="button" class="sch-part-play" aria-label={`${watching === key ? 'Close' : 'Play'} ${p.title} · ${p.partTitle}`} aria-expanded={watching === key} onClick={() => setWatching(watching === key ? null : key)}>
                        <Cover videoId={p.videoId} ep={p.ep} coverAt={p.coverAt} size={14} class="sch-part-cover">
                          {n !== null && <span class="sch-badge mono">{n}</span>}
                          <span class="sch-part-play-icon" aria-hidden="true"><Icon name={watching === key ? 'x' : 'play'} size={14} /></span>
                        </Cover>
                      </button>
                      <div class="sch-part-text">
                        <span class="sch-part-line">
                          {solo(g) ? <a class="sch-title-link" href={`#movie/${p.videoId}`}><strong class="clamp" title={`Open ${p.title} in the library`}>{p.title}</strong></a> : <strong>{p.partTitle}</strong>}
                          <span class="mono hint">{clock(p.durationSec)}</span>
                        </span>
                        {isMoving ? (
                          <span class="hint">Moving…</span>
                        ) : !p.ready ? (
                          <span class="hint"><Pill>Still being made</Pill></span>
                        ) : (
                          on.length > 0 && (
                            <span class="sch-part-on">
                              {on.map((x) => (
                                <span key={x.platform} class={`sch-on is-${x.on ?? 'free'}`} title={`${PLATFORM_NAMES[x.platform]}: ${x.on ? ON_WORD[x.on] : 'not yet'}`}>
                                  {SHORT[x.platform]} {x.on === 'planned' ? 'planned' : x.on ? ON_WORD[x.on] : 'free'}
                                </span>
                              ))}
                            </span>
                          )
                        )}
                        {p.ready && (
                          <div class="sch-part-acts" onPointerDown={(e) => e.stopPropagation()}>
                            {!done && <Button size="sm" icon="calendar" busy={busyKey === key} busyLabel="Planning…" onClick={() => onPlan(p)} title="Plan at the next good time">Plan</Button>}
                            {!done && <Button size="sm" kind={picked ? 'secondary' : 'ghost'} icon={picked ? 'x' : undefined} ariaPressed={picked} onClick={() => onPlace(picked ? null : p)}>
                              {picked ? 'Cancel' : 'Pick a time'}
                            </Button>}
                            <Button size="sm" kind="ghost" icon="more" ariaLabel={`More for ${p.title} · ${p.partTitle}`} ariaExpanded={open} onClick={() => onMarking(open ? null : key)} />
                          </div>
                        )}
                      </div>
                      {watching === key && (
                        <video class="sch-part-video" controls autoPlay playsInline preload="none" src={p.ep === 'full' ? `/files/${encodeURIComponent(p.videoId)}/full.mp4` : api.fileUrl(p.videoId, p.ep, `${p.ep}.mp4`)} />
                      )}
                      {picked && (
                        <p class="sch-picked" role="status">
                          <Icon name="check" size={14} /> Picked. Now choose a free slot on the week.
                        </p>
                      )}
                      {open && (
                        <div class="sch-more-box" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') onMarking(null); }}>
                          <div class="btn-row">
                            <Button size="sm" kind="ghost" icon="play" onClick={() => setWatching(watching === key ? null : key)}>{watching === key ? 'Close' : 'Watch'}</Button>
                            {/* owner, 2026-10-27: post it now on the platforms still free; the full movie posts from its movie page */}
                            <Button size="sm" kind="ghost" icon="send" href={p.ep === 'full' ? `#movie/${p.videoId}` : `#movie/${p.videoId}/post/${p.ep}`}>Post now…</Button>
                          </div>
                          {on.length > 0 && (
                            <fieldset class="sch-mark">
                              <legend>Posted outside the app on</legend>
                              {on.map((x) => (
                                <label key={x.platform} class="sch-check">
                                  <input type="checkbox" checked={x.on === 'sent' || x.on === 'marked'} disabled={x.on === 'sent' || x.on === 'planned'} onChange={(e) => onMark(p, x.platform, e.currentTarget.checked)} />
                                  {PLATFORM_NAMES[x.platform]}
                                  {(x.on === 'sent' || x.on === 'planned') && <span class="hint">{ON_WORD[x.on]} by the app</span>}
                                </label>
                              ))}
                            </fieldset>
                          )}
                          <Button size="sm" kind="ghost" icon="x" onClick={() => onMarking(null)}>Done</Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {dropping !== 'no' && <p class="sch-rail-drop">Drop here to take it off the week</p>}
    </Card>
    </div>
  );
}
