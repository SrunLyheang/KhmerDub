import { useEffect, useRef, useState } from 'preact/hooks';
import type { Cue, TextOverlay } from '../../api/types.js';
import { filmTiles, fmtMs, isEdited, panView, pieceLength, zoomView, type EditLine, type Grip, type Piece, type View } from '../../logic/partEdit.js';
import { Icon } from '../../ui/Icon.js';
import { TrackBlock } from './TrackBlock.js';
import { trackDrag } from '../../logic/trackDrag.js';

// The height of a filmstrip tile in px; keep in step with --ce-tile-h in movie.css.
const TILE_H = 48;

export type Selection = { kind: 'line'; i: number } | { kind: 'piece'; start: number } | { kind: 'text'; id: number } | { kind: 'music' } | null;

export function EditorTimeline({ view, len, now, pieces, clipName, lines, orig, texts, sel, captions, onCaptions, music, frames, wave, onView, onSeek, onSelect, onOpen, onMoveLine, onMoveText, onTrim }: {
  view: View;
  len: number;
  now: number;
  pieces: Piece[];
  clipName: string;
  lines: EditLine[];
  orig: Cue[];
  texts: TextOverlay[];
  sel: Selection;
  captions: boolean;
  onCaptions: (on: boolean) => void;
  music: { label: string; off: boolean };
  frames: { url: string; count: number; stepMs: number } | null;
  wave: string | null;
  onView: (v: View) => void;
  onSeek: (ms: number) => void;
  onSelect: (s: Selection) => void;
  onOpen: (s: Selection) => void;
  onMoveLine: (i: number, grip: Grip, to: number, first: boolean, snap: number) => void;
  onMoveText: (id: number, grip: Grip, to: number, first: boolean, snap: number) => void;
  onTrim: (p: Piece, edge: 'start' | 'end', to: number, first: boolean, snap: number) => void;
}) {
  const lane = useRef<HTMLDivElement>(null);
  const [laneW, setLaneW] = useState(0);
  const [frameRatio, setFrameRatio] = useState(0);
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLaneW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!frames) return;
    const img = new Image();
    img.onload = () => setFrameRatio(img.naturalWidth / frames.count / img.naturalHeight);
    img.src = frames.url;
  }, [frames?.url, frames?.count]);
  const tileW = TILE_H * frameRatio;
  const span = view.to - view.from;
  const pct = (ms: number) => ((ms - view.from) / span) * 100;
  const timeAt = (clientX: number) => {
    const r = lane.current!.getBoundingClientRect();
    return view.from + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * span;
  };
  const seekAt = (ev: PointerEvent) => onSeek(timeAt(ev.clientX));
  const scrub = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    onSeek(timeAt(ev.clientX));
    const move = (m: PointerEvent) => onSeek(timeAt(m.clientX));
    trackDrag(el, move);
  };
  const wheel = (ev: WheelEvent) => {
    ev.preventDefault();
    const width = lane.current!.getBoundingClientRect().width;
    if (ev.ctrlKey || ev.metaKey) onView(zoomView(view, Math.exp(ev.deltaY * 0.002), timeAt(ev.clientX), len));
    else onView(panView(view, ((Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) * span) / width, len));
  };
  const trimDrag = (p: Piece, edge: 'start' | 'end') => (ev: PointerEvent) => {
    ev.stopPropagation();
    if (ev.button !== 0) return;
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const x0 = ev.clientX;
    const perPx = span / lane.current!.getBoundingClientRect().width;
    const base = edge === 'end' ? p.end : p.start;
    let first = true;
    const move = (m: PointerEvent) => {
      if (first && Math.abs(m.clientX - x0) < 3) return;
      onTrim(p, edge, base + (m.clientX - x0) * perPx, first, m.altKey ? 0 : 8 * perPx);
      first = false;
    };
    trackDrag(el, move);
  };
  const step = [500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000].find((s) => span / s <= 10) ?? 600_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(view.from / step) * step; t <= view.to; t += step) ticks.push(t);
  const inView = (s: number, e: number) => e > view.from && s < view.to;
  const slice = (url: string, covers: number, p: Piece) => {
    const dur = p.end - p.start;
    return { left: `${(-p.start / dur) * 100}%`, width: `${(covers / dur) * 100}%`, backgroundImage: `url("${url}")` };
  };

  return (
    <div class="ce-timeline" onWheel={wheel}>
      <div class="ce-ruler-row">
        <span class="ce-tlabel" aria-hidden="true" />
        <div class="ce-ruler" onPointerDown={scrub} title="Drag to scrub">
          {ticks.map((t) => (
            <span key={t} class="ce-tick" style={{ left: `${pct(t)}%` }}>{fmtMs(t).replace(/\.\d+$/, '')}</span>
          ))}
        </div>
      </div>
      <div class="ce-tracks">
        <span class="ce-tlabel">Video</span>
        <div class="ce-lane is-video" ref={lane} onPointerDown={seekAt}>
          {pieces.map((p, k) => {
            if (!inView(p.start, p.end)) return null;
            const selected = sel?.kind === 'piece' && sel.start === p.start;
            return (
              <button
                key={`${p.start}-${k}`}
                type="button"
                class={`ce-piece${p.deleted ? ' is-deleted' : ''}${selected ? ' is-sel' : ''}`}
                style={{ left: `calc(${pct(p.start)}% + 1px)`, width: `calc(${pct(p.end) - pct(p.start)}% - 2px)` }}
                aria-label={`${p.deleted ? 'Deleted piece' : 'Piece'} ${fmtMs(p.start)} to ${fmtMs(p.end)}${p.speed !== 1 && !p.deleted ? `, ${p.speed}×` : ''}`}
                aria-pressed={selected}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onSelect({ kind: 'piece', start: p.start })}
              >
                <span class="ce-clipbar">
                  <span class="ce-clipname">{p.deleted ? 'Deleted' : clipName}</span>
                  {p.speed !== 1 && !p.deleted && <span class="ce-clipspeed" title={`Plays at ${p.speed}×`}>{p.speed}×</span>}
                  <span class="ce-cliplen">{fmtMs(p.deleted ? p.end - p.start : pieceLength(p))}</span>
                </span>
                <span class="ce-clipframes" aria-hidden="true">
                  {frames &&
                    filmTiles(p, view, laneW, tileW, frames.stepMs, frames.count).map((t) => (
                      <span key={t.left} class="ce-tile" style={{ left: `${t.left}px`, width: `${tileW}px`, backgroundImage: `url("${frames.url}")`, backgroundSize: `${frames.count * 100}% 100%`, backgroundPositionX: `${frames.count > 1 ? (t.frame / (frames.count - 1)) * 100 : 0}%` }} />
                    ))}
                </span>
                <span class="ce-clipwave">{wave && <span class="ce-strip is-wave" style={slice(wave, len, p)} aria-hidden="true" />}</span>
                {selected && !p.deleted &&
                  (['start', 'end'] as const).map((edge) => (
                    <span key={edge} class={`ce-trim ${edge}`} title={`Drag to trim the ${edge === 'start' ? 'start' : 'end'} of this clip`} aria-hidden="true" onPointerDown={trimDrag(p, edge)} onClick={(e) => e.stopPropagation()} />
                  ))}
              </button>
            );
          })}
        </div>

        <span class="ce-tlabel">Text</span>
        <div class="ce-lane is-text" onPointerDown={seekAt}>
          {texts.map((x) =>
            inView(x.start, x.end) ? (
              <TrackBlock
                key={x.id}
                start={x.start}
                end={x.end}
                from={view.from}
                to={view.to}
                lane={lane}
                selected={sel?.kind === 'text' && sel.id === x.id}
                label={x.text.split('\n')[0] ?? ''}
                ariaLabel={`Text ${x.text}`}
                onSelect={() => onSelect({ kind: 'text', id: x.id })}
                onOpen={() => onOpen({ kind: 'text', id: x.id })}
                onMove={(g, t, first, snap) => onMoveText(x.id, g, t, first, snap)}
              />
            ) : null,
          )}
        </div>

        {/* Unit 93: CapCut's eye on the track: off burns no caption. */}
        <button type="button" class={`ce-tlabel ce-ttoggle${captions ? '' : ' is-off'}`} aria-pressed={captions} title={captions ? 'Captions are burned: click to turn them off' : 'Captions are off: click to burn them again'} onClick={() => onCaptions(!captions)}>
          <Icon name={captions ? 'eye' : 'ban'} /> Captions
        </button>
        <div class={`ce-lane is-captions${captions ? '' : ' is-off'}`} onPointerDown={seekAt}>
          {lines.map((l, i) =>
            inView(l.start, l.end) ? (
              <TrackBlock
                key={l.n}
                start={l.start}
                end={l.end}
                from={view.from}
                to={view.to}
                lane={lane}
                selected={sel?.kind === 'line' && sel.i === i}
                edited={isEdited(l, orig[i]!)}
                empty={!l.km.trim() || !!l.hidden}
                label={span <= 60_000 && l.km.trim() ? `${l.n} ${l.km}` : String(l.n)}
                ariaLabel={`Line ${l.n}${l.hidden ? ', hidden' : ''}`}
                onSelect={() => onSelect({ kind: 'line', i })}
                onOpen={() => onOpen({ kind: 'line', i })}
                onMove={(g, t, first, snap) => onMoveLine(i, g, t, first, snap)}
              />
            ) : null,
          )}
        </div>
        {/* Unit 94: one bar across the part; click it for the music settings. */}
        <span class="ce-tlabel">Music</span>
        <div class="ce-lane is-music" onPointerDown={seekAt}>
          <button
            type="button"
            class={`ce-musicbar${music.off ? ' is-off' : ''}${sel?.kind === 'music' ? ' is-sel' : ''}`}
            style={{ left: `${Math.max(0, pct(0))}%`, width: `${Math.min(100, pct(len)) - Math.max(0, pct(0))}%` }}
            aria-pressed={sel?.kind === 'music'}
            aria-label={`Music: ${music.label}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onSelect({ kind: 'music' })}
          >
            <Icon name={music.off ? 'ban' : 'sparkles'} /> {music.label}
          </button>
        </div>
        {now >= view.from && now <= view.to && <div class="ce-head" style={{ left: `calc(var(--ce-label) + (100% - var(--ce-label)) * ${pct(now) / 100})` }} aria-hidden="true" />}
      </div>
    </div>
  );
}
