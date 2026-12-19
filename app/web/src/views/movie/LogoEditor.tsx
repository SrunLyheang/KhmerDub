import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { CoverStatus, LogoPos } from '../../api/types.js';
import { keepInside, logoWidth, presetCentre } from '../../logic/logo.js';
import { useAction } from '../../state/useAction.js';

export function LogoEditor({ videoId, st, onSaved }: { videoId: string; st: CoverStatus; onSaved: (s: CoverStatus) => void }) {
  const aspect = st.aspect ?? 9 / 16;
  const [ratio, setRatio] = useState(0.3);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const pos = st.logo as LogoPos;
  const w = logoWidth(typeof pos === 'string' && at ? ({ x: 0, y: 0 } as LogoPos) : pos);
  const h = w * aspect * ratio;
  const centre = at ?? presetCentre(pos, aspect, ratio);
  useEffect(() => setAt(null), [st.logo]);

  const save = useAction(async (c: { x: number; y: number }) => {
    onSaved(await api.setLogoSpot(videoId, { x: Math.round(c.x * 1000) / 1000, y: Math.round(c.y * 1000) / 1000 }));
    return 'Logo moved. The covers are made again.';
  });

  const at2 = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const down = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = at2(e);
    grab.current = { dx: p.x - centre.x, dy: p.y - centre.y };
  };
  const move = (e: PointerEvent) => {
    if (!grab.current) return;
    const p = at2(e);
    setAt(keepInside({ x: p.x - grab.current.dx, y: p.y - grab.current.dy }, w, h));
  };
  const up = () => {
    if (!grab.current) return;
    grab.current = null;
    if (at) void save.run(at);
  };

  return (
    <div class="logo-edit-wrap">
      <div ref={box} class="logo-edit" style={{ aspectRatio: String(aspect), maxWidth: aspect < 1 ? '220px' : '380px' }}>
        <img class="logo-edit-bg" src={api.coverSourceUrl(videoId, st.at)} alt="Cover picture" draggable={false} />
        <img
          class={`logo-edit-logo${save.busy ? ' is-busy' : ''}`}
          src="/files/logo.png"
          alt="Your logo: drag it"
          draggable={false}
          style={{ left: `${centre.x * 100}%`, top: `${centre.y * 100}%`, width: `${w * 100}%` }}
          onLoad={(e) => setRatio(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth || 0.3)}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      </div>
      {save.error && <p class="hint is-error">{save.error}</p>}
    </div>
  );
}
