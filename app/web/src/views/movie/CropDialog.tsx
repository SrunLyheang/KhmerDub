import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Slider } from '../../ui/Slider.js';

const MAX_ZOOM = 4;
const STEP = 16; // Px an arrow key moves the picture

// Crop a picture to a fixed shape before it is uploaded: drag (or arrow keys) to move it, the slider zooms. The
// answer is a JPEG 1080 px wide for a portrait frame, 1920 px for a landscape one.
export function CropDialog({ src, aspect, title, onDone, onCancel }: { src: Blob; aspect: number; title: string; onDone: (jpeg: Blob) => void; onCancel: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [bad, setBad] = useState(false);
  const [w, setW] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => dlg.current?.showModal(), []);
  useEffect(() => {
    const url = URL.createObjectURL(src);
    const i = new Image();
    setBad(false);
    i.onload = () => setImg(i);
    i.onerror = () => setBad(true);
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [src]);
  useLayoutEffect(() => setW(frame.current?.clientWidth ?? 0), [img]);

  const h = w / aspect;
  const nw = img?.naturalWidth ?? 1;
  const nh = img?.naturalHeight ?? 1;
  const base = Math.max(w / nw, h / nh);
  const s = base * zoom;
  const clamp = (x: number, y: number, sc: number) => ({ x: Math.min(0, Math.max(w - nw * sc, x)), y: Math.min(0, Math.max(h - nh * sc, y)) });
  useEffect(() => {
    if (!img || !w) return;
    setZoom(1);
    setPos(clamp((w - nw * base) / 2, (h - nh * base) / 2, base));
  }, [img, w]);

  const zoomTo = (z: number) => {
    const ns = base * z;
    const cx = (w / 2 - pos.x) / s;
    const cy = (h / 2 - pos.y) / s;
    setZoom(z);
    setPos(clamp(w / 2 - cx * ns, h / 2 - cy * ns, ns));
  };
  const move = (dx: number, dy: number) => setPos((p) => clamp(p.x + dx, p.y + dy, s));
  const save = () => {
    const outW = aspect >= 1 ? 1920 : 1080;
    const c = document.createElement('canvas');
    c.width = outW;
    c.height = Math.round(outW / aspect);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img!, -pos.x / s, -pos.y / s, w / s, h / s, 0, 0, c.width, c.height);
    c.toBlob((b) => b && onDone(b), 'image/jpeg', 0.92);
  };

  return (
    <dialog ref={dlg} class="cropdlg" aria-labelledby="crop-title" onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <h2 id="crop-title">{title}</h2>
      <p class="hint">Drag the picture to place it, and zoom with the slider. What is inside the frame is saved.</p>
      <div
        ref={frame}
        class="crop-frame"
        style={{ aspectRatio: String(aspect), width: aspect >= 1 ? 'min(100%, 640px)' : 'min(100%, 300px)' }}
        tabIndex={0}
        role="img"
        aria-label="Crop frame: drag or use the arrow keys to move the picture"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY }; }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          move(e.clientX - drag.current.x, e.clientY - drag.current.y);
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => { drag.current = null; }}
        onKeyDown={(e) => {
          const d = { ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] }[e.key];
          if (d) { e.preventDefault(); move(d[0]!, d[1]!); }
        }}
      >
        {img && w > 0 && <img src={img.src} alt="" draggable={false} style={{ width: `${nw * s}px`, height: `${nh * s}px`, transform: `translate(${pos.x}px, ${pos.y}px)` }} />}
      </div>
      {bad && <ErrorBox message="This file can't be opened as a picture. Pick a JPEG, PNG or WebP image." />}
      <label class="crop-zoom" for="crop-zoom">
        <span>Zoom</span>
        <Slider id="crop-zoom" min={1} max={MAX_ZOOM} step={0.01} value={zoom} onChange={zoomTo} format={(v) => `${Math.round(v * 100)} %`} disabled={!img} />
      </label>
      <div class="btn-row">
        <Button kind="primary" icon="check" disabled={!img} onClick={save}>Save picture</Button>
        <Button kind="ghost" icon="x" onClick={onCancel}>Cancel</Button>
      </div>
    </dialog>
  );
}
