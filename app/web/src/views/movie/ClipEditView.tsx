import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { ClipEditData } from '../../api/types.js';
import { clampEnd, clampStart, edges, fmt, nearest, SHORT_MAX_SEC, slide, step } from '../../logic/clipEdit.js';
import { useMovieProgress } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { trackDrag } from '../../logic/trackDrag.js';

export function ClipEditView({ id, n }: { id: string; n: number }) {
  const { progress } = useMovieProgress(id);
  const [data, setData] = useState<ClipEditData | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getClip(id, n).then(setData, (e: Error) => {
      setData(null);
      setError(e.message);
    });
  }, [id, n]);
  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (data === undefined) return <>{back}<h1 data-heading tabIndex={-1}>Edit clip {n}</h1><p class="muted" role="status">Loading…</p></>;
  if (data === null) {
    return <>{back}<h1 data-heading tabIndex={-1}>Clip not found</h1><EmptyState text={!error || error === 'no such teaser' ? 'This clip is not there any more. Make the clips again on the movie page.' : error} action={<Button kind="primary" icon="left" href={`#movie/${id}`}>Back to the movie</Button>} /></>;
  }
  const part = progress?.episodes.find((e) => e.id === data.clip.ep)?.title ?? data.clip.ep;
  return (
    <>
      {back}
      <h1 data-heading tabIndex={-1}>Edit clip {n}</h1>
      <Editor id={id} n={n} data={data} part={part} />
    </>
  );
}

function Editor({ id, n, data, part }: { id: string; n: number; data: ClipEditData; part: string }) {
  const { clip, video, durationSec: dur, lines, cta, hand } = data;
  const fixed = clip.end - clip.start;
  const { starts, ends } = useMemo(() => edges(lines, dur), [lines, dur]);
  const vid = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const stopAt = useRef<number | null>(null);
  const [start, setStart] = useState(clip.start);
  const [end, setEnd] = useState(clip.end);
  const [saved, setSaved] = useState({ start: clip.start, end: clip.end, stamp: clip.edited ?? '' });
  const [now, setNow] = useState(clip.start);
  const [active, setActive] = useState<'start' | 'end'>('start');

  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    const tick = () => {
      setNow(v.currentTime);
      if (stopAt.current !== null && v.currentTime >= stopAt.current) {
        v.pause();
        stopAt.current = null;
      }
    };
    const meta = () => (v.currentTime = clip.start);
    v.addEventListener('timeupdate', tick);
    v.addEventListener('loadedmetadata', meta);
    return () => {
      v.removeEventListener('timeupdate', tick);
      v.removeEventListener('loadedmetadata', meta);
    };
  }, [clip.start]);

  const seek = (t: number) => {
    if (vid.current) vid.current.currentTime = t;
    setNow(t);
  };
  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, ((clientX - r.left) / r.width) * dur));
  };
  const setHandle = (which: 'start' | 'end', t: number, free = false) => {
    setActive(which);
    if (hand) {
      const s = slide(which === 'start' ? t : t - fixed, fixed, starts, dur, free);
      setStart(s);
      setEnd(s + fixed);
      seek(which === 'start' ? s : s + fixed);
    } else if (which === 'start') {
      const s = clampStart(free ? t : nearest(t, starts), end);
      setStart(s);
      seek(s);
    } else {
      const e = clampEnd(free ? t : nearest(t, ends), start, dur);
      setEnd(e);
      seek(e);
    }
  };
  const drag = (which: 'start' | 'end', off = 0) => (ev: PointerEvent) => {
    ev.stopPropagation();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const move = (m: PointerEvent) => setHandle(which, timeAt(m.clientX) - off, m.shiftKey);
    trackDrag(el, move);
  };
  const keys = (which: 'start' | 'end') => (ev: KeyboardEvent) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const dir = ev.key === 'ArrowLeft' ? -1 : 1;
    const cur = which === 'start' ? start : end;
    if (ev.shiftKey) setHandle(which, cur + dir * 0.1, true);
    else setHandle(which, step(cur, which === 'start' ? starts : ends, dir), true);
  };
  const playRange = () => {
    seek(start);
    stopAt.current = end;
    void vid.current?.play();
  };

  const save = useAction(async () => {
    const set = await api.editClip(id, n, start, end);
    const c = set.clips.find((x) => x.n === n)!;
    setSaved({ start: c.start, end: c.end, stamp: c.edited ?? String(Date.now()) });
    return `Clip ${n} made again: ${fmt(c.end - c.start)}.`;
  });

  const pct = (t: number) => (dur ? (t / dur) * 100 : 0);
  const len = end - start;
  const changed = Math.abs(start - saved.start) > 0.01 || Math.abs(end - saved.end) > 0.01;
  const first = lines.find((l) => l.start >= start - 0.25);
  const last = [...lines].reverse().find((l) => l.end <= end + 0.01);

  return (
    <div class="clipedit">
      <section class="card clipedit-pane" aria-label="Full part">
        <h2>Full part · {part}</h2>
        <video ref={vid} class="clipedit-video" src={api.fileUrl(id, clip.ep, video)} controls preload="metadata" playsInline />
        <div class="cut-read">
          <div><small>Start</small><b class="num">{fmt(start)}</b></div>
          <div><small>End</small><b class="num">{fmt(end)}</b></div>
          <div><small>Clip length</small><b class="num">{fmt(len)}</b></div>
        </div>
        <div>
          <div class="cut-track" ref={track} onPointerDown={(e) => seek(timeAt(e.clientX))}>
            <div class="cut-dim" style={{ left: 0, width: `${pct(start)}%` }} />
            <div class="cut-dim" style={{ right: 0, width: `${100 - pct(end)}%` }} />
            <div class="cut-sel" style={{ left: `${pct(start)}%`, right: `${100 - pct(end)}%`, ...(hand && { cursor: 'grab' }) }} onPointerDown={hand ? (e) => drag('start', timeAt(e.clientX) - start)(e) : undefined} />
            <div class="cut-head" style={{ left: `${pct(now)}%` }} />
            <div class="cut-handle" role="slider" tabIndex={0} aria-label="Start of the clip" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={start} aria-valuetext={fmt(start)} style={{ left: `${pct(start)}%` }} onPointerDown={drag('start')} onKeyDown={keys('start')} onFocus={() => setActive('start')} />
            <div class="cut-handle" role="slider" tabIndex={0} aria-label="End of the clip" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={end} aria-valuetext={fmt(end)} style={{ left: `${pct(end)}%` }} onPointerDown={drag('end')} onKeyDown={keys('end')} onFocus={() => setActive('end')} />
          </div>
          <div class="cut-ends"><span class="num">0:00.0</span><span class="num">{fmt(dur)}</span></div>
        </div>
        <div class="card-actions">
          <Button icon="play" onClick={playRange}>Play clip range</Button>
          <Button onClick={() => setHandle('start', now)}>Set start here</Button>
          <Button onClick={() => setHandle('end', now)}>Set end here</Button>
        </div>
        <dl class="clipedit-lines">
          <div><dt>Opens on</dt><dd class="km">{first?.text ?? '—'}</dd></div>
          <div><dt>Ends after</dt><dd class="km">{last?.text ?? '—'}</dd></div>
        </dl>
        {hand && <p class="muted cut-hint">Handmade: the clip stays {fmt(fixed)} long. Drag the range or a handle to slide it; its start snaps to the gap before a line.</p>}
        <p class="muted cut-hint" hidden={hand}>
          The handles snap to the gaps between lines, so the clip never starts or stops mid-sentence. Hold Shift while dragging, or use
          Shift + ← →, to move {active === 'start' ? 'the start' : 'the end'} by 0.1 s; ← → alone jumps to the next line.
        </p>
        {len > SHORT_MAX_SEC && <p class="hint">Longer than 2:58: fine for TikTok and Facebook, but not a YouTube Short.</p>}
      </section>

      <section class="card clipedit-pane" aria-label={`Clip ${n}`}>
        <h2>Clip {n}</h2>
        <video class="clipedit-video" src={`${api.fileUrl(id, clip.ep, clip.file)}?v=${encodeURIComponent(saved.stamp)}`} controls preload="metadata" playsInline />
        <p class="hint num">{fmt(saved.end - saved.start)} now{cta && <> · ends with “<span class="km">{cta}</span>”</>}</p>
        <div class="card-actions">
          <Button kind="primary" icon="scissors" busy={save.busy} busyLabel="Making it again…" disabled={!changed} onClick={() => void save.run()}>Save and make the clip again</Button>
          {changed && <Button kind="ghost" onClick={() => { setStart(saved.start); setEnd(saved.end); seek(saved.start); }}>Undo changes</Button>}
        </div>
        <ErrorBox message={save.error} />
      </section>

      {save.busy && (
        <div class="busy-screen" role="alertdialog" aria-modal="true" aria-live="polite" aria-label="Making the clip again">
          <div class="busy-card">
            <span class="spin" aria-hidden="true" />
            <strong>Making the clip again…</strong>
            <p>The new piece is cut and the end line is drawn at its new end. Keep this page open.</p>
          </div>
        </div>
      )}
    </div>
  );
}
