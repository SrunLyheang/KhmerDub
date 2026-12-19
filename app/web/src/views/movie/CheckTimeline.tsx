import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { panView, type View } from '../../logic/partEdit.js';
import { peakMax, peaksInView } from '../../logic/wavePeaks.js';
import type { Lane } from './useCheckSoundPreview.js';
import type { Track, Wave } from './useCheckWaves.js';

export interface CheckLine {
  i: number;
  start: number;
  end: number;
  km: string;
  tone: 'red' | 'amber' | null;
  voice: 'male' | 'female' | 'auto' | null;
}

const VOICE = { male: 'Man', female: 'Woman', auto: 'Auto' } as const;
// Above this many lines in view, a lane is drawn on one canvas instead of one element per line: a 2 h movie has
// 2000+.
const MAX_BLOCKS = 150;
const MIN_SILENCE = 1000;
const LABEL_SILENCE = 2000;

const tick = (ms: number) => {
  const t = Math.round(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

export function nearestLine(lines: readonly CheckLine[], t: number, tol: number): number {
  const k = lineAtTime(lines, t);
  if (k >= 0) return k;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.start < t) lo = mid + 1;
    else hi = mid;
  }
  const before = lo - 1;
  const gapB = before >= 0 ? t - lines[before]!.end : Infinity;
  const gapA = lo < lines.length ? lines[lo]!.start - t : Infinity;
  if (Math.min(gapA, gapB) > tol) return -1;
  return gapB <= gapA ? before : lo;
}

export function lineAtTime(lines: readonly CheckLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const l = lines[mid]!;
    if (t < l.start) hi = mid - 1;
    else if (t >= l.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export function CheckTimeline({ view, len, now, lines, sel, partName, sound, onView, onSeek, onSelect }: {
  view: View;
  len: number;
  now: number;
  lines: CheckLine[];
  sel: number;
  partName: string;
  sound: Sound;
  onView: (v: View) => void;
  onSeek: (ms: number) => void;
  onSelect: (i: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState({ x: 0, w: 1 });
  useEffect(() => {
    const ruler = root.current!.querySelector<HTMLElement>('.ce-ruler')!;
    const ro = new ResizeObserver(() => setGeo({ x: ruler.offsetLeft, w: ruler.clientWidth || 1 }));
    ro.observe(ruler);
    return () => ro.disconnect();
  }, []);
  const live = useRef({ view, len, onView });
  live.current = { view, len, onView };
  useEffect(() => {
    const el = root.current!;
    const wheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault();
      const { view: v, len: l, onView: set } = live.current;
      set(panView(v, ((Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) * (v.to - v.from)) / (el.clientWidth || 1), l));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const p = (now - view.from) / (view.to - view.from);
  return (
    <div class="ce-timeline ck-timeline" ref={root}>
      <Lanes view={view} len={len} lines={lines} sel={sel} partName={partName} sound={sound} onSeek={onSeek} onSelect={onSelect} />
      {p >= 0 && p <= 1 && <div class="ce-head ck-head" style={{ left: `${geo.x + p * geo.w}px` }} aria-hidden="true" />}
    </div>
  );
}

const Lanes = memo(function Lanes({ view, len, lines, sel, partName, sound, onSeek, onSelect }: {
  view: View;
  len: number;
  lines: CheckLine[];
  sel: number;
  partName: string;
  sound: Sound;
  onSeek: (ms: number) => void;
  onSelect: (i: number) => void;
}) {
  const span = view.to - view.from;
  const pct = (ms: number) => ((ms - view.from) / span) * 100;
  const timeAt = (ev: PointerEvent) => {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    return view.from + Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * span;
  };
  const scrub = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    onSeek(timeAt(ev));
    const move = (m: PointerEvent) => onSeek(timeAt(m));
    el.addEventListener('pointermove', move);
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeEventListener('lostpointercapture', end);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
  };
  const seekAt = (ev: PointerEvent) => ev.button === 0 && onSeek(timeAt(ev));
  const pickAt = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const t = timeAt(ev);
    const w = (ev.currentTarget as HTMLElement).clientWidth || 1;
    const k = nearestLine(lines, t, (4 * span) / w);
    if (k >= 0) onSelect(lines[k]!.i);
    else onSeek(t);
  };
  const hover = (ev: PointerEvent) => {
    if (!dense) return;
    const el = ev.currentTarget as HTMLElement;
    const k = nearestLine(lines, timeAt(ev), (4 * span) / (el.clientWidth || 1));
    const l = k >= 0 ? lines[k]! : null;
    el.title = l ? `Line ${l.i + 1}${l.tone === 'red' ? ' (red)' : l.tone === 'amber' ? ' (to look at)' : ''}: ${l.km || '(empty)'}` : '';
  };
  const step = [500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000].find((s) => span / s <= 10) ?? 1_200_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(view.from / step) * step; t <= view.to; t += step) ticks.push(t);
  const shown = lines.filter((l) => l.end > view.from && l.start < view.to);
  const dense = shown.length > MAX_BLOCKS;
  const place = (s: number, e: number) => ({ left: `calc(${pct(s)}% + 1px)`, width: `calc(${pct(e) - pct(s)}% - 2px)` });
  // The gaps are the film's silences; mark them so they do not read as missing lines.
  const gaps: { s: number; e: number }[] = [];
  if (!dense) {
    for (let k = 0; k <= lines.length; k++) {
      const s = k === 0 ? 0 : lines[k - 1]!.end;
      const e = k === lines.length ? len : lines[k]!.start;
      if (e - s >= MIN_SILENCE && e > view.from && s < view.to) gaps.push({ s, e });
    }
  }
  const hasVoice = lines.some((l) => l.voice && l.voice !== 'auto');

  return (
    <>
      <div class="ce-ruler-row">
        <span class="ce-tlabel" aria-hidden="true" />
        <div class="ce-ruler" onPointerDown={scrub} title="Drag to scrub">
          {ticks.map((t) => (
            <span key={t} class="ce-tick" style={{ left: `${pct(t)}%` }}>{tick(t)}</span>
          ))}
        </div>
      </div>
      <div class="ce-tracks">
        <span class="ce-tlabel">Video</span>
        <div class="ce-lane ck-lane is-video" onPointerDown={seekAt}>
          <div class="ck-clip" style={{ left: `${Math.max(0, pct(0))}%`, width: `${Math.min(100, pct(len)) - Math.max(0, pct(0))}%` }}>{partName}</div>
        </div>

        <span class="ce-tlabel">Khmer text</span>
        <div class="ce-lane ck-lane is-text" onPointerDown={pickAt} onPointerMove={hover}>
          {gaps.map((g) => (
            <div key={`g${g.s}`} class="ck-gap" style={place(g.s, g.e)}>{g.e - g.s >= LABEL_SILENCE && (g.e - g.s) / span > 0.035 && `silence ${Math.round((g.e - g.s) / 1000)} s`}</div>
          ))}
          {dense ? (
            <DenseLane view={view} lines={shown} sel={sel} kind="text" />
          ) : (
            shown.map((l) => (
              <div key={l.i} class={`ce-block ck-text${l.tone ? ` is-${l.tone}` : ''}${l.i === sel ? ' is-sel' : ''}${l.km.trim() ? '' : ' is-empty'}`} style={place(l.start, l.end)} title={`Line ${l.i + 1}: ${l.km || '(empty)'}`}>
                {(l.end - l.start) / span > 0.025 && <b class="ck-bn">{l.i + 1}</b>}
                <span class="ck-btext" lang="km">{l.km || 'empty'}</span>
              </div>
            ))
          )}
        </div>

        {hasVoice && <span class="ce-tlabel">Khmer voice</span>}
        {hasVoice && <div class="ce-lane ck-lane is-voice" onPointerDown={pickAt} onPointerMove={hover}>
          {dense ? (
            <DenseLane view={view} lines={shown} sel={sel} kind="voice" />
          ) : (
            shown.map((l) => (
              <div key={l.i} class={`ce-block ck-voice is-${l.voice ?? 'one'}${l.i === sel ? ' is-sel' : ''}`} style={place(l.start, l.end)} title={`Line ${l.i + 1}: ${l.voice ? `${VOICE[l.voice]} voice` : 'the voice'}, made after Approve`}>
                <span class="ce-blabel">{l.voice ? VOICE[l.voice] : 'Voice'}</span>
              </div>
            ))
          )}
        </div>}

        {TRACKS.every(({ track }) => noWave(sound, track)) ? (
          <>
            <span class="ce-tlabel">Background</span>
            <div class="ce-lane ck-lane ck-nosound">{sound.separated ? 'The separated sound was not kept for this part' : 'Background is not separated for this movie (Look & sound → Separate the voice)'}</div>
          </>
        ) : (
          TRACKS.map(({ track, label }) => !noWave(sound, track) && (
            <WaveRow key={track} track={track} label={label} wave={sound.waves[track]} muted={sound.muted[track]} view={view} onMute={() => sound.onMute(track)} onSeek={seekAt}
              level={track === 'bg' ? { text: `${sound.background.level.toFixed(1)}× · ${sound.background.mine ? 'this part' : 'movie setting'}`, frac: Math.min(1, sound.background.level / 2) } : undefined} />
          ))
        )}

        <span class="ce-tlabel ck-wlabel">
          Music
          {sound.music.kind !== 'none' && <button type="button" class="ck-mute" aria-pressed={sound.muted.mu} aria-label={`${sound.muted.mu ? 'Unmute' : 'Mute'} music`} title={sound.muted.mu ? 'Unmute' : 'Mute'} onClick={() => sound.onMute('mu')}>M</button>}
        </span>
        {sound.music.kind === 'none' ? (
          <div class="ce-lane ck-lane ck-nosound">No added music for this part</div>
        ) : (
          <div class={`ce-lane ck-lane is-wave is-music${sound.muted.mu ? ' is-muted' : ''}`} onPointerDown={seekAt}>
            {sound.music.kind === 'auto' ? (
              <div class="ck-mbar" style={place(0, len)}>AI music per scene, picked after Approve</div>
            ) : (() => {
              const m = sound.music;
              const end = m.marks.find((k) => k.kind === 'end')?.at ?? len;
              return <>
                <div class="ck-mbar" style={place(0, end)}>{m.name}</div>
                {m.marks.filter((k) => k.at > view.from && k.at < view.to).map((k) => (
                  <div key={k.at} class={`ck-loopmark is-${k.kind}`} style={{ left: `${pct(k.at)}%` }}><b>{k.kind === 'again' ? '↻ again' : 'music ends'}</b></div>
                ))}
              </>;
            })()}
            <div class="ck-level" style={{ bottom: `${Math.min(1, sound.music.level) * 100}%` }}><span>{`${Math.round(sound.music.level * 100)}% · ${sound.music.mine ? 'this part' : 'movie setting'}`}</span></div>
          </div>
        )}
      </div>
    </>
  );
});

export interface Sound {
  separated: boolean;
  waves: Record<Track, Wave>;
  muted: Record<Lane, boolean>;
  onMute: (lane: Lane) => void;
  background: { level: number; mine: boolean };
  music: { kind: 'none' } | { kind: 'auto'; level: number; mine: boolean } | { kind: 'file'; name: string; level: number; mine: boolean; marks: { at: number; kind: 'again' | 'end' }[] };
}

const TRACKS = [{ track: 'zh', label: 'Chinese voice' }, { track: 'bg', label: 'Background' }] as const;
const noWave = (s: Sound, t: Track) => s.waves[t] === null || (!s.separated && s.waves[t] === undefined);

function WaveRow({ track, label, wave, muted, view, level, onMute, onSeek }: { track: Track; label: string; wave: Wave; muted: boolean; view: View; level?: { text: string; frac: number }; onMute: () => void; onSeek: (ev: PointerEvent) => void }) {
  return (
    <>
      <span class="ce-tlabel ck-wlabel">
        {label}
        <button type="button" class="ck-mute" aria-pressed={muted} aria-label={`${muted ? 'Unmute' : 'Mute'} ${label.toLowerCase()}`} title={muted ? 'Unmute' : 'Mute'} onClick={onMute}>M</button>
      </span>
      <div class={`ce-lane ck-lane is-wave${muted ? ' is-muted' : ''}`} onPointerDown={onSeek}>
        {wave ? <WaveCanvas view={view} peaks={wave} kind={track} /> : <span class="ck-wload" role="status">Loading sound…</span>}
        {level && <div class="ck-level" style={{ bottom: `${level.frac * 100}%` }}><span>{level.text}</span></div>}
      </div>
    </>
  );
}

// The wave on one canvas: a bar every 2 px, mirrored round the middle, redrawn on zoom and pan, never one element a
// bar.
function WaveCanvas({ view, peaks, kind }: { view: View; peaks: Float32Array; kind: Track }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const top = useRef(1);
  top.current = peakMax(peaks);
  useEffect(() => {
    const el = canvas.current!.parentElement!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !w) return;
    const h = c.parentElement!.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(c).getPropertyValue(kind === 'bg' ? '--wave-bg' : '--wave-zh').trim();
    const bar = 2;
    const cols = peaksInView(peaks, view.from, view.to, Math.floor(w / bar));
    const mid = h / 2;
    for (let k = 0; k < cols.length; k++) {
      const half = Math.max(0.5, (cols[k]! / top.current) * (mid - 2));
      g.fillRect(k * bar, mid - half, bar - 0.5, half * 2);
    }
  }, [view, peaks, w, kind]);
  return <canvas ref={canvas} class="ck-dense" aria-hidden="true" />;
}

function DenseLane({ view, lines, sel, kind }: { view: View; lines: CheckLine[]; sel: number; kind: 'text' | 'voice' }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = canvas.current!.parentElement!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !w) return;
    const h = c.parentElement!.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(c);
    const col = (name: string) => css.getPropertyValue(name).trim();
    const span = view.to - view.from;
    const x = (ms: number) => ((ms - view.from) / span) * w;
    if (kind === 'voice') {
      const voice = { male: col('--accent'), female: col('--mv-ink'), auto: col('--line-strong'), one: col('--line-strong') };
      for (const l of lines) {
        g.fillStyle = voice[l.voice ?? 'one'];
        g.fillRect(x(l.start), 4, Math.max(1, x(l.end) - x(l.start)), h - 8);
      }
    } else {
      // Speech as a quiet band, then the problems on top: amber ticks in the upper half, red ticks full height and at
      // least 3 px wide, painted last so a red line can never be lost among 2000 others.
      g.fillStyle = col('--line-strong');
      for (const l of lines) g.fillRect(x(l.start), h * 0.55, Math.max(1, x(l.end) - x(l.start)), h * 0.3);
      g.fillStyle = col('--warning');
      for (const l of lines) if (l.tone === 'amber') g.fillRect(x(l.start), 6, Math.max(2, x(l.end) - x(l.start)), h * 0.42);
      g.fillStyle = col('--danger');
      for (const l of lines) {
        if (l.tone !== 'red') continue;
        const x0 = x(l.start);
        const ww = Math.max(3, x(l.end) - x0);
        g.fillRect(x0 - (ww === 3 ? 1 : 0), 2, ww, h - 4);
      }
    }
    const s = lines.find((l) => l.i === sel);
    if (s) {
      g.strokeStyle = col('--accent-edge');
      g.lineWidth = 2;
      g.strokeRect(x(s.start) - 2, 1, Math.max(4, x(s.end) - x(s.start) + 4), h - 2);
    }
  }, [view, lines, sel, w, kind]);
  return <canvas ref={canvas} class="ck-dense" aria-hidden="true" />;
}
