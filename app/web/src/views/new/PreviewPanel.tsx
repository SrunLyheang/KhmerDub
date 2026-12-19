import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Options } from '../../api/types.js';
import { clock } from '../../logic/format.js';
import { bandToCrop, targetName } from '../../logic/options.js';
import { place } from '../../logic/partEdit.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { Segmented } from '../../ui/Segmented.js';
import { CropOverlay } from './CropOverlay.js';
import { StripOverlay, type Band } from './StripOverlay.js';
import type { StripFinder } from './useStripFinder.js';

export interface PreviewMovie {
  videoId: string;
  title: string;
  durationSec: number;
}

// The original frames, kept per time so switching views never waits twice for the same one.
const plainCache = new Map<string, string>();
const hides = (h: Options['subtitles']['hide']) => h === 'blur' || h === 'cover';
const pct = (n: number) => Math.round(n * 100);
const FULL = { x: 0, y: 0, w: 1, h: 1 };

// A real frame of the movie with the Khmer (or English, lines burned in, the way the finished movie will look. The
// strip that hides the Chinese text is drawn on it and can be dragged. There is never a fall-back to another movie.
// `titled`, the New movie flow): the panel is its own card, "Another frame" sits in the card's header and the view
// switch takes the full width, so the controls fit the narrow right-hand column. Without it (Part 1 settings) the
// panel is as before.
export function PreviewPanel({ movie, options, onChange, finder, empty, loading, showOriginal = 0, titled = false }: { movie: PreviewMovie | null; options: Options; onChange: (o: Options) => void; finder: StripFinder | null; empty: ComponentChildren; loading?: ComponentChildren; showOriginal?: number; titled?: boolean }) {
  const sub = options.subtitles;
  const [view, setView] = useState<'subs' | 'plain'>('subs');
  useEffect(() => void (showOriginal > 0 && setView('plain')), [showOriginal]);
  const [at, setAt] = useState(0);
  const [img, setImg] = useState<{ url: string; at: number; pic: number } | null>(null);
  const [plain, setPlain] = useState<{ url: string; at: number; asked: number } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const firstCrop = useRef<{ band: Band; hide: Options['subtitles']['hide'] } | null>(null);
  const first = useRef(true);
  const id = movie?.videoId;
  const duration = movie?.durationSec ?? 0;
  const latest = useRef({ options, onChange });
  latest.current = { options, onChange };

  useEffect(() => {
    setAt(duration * 0.3);
    setImg(null);
    setPlain(null);
    setError('');
    first.current = true;
    // Only a different movie resets eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    firstCrop.current = null;
    setDragging(false);
  }, [id, at, view]);

  const key = JSON.stringify([id, at, sub.burn, sub.style, sub.position, sub.hide, sub.cover, sub.band, sub.logo, sub.balanced, sub.raised, sub.textSize, sub.blurStrength, sub.glow, sub.flip, sub.fx, sub.crop, sub.template, sub.overlay, options.target?.language, options.voice.off]);
  useEffect(() => {
    if (!id || dragging || view === 'plain') return;
    const mine = ++seq.current;
    const t = setTimeout(
      async () => {
        first.current = false;
        setRendering(true);
        try {
          const r = await api.fetchPreview({ videoId: id, at, style: sub.style, position: sub.position, hide: sub.hide, cover: sub.cover, bandTop: sub.band.top, bandHeight: sub.band.height, ...(sub.logo && { logo: sub.logo }), ...(sub.balanced && { balanced: true as const }), ...(sub.raised && { raised: true as const }), ...(sub.textSize && { textSize: sub.textSize }), ...(sub.glow && { glow: true as const }), ...(sub.flip && { flip: true as const }), ...(sub.fx && { fx: sub.fx }), ...(sub.crop && { crop: sub.crop }), ...(sub.template && { template: sub.template }), ...(sub.overlay && { overlay: sub.overlay }), ...(sub.blurStrength !== undefined && { blurStrength: sub.blurStrength }), ...(options.target && { lang: options.target.language }), ...(options.voice.off && { beside: true as const }), ...(!sub.burn && { noText: true as const }) });
          if (mine === seq.current) {
            setImg(r);
            setError('');
          }
        } catch (e) {
          if (mine === seq.current) setError(e instanceof Error ? e.message : String(e));
        } finally {
          if (mine === seq.current) setRendering(false);
        }
      },
      first.current ? 0 : 400,
    );
    return () => clearTimeout(t);
    // The key lists everything the picture depends on eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dragging, view]);

  useEffect(() => {
    if (!id || view !== 'plain') return;
    const k = `${id}@${at.toFixed(1)}`;
    const hit = plainCache.get(k);
    if (hit) return void setPlain({ url: hit, at, asked: at });
    let alive = true;
    api.fetchPreview({ videoId: id, at, plain: true }).then(
      (r) => {
        plainCache.set(k, r.url);
        plainCache.set(`${id}@${r.at.toFixed(1)}`, r.url);
        if (alive) setPlain({ url: r.url, at: r.at, asked: at });
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => void (alive = false);
  }, [id, at, view]);

  const wrap = (inner: ComponentChildren, action?: ComponentChildren) => (titled ? <Card title="Preview" actions={action}>{inner}</Card> : inner);

  if (!movie) {
    return wrap(
      <div class="preview">
        {loading ? (
          <div class="preview-loading">{loading}</div>
        ) : (
          <div class="preview-empty">
            <Icon name="image" size={24} />
            <p>{empty}</p>
          </div>
        )}
      </div>,
    );
  }

  const showPlain = view === 'plain';
  const shown = showPlain ? plain ?? img : img;
  const band: Band = sub.band;
  const onStrip = ((hides(sub.hide) || !!options.voice.off) && !showPlain) || (sub.hide === 'crop' && showPlain);
  const pic = !showPlain && img ? img.pic : 1;
  const crop = sub.crop ?? FULL;
  const moveCrop = (c: NonNullable<Options['subtitles']['crop']>) => {
    const next = structuredClone(latest.current.options);
    if (!next.subtitles.crop || firstCrop.current) {
      if (!firstCrop.current) {
        if (c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1) return;
        firstCrop.current = { band: next.subtitles.band, hide: next.subtitles.hide };
      }
      const moved = bandToCrop(firstCrop.current.band, c);
      next.subtitles.hide = moved ? firstCrop.current.hide : 'none';
      if (moved) next.subtitles.band = moved;
    }
    next.subtitles.crop = c;
    latest.current.onChange(next);
  };
  const move = (b: Band) => {
    const next = structuredClone(latest.current.options);
    next.subtitles.band = b;
    latest.current.onChange(next);
  };

  const dragText = (ev: PointerEvent) => {
    ev.preventDefault();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const r = frame.current!.getBoundingClientRect();
    setDragging(true);
    const moveTo = (m: PointerEvent) => {
      const next = structuredClone(latest.current.options);
      if (!next.subtitles.overlay) return;
      next.subtitles.overlay = { ...next.subtitles.overlay, x: place((m.clientX - r.left) / r.width), y: place((m.clientY - r.top) / r.height) };
      latest.current.onChange(next);
    };
    const end = () => {
      el.removeEventListener('pointermove', moveTo);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setDragging(false);
    };
    el.addEventListener('pointermove', moveTo);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const keyText = (ev: KeyboardEvent) => {
    const step = ev.shiftKey ? 0.05 : 0.01;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[ev.key];
    const next = structuredClone(latest.current.options);
    if (!d || !next.subtitles.overlay) return;
    ev.preventDefault();
    next.subtitles.overlay = { ...next.subtitles.overlay, x: place(next.subtitles.overlay.x + d[0]), y: place(next.subtitles.overlay.y + d[1]) };
    latest.current.onChange(next);
  };

  const another = <Button icon="redo" onClick={() => setAt(Math.random() * duration)}>Another frame</Button>;
  const views = <Segmented name="preview-view" label="Show" value={view} onChange={setView} options={[{ value: 'subs', label: 'With subtitles' }, { value: 'plain', label: 'Original' }]} />;
  return wrap(
    <div class="preview">
      {titled ? (
        <div class="preview-view">{views}</div>
      ) : (
        <div class="preview-bar">
          {views}
          {another}
        </div>
      )}
      <div class="frame-wrap">
        {shown ? (
          <div class="frame" ref={frame}>
            <img src={shown.url} alt={showPlain ? 'Original frame of the movie' : `Frame of the movie with ${targetName(options)} subtitles`} draggable={false} />
            {onStrip && (
              <div class="frame-picture" ref={picture} style={{ top: `${((1 - pic) / 2) * 100}%`, height: `${pic * 100}%` }}>
                <StripOverlay band={band} frame={picture} disabled={finder?.finding} onChange={move} onStart={() => (finder?.touched(), setDragging(true))} onEnd={() => setDragging(false)} />
              </div>
            )}
            {showPlain && shown === plain && plain.asked === at && <CropOverlay crop={crop} frame={frame} onChange={moveCrop} onStart={() => setDragging(true)} onEnd={() => ((firstCrop.current = null), setDragging(false))} />}
            {!showPlain && sub.burn && sub.overlay && (
              <div class={`frame-text${dragging ? ' is-dragging' : ''}`} style={{ left: `${sub.overlay.x * 100}%`, top: `${sub.overlay.y * 100}%` }} role="button" tabIndex={0} aria-label={`Text: ${sub.overlay.text}. Drag or use the arrow keys to move it.`} onPointerDown={dragText} onKeyDown={keyText}>
                {sub.overlay.text.replaceAll('{n}', '1')}
              </div>
            )}
            {rendering && <span class="rendering" role="status">Rendering…</span>}
          </div>
        ) : (
          <div class="preview-empty">
            {error ? <Icon name="alert" size={24} /> : <span class="spin" aria-hidden="true" />}
            <p>{error ? 'No picture yet.' : 'Rendering…'}</p>
          </div>
        )}
      </div>
      {shown && <p class="hint num">{movie.title} at {clock(shown.at)}</p>}
      <p class="hint">{showPlain ? 'Drag the edges of the box to the picture to cut the video to it.' : sub.crop ? 'The picture is cut to the box. Switch to Original to move it.' : 'Switch to Original to cut the video to the picture.'}</p>
      {!sub.burn && <p class="hint">Subtitles are off: the frame shows how they would look.</p>}
      <ErrorBox message={error} />
      {finder && finder.offer && (
        <Callout
          tone="info"
          actions={
            <>
              <Button icon="check" onClick={() => { const o = structuredClone(options); o.subtitles.hide = 'cover'; o.subtitles.band = finder.offer!; finder.clearOffer(); onChange(o); }}>Cover it</Button>
              <Button icon="eye-off" onClick={() => { const o = structuredClone(options); o.subtitles.hide = 'blur'; o.subtitles.band = finder.offer!; finder.clearOffer(); onChange(o); }}>Blur it</Button>
              <Button kind="ghost" onClick={finder.clearOffer}>No thanks</Button>
            </>
          }
        >
          Subtitle text found at {pct(finder.offer.top)}–{pct(finder.offer.top + finder.offer.height)} % of the picture height. Hide it?
        </Callout>
      )}
    </div>,
    another,
  );
}
