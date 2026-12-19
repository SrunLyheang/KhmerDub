import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Effective } from '../../logic/partSound.js';
import { toast } from '../../state/toast.js';

const DUCKED = 0.25;
export type Lane = 'zh' | 'bg' | 'mu';

interface Graph {
  ctx: AudioContext;
  els: Partial<Record<Lane, HTMLAudioElement>>;
  gains: Record<Lane, GainNode>;
  file: string | null;
}

export function useCheckSoundPreview(vid: RefObject<HTMLVideoElement>, src: { bg: string | null; zh: string | null }, eff: Effective, muted: Record<Lane, boolean>, speaking: (ms: number) => boolean, ready: boolean) {
  const live = useRef({ src, eff, muted, speaking });
  live.current = { src, eff, muted, speaking };
  const graph = useRef<Graph | null>(null);
  const failed = useRef(false);

  useEffect(() => () => {
    for (const el of Object.values(graph.current?.els ?? {})) el.pause();
    void graph.current?.ctx.close();
    graph.current = null;
  }, []);

  const build = (): Graph => {
    if (graph.current) return graph.current;
    const ctx = new AudioContext();
    const gain = () => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(ctx.destination);
      return g;
    };
    graph.current = { ctx, els: {}, gains: { zh: gain(), bg: gain(), mu: gain() }, file: null };
    return graph.current;
  };
  // A separated track that cannot load or play: drop both, unmute the video, say so. Play tries them again.
  const giveUp = () => {
    if (failed.current) return;
    failed.current = true;
    for (const lane of ['bg', 'zh'] as const) {
      graph.current?.els[lane]?.pause();
      if (graph.current) delete graph.current.els[lane];
    }
    if (vid.current) vid.current.muted = false;
    toast("The separated sound did not load, so the video's own sound plays. Press Play to try again.", { kind: 'error' });
  };
  const attach = (g: Graph, lane: Lane, url: string, loop = false) => {
    const el = new Audio(url);
    if (lane !== 'mu') el.onerror = giveUp;
    el.preload = 'auto';
    el.loop = loop;
    g.ctx.createMediaElementSource(el).connect(g.gains[lane]);
    g.els[lane] = el;
  };

  const sync = () => {
    const v = vid.current;
    if (!v) return;
    const { src: s, eff: e, muted: m, speaking: sp } = live.current;
    const file = e.music && 'file' in e.music ? e.music.file : null;
    const separated = !!s.bg && !failed.current;
    v.muted = separated;
    if (!separated && !s.zh && !file && !graph.current) return;
    const g = build();
    if (separated && !g.els.bg) attach(g, 'bg', s.bg!);
    if (s.zh && !failed.current && !g.els.zh) attach(g, 'zh', s.zh);
    if (g.file !== file) {
      g.els.mu?.pause();
      delete g.els.mu;
      g.file = file;
      if (file) attach(g, 'mu', `/api/music/file?name=${encodeURIComponent(file)}`);
    }
    const t = v.currentTime;
    const talk = sp(t * 1000);
    const at = g.ctx.currentTime;
    g.gains.bg.gain.setTargetAtTime(m.bg ? 0 : e.background, at, 0.03);
    g.gains.zh.gain.setTargetAtTime(m.zh ? 0 : 1, at, 0.03);
    g.gains.mu.gain.setTargetAtTime(m.mu || !file ? 0 : (e.music?.volume ?? 0) * (talk ? DUCKED : 1), at, talk ? 0.02 : 0.15);

    const track = g.els.mu;
    let trackAt: number | null = null;
    if (track && track.duration > 0) trackAt = e.loop ? t % track.duration : t < track.duration ? t : null;
    const want: [HTMLAudioElement | undefined, number | null][] = [[g.els.bg, t], [g.els.zh, t], [track, trackAt]];
    for (const [el, pos] of want) {
      if (!el) continue;
      if (v.paused || pos === null) {
        el.pause();
        continue;
      }
      if (el.playbackRate !== v.playbackRate) el.playbackRate = v.playbackRate;
      if (Math.abs(el.currentTime - pos) > (el === track ? 0.3 : 0.15)) el.currentTime = pos;
      if (el.paused) void el.play().catch((err: Error) => el !== track && err.name !== 'AbortError' && giveUp());
    }
    if (!v.paused && g.ctx.state === 'suspended') void g.ctx.resume();
  };

  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    let raf = 0;
    const loop = () => {
      sync();
      if (!v.paused) raf = requestAnimationFrame(loop);
    };
    const start = (ev: Event) => {
      if (ev.type === 'play') failed.current = false;
      cancelAnimationFrame(raf);
      loop();
    };
    const evs = ['play', 'pause', 'seeked', 'ratechange'] as const;
    evs.forEach((e) => v.addEventListener(e, start));
    return () => {
      cancelAnimationFrame(raf);
      evs.forEach((e) => v.removeEventListener(e, start));
    };
  }, [ready]);
  useEffect(sync, [ready, src.bg, src.zh, eff.background, eff.music && 'file' in eff.music ? eff.music.file : null, eff.music?.volume, eff.loop, muted.bg, muted.zh, muted.mu]);
}
