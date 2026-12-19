import type { RefObject } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { Options, TextOverlay } from '../../api/types.js';
import { place, shownRect, TEXT_SCALE, type EditLine } from '../../logic/partEdit.js';
import { trackDrag } from '../../logic/trackDrag.js';

const LINE_SCALE = { small: 0.8, big: 1.25, huge: 1.5 } as const;
const MOVIE_SCALE = { auto: 1, big: 1.25, huge: 1.5 } as const;
const FOREIGN = /([\u0E00-\u0E7F\u3400-\u9FFF\uF900-\uFAFF]+)/;
const markForeign = (t: string) => t.split(FOREIGN).map((s, i) => (i % 2 ? <mark key={i} class="pe-bad">{s}</mark> : s));

export function EditorPreview({ src, vid, size, subs, line, texts, selectedText, onPickText, onPlaceText, marked }: {
  src: string;
  vid: RefObject<HTMLVideoElement>;
  size: { w: number; h: number };
  subs: Options['subtitles'] | undefined;
  line: EditLine | null;
  texts: TextOverlay[];
  selectedText: number | null;
  onPickText: (id: number) => void;
  onPlaceText: (id: number, x: number, y: number, first: boolean) => void;
  marked?: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const finishedRect = shownRect(subs);
  const [original, setOriginal] = useState(false);
  const crop = original ? { x: 0, y: 0, w: 1, h: 1 } : finishedRect;
  const shown = { w: size.w * crop.w, h: size.h * crop.h };
  const base = (3.6 * (size.h / size.w) / crop.w) * MOVIE_SCALE[subs?.textSize ?? 'auto'];
  const onStrip = (subs?.hide === 'blur' || subs?.hide === 'cover') && subs.band;
  const band = onStrip && !original ? { top: subs.band!.top, height: subs.band!.height, left: 0, width: 1 } : null;
  const pctOf = (f: number) => `${f * 100}%`;
  const where = (l: EditLine) => l.position ?? (onStrip ? 'strip' : subs?.position ?? 'bottom');

  const drag = (id: number) => (ev: PointerEvent) => {
    ev.stopPropagation();
    ev.preventDefault();
    onPickText(id);
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const r = stage.current!.getBoundingClientRect();
    let first = true;
    const move = (m: PointerEvent) => {
      onPlaceText(id, place((m.clientX - r.left) / r.width), place((m.clientY - r.top) / r.height), first);
      first = false;
    };
    trackDrag(el, move);
  };

  return (
    <div class="ce-stage" ref={stage} style={{ aspectRatio: `${shown.w} / ${shown.h}`, '--ce-ratio': String(shown.w / shown.h) }}>
      <video
        ref={vid}
        class="ce-video"
        src={src}
        preload="metadata"
        playsInline
        style={crop.w < 1 || crop.h < 1 ? { position: 'absolute', width: pctOf(1 / crop.w), height: pctOf(1 / crop.h), left: pctOf(-crop.x / crop.w), top: pctOf(-crop.y / crop.h), maxWidth: 'none' } : undefined}
        onClick={() => (vid.current?.paused ? void vid.current.play() : vid.current?.pause())} />
      {(finishedRect.w < 1 || finishedRect.h < 1 || onStrip) && (
        <div class="ck-lang ce-orig" role="group" aria-label="Picture shown">
          <button type="button" aria-pressed={!original} onClick={() => setOriginal(false)}>Finished</button>
          <button type="button" aria-pressed={original} onClick={() => setOriginal(true)}>Original</button>
        </div>
      )}
      {band && <div class={`pe-hide is-${subs?.hide === 'blur' ? 'blur' : subs?.cover ?? 'frostedSoft'}`} style={{ top: pctOf(band.top), height: pctOf(band.height), left: pctOf(band.left), width: pctOf(band.width) }} aria-hidden="true" />}
      {line && !original && (
        <p
          class={`pe-sub at-${where(line)} c-${line.colour ?? 'white'}`}
          style={{ fontSize: `${base * (line.size ? LINE_SCALE[line.size] : 1)}cqw`, ...(where(line) === 'strip' && band ? { top: pctOf(band.top + band.height / 2) } : {}) }}
          aria-hidden="true"
        >
          {marked ? markForeign(line.km) : line.km}
        </p>
      )}
      {!original && texts.map((x) => (
        <div
          key={x.id}
          class={`ce-text c-${x.colour}${x.box ? ' has-box' : ''}${selectedText === x.id ? ' is-sel' : ''}`}
          style={{ left: `${x.x * 100}%`, top: `${x.y * 100}%`, fontSize: `${base * TEXT_SCALE[x.size]}cqw` }}
          role="button"
          tabIndex={-1}
          aria-label={`Text: ${x.text}. Drag to move it.`}
          onPointerDown={drag(x.id)}
        >
          {x.text}
        </div>
      ))}
    </div>
  );
}
