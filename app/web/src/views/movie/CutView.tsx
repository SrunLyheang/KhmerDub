import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { Button } from '../../ui/Button.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { navigate } from '../../router.js';
import { useMovieProgress } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';
import { trackDrag } from '../../logic/trackDrag.js';
import { fmt } from '../../logic/clipEdit.js';

const MIN_SEC = 1;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// "Cut video" opens here. Pick a start and an end on the timeline; the server re-encodes that piece as a copy
// (<ep>_cut.mp4) and the original part is never touched.
export function CutView({ id, ep }: { id: string; ep: string }) {
  const { progress, ready } = useMovieProgress(id);
  const part = progress?.episodes.find((e) => e.id === ep);
  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (!ready) return <>{back}<h1 data-heading tabIndex={-1}>Cut</h1><p class="muted" role="status">Loading…</p></>;
  if (!progress || !part || part.status !== 'done') {
    return <>{back}<h1 data-heading tabIndex={-1}>Nothing to cut</h1><EmptyState text="This part is not finished or no longer exists." action={<Button kind="primary" icon="left" href={`#movie/${id}`}>Back to the movie</Button>} /></>;
  }
  return (
    <>
      {back}
      <h1 data-heading tabIndex={-1}>Cut {part.title}</h1>
      {/* "Edit part" and "Cut video" sit side by side in the part menu, so a way across for when the wrong one was picked. */}
      <p class="muted">Looking for the editor? <a href={`#movie/${id}/edit/${ep}`}>Open {part.title} in the editor</a></p>
      <Cutter id={id} ep={ep} title={`${progress.title} - ${part.title}`} />
    </>
  );
}

function Cutter({ id, ep, title }: { id: string; ep: string; title: string }) {
  const vid = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const stopAt = useRef<number | null>(null);
  const [dur, setDur] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [now, setNow] = useState(0);
  const [active, setActive] = useState<'start' | 'end'>('start');
  const [saved, setSaved] = useState<{ file: string; length: number; stamp: number } | null>(null);

  const save = useAction(async () => {
    setSaved({ ...(await api.trim(id, ep, start, end)), stamp: Date.now() }); // Stamp: a second cut with the same name must not come from the cache
  });

  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    const meta = () => {
      setDur(v.duration);
      setStart(0);
      setEnd(v.duration);
    };
    const tick = () => {
      setNow(v.currentTime);
      if (stopAt.current !== null && v.currentTime >= stopAt.current) {
        v.pause();
        stopAt.current = null;
      }
    };
    v.addEventListener('loadedmetadata', meta);
    v.addEventListener('timeupdate', tick);
    if (v.readyState >= 1) meta();
    return () => {
      v.removeEventListener('loadedmetadata', meta);
      v.removeEventListener('timeupdate', tick);
    };
  }, []);

  const seek = (t: number) => {
    const v = vid.current;
    if (v) v.currentTime = t;
    setNow(t);
  };
  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return clamp(((clientX - r.left) / r.width) * dur, 0, dur);
  };
  const setHandle = (which: 'start' | 'end', t: number) => {
    setActive(which);
    if (which === 'start') {
      const s = clamp(t, 0, end - MIN_SEC);
      setStart(s);
      seek(s);
    } else {
      const e = clamp(t, start + MIN_SEC, dur);
      setEnd(e);
      seek(e);
    }
  };
  const drag = (which: 'start' | 'end') => (ev: PointerEvent) => {
    ev.stopPropagation();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const move = (m: PointerEvent) => setHandle(which, timeAt(m.clientX));
    trackDrag(el, move);
  };
  const keys = (which: 'start' | 'end') => (ev: KeyboardEvent) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const step = (ev.shiftKey ? 1 : 0.1) * (ev.key === 'ArrowLeft' ? -1 : 1);
    setHandle(which, (which === 'start' ? start : end) + step);
  };
  const playSelection = () => {
    seek(start);
    stopAt.current = end;
    void vid.current!.play();
  };

  const pct = (t: number) => (dur ? (t / dur) * 100 : 0);
  const whole = start <= 0.05 && end >= dur - 0.05;
  const cutSrc = saved ? api.fileUrl(id, ep, saved.file) : '';

  return (
    <>
      <section class="card cut">
        <div class="cut-stage">
          <video ref={vid} class="cut-video" src={api.fileUrl(id, ep, `${ep}.mp4`)} controls preload="metadata" playsInline />
          <div class="cut-side">
            <div class="cut-read">
              <div><small>Start</small><b class="num">{fmt(start)}</b></div>
              <div><small>End</small><b class="num">{fmt(end)}</b></div>
              <div><small>Kept length</small><b class="num">{fmt(end - start)}</b></div>
            </div>
            <div class="card-actions">
              <Button icon="play" onClick={playSelection} disabled={!dur}>Play selection</Button>
              <Button onClick={() => setHandle('start', now)} disabled={!dur}>Set start here</Button>
              <Button onClick={() => setHandle('end', now)} disabled={!dur}>Set end here</Button>
            </div>
            <div class="card-actions">
              <Button ariaLabel={`Move ${active} back 0.1 seconds`} onClick={() => setHandle(active, (active === 'start' ? start : end) - 0.1)} disabled={!dur}>−0.1 s</Button>
              <Button ariaLabel={`Move ${active} forward 0.1 seconds`} onClick={() => setHandle(active, (active === 'start' ? start : end) + 0.1)} disabled={!dur}>+0.1 s</Button>
              <span class="muted cut-hint">moves the {active} handle · or focus a handle and use ← → (Shift = 1 s)</span>
            </div>
            <p class="muted cut-hint">The cut is made fresh, so it starts and ends on the exact frame. The original part stays as it is.</p>
          </div>
        </div>
        <div>
          <div class="cut-track" ref={track} onPointerDown={(e) => seek(timeAt(e.clientX))}>
            <div class="cut-dim" style={{ left: 0, width: `${pct(start)}%` }} />
            <div class="cut-dim" style={{ right: 0, width: `${100 - pct(end)}%` }} />
            <div class="cut-sel" style={{ left: `${pct(start)}%`, right: `${100 - pct(end)}%` }} />
            <div class="cut-head" style={{ left: `${pct(now)}%` }} />
            <div class="cut-handle" role="slider" tabIndex={0} aria-label="Start of the cut" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={start} aria-valuetext={fmt(start)} style={{ left: `${pct(start)}%` }} onPointerDown={drag('start')} onKeyDown={keys('start')} onFocus={() => setActive('start')} />
            <div class="cut-handle" role="slider" tabIndex={0} aria-label="End of the cut" aria-valuemin={0} aria-valuemax={dur} aria-valuenow={end} aria-valuetext={fmt(end)} style={{ left: `${pct(end)}%` }} onPointerDown={drag('end')} onKeyDown={keys('end')} onFocus={() => setActive('end')} />
          </div>
          <div class="cut-ends"><span class="num">0:00.0</span><span class="num">{fmt(dur)}</span></div>
        </div>
      </section>

      <div class="card-actions cut-save">
        {/* Beside the button it explains, not a line under the page. */}
        {whole && dur > 0 && <p class="muted cut-hint">Move a handle first: right now the cut is the whole video.</p>}
        <Button href={`#movie/${id}`}>Back</Button>
        <Button kind="primary" icon="scissors" busy={save.busy} busyLabel="Cutting…" disabled={!dur || whole} onClick={() => void save.run()}>
          Save cut as a copy
        </Button>
      </div>
      <ErrorBox message={save.error} />
      {saved && (
        <div class="cut-done" role="status">
          <span>
            Saved <b>{title} (cut)</b> · {fmt(saved.length)}
          </span>
          <span class="card-actions">
            <Button icon="play" href={`${cutSrc}?t=${saved.stamp}`} target="_blank">Play it</Button>
            <Button icon="download" href={cutSrc} download={`${title} (cut).mp4`}>Download</Button>
            <Button kind="ghost" onClick={() => navigate({ name: 'movie', id })}>Done</Button>
          </span>
        </div>
      )}
    </>
  );
}
