import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditMusic } from '../../api/types.js';

const DUCKED = 0.25;

interface Graph {
  ctx: AudioContext;
  voice: HTMLAudioElement;
  voiceGain: GainNode;
  musicGain: GainNode;
  track: HTMLAudioElement | null;
  file: string | null;
}

// The editor's music heard live, before any export. With a track or No music picked (not As made) the video is muted
// and the browser plays voice-only.m4a on the video's clock and speed, and the track on the edited clock (it runs on
// across cuts, as the export lays it), looped. Each goes through a gain: the voice level and the music level.
// ponytail: the dip follows the caption times, not the voice's real level; close to the render, not the same.
export function useSoundPreview(vid: RefObject<HTMLVideoElement>, voiceUrl: string, music: EditMusic | null, edited: (ms: number) => number, speaking: (ms: number) => boolean): { failed: boolean } {
  const [failed, setFailed] = useState(false);
  const on = !!music && !failed;
  const live = useRef({ music, edited, speaking, on });
  live.current = { music, edited, speaking, on };
  const graph = useRef<Graph | null>(null);
  const voiceEl = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = new Audio(voiceUrl);
    el.preload = 'auto';
    el.onerror = () => setFailed(true);
    voiceEl.current = el;
    return () => {
      el.pause();
      graph.current?.track?.pause();
      void graph.current?.ctx.close();
      graph.current = null;
    };
  }, [voiceUrl]);

  const build = (): Graph | null => {
    if (graph.current || !voiceEl.current) return graph.current;
    const ctx = new AudioContext();
    const voiceGain = ctx.createGain();
    const musicGain = ctx.createGain();
    musicGain.gain.value = 0;
    ctx.createMediaElementSource(voiceEl.current).connect(voiceGain).connect(ctx.destination);
    musicGain.connect(ctx.destination);
    graph.current = { ctx, voice: voiceEl.current, voiceGain, musicGain, track: null, file: null };
    return graph.current;
  };

  // Keeps both in step with the video: play / pause with it, its speed for the voice, a seek when they drift, and a
  // new element when the track changes.
  const sync = () => {
    const v = vid.current;
    const { music: m, edited: ed, speaking: sp, on: active } = live.current;
    if (!v) return;
    v.muted = active;
    const g = active ? build() : graph.current;
    if (!g) return;
    const file = m?.file ?? null;
    if (g.file !== file) {
      g.track?.pause();
      g.track = null;
      g.file = file;
      if (file) {
        const el = new Audio(`/api/music/file?name=${encodeURIComponent(file)}`);
        el.loop = true;
        g.ctx.createMediaElementSource(el).connect(g.musicGain);
        g.track = el;
      }
    }
    const els = [g.voice, g.track].filter((e): e is HTMLAudioElement => !!e);
    if (!active || v.paused) return els.forEach((e) => e.pause());
    if (g.ctx.state === 'suspended') void g.ctx.resume();
    const t = v.currentTime;
    if (g.voice.playbackRate !== v.playbackRate) g.voice.playbackRate = v.playbackRate;
    if (Math.abs(g.voice.currentTime - t) > 0.15) g.voice.currentTime = t;
    if (g.track && g.track.duration > 0) {
      const mt = (ed(t * 1000) / 1000) % g.track.duration;
      if (Math.abs(g.track.currentTime - mt) > 0.3) g.track.currentTime = mt;
    }
    els.forEach((e) => e.paused && void e.play().catch(() => {}));
    const talk = sp(t * 1000);
    g.voiceGain.gain.value = m?.voice ?? 1;
    g.musicGain.gain.setTargetAtTime(m?.file ? m.volume * (talk ? DUCKED : 1) : 0, g.ctx.currentTime, talk ? 0.02 : 0.15);
  };

  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    let raf = 0;
    const loop = () => {
      sync();
      if (!v.paused) raf = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      loop();
    };
    const evs = ['play', 'pause', 'seeked', 'ratechange'] as const;
    evs.forEach((e) => v.addEventListener(e, start));
    return () => {
      cancelAnimationFrame(raf);
      evs.forEach((e) => v.removeEventListener(e, start));
    };
  }, []);
  useEffect(sync, [on, music?.file, music?.volume, music?.voice]);

  return { failed };
}
