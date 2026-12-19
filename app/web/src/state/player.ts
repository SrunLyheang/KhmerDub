import { fileUrl } from '../api/client.js';
import { prefs } from './prefs.js';
import { createStore } from './store.js';

export interface Playing {
  videoId: string;
  ep: string;
  title: string;
  partTitle: string;
  size: 'mini' | 'large';
  bust?: number;
  startAt?: number;
}

export const playerStore = createStore<{ current: Playing | null; openerKey: string | null; speed: string; error: string }>({
  current: null, openerKey: null, speed: prefs.speed(), error: '',
});

let video: HTMLVideoElement | null = null;
export const registerVideo = (v: HTMLVideoElement | null) => void (video = v);

export const playerSrc = (p: Playing) => fileUrl(p.videoId, p.ep, `${p.ep}.mp4`) + (p.bust ? `?v=${p.bust}` : '');

export function playPart(videoId: string, ep: string, labels: { title: string; partTitle: string }, opts: { opener?: string; size?: 'mini' | 'large'; startAt?: number } = {}): void {
  const cur = playerStore.get().current;
  if (cur && cur.videoId === videoId && cur.ep === ep && video) {
    if (opts.startAt !== undefined) video.currentTime = opts.startAt;
    if (opts.size) playerStore.set({ current: { ...cur, size: opts.size } });
    void video.play().catch(() => {});
    return;
  }
  playerStore.set({
    current: { videoId, ep, ...labels, size: opts.size ?? cur?.size ?? 'mini', ...(opts.startAt !== undefined ? { startAt: opts.startAt } : {}) },
    openerKey: opts.opener ?? null,
    error: '',
  });
}

export function seekTo(sec: number): void {
  if (video) {
    video.currentTime = sec;
    void video.play().catch(() => {});
  }
}

export function setPlayerSpeed(speed: string): void {
  prefs.setSpeed(speed);
  playerStore.set({ speed });
  if (video) video.defaultPlaybackRate = video.playbackRate = Number(speed);
}

export function reloadIfPlaying(videoId: string, ep: string): void {
  const cur = playerStore.get().current;
  if (!cur || cur.videoId !== videoId || cur.ep !== ep) return;
  playerStore.set({ current: { ...cur, bust: Date.now(), startAt: video?.currentTime ?? 0 } });
}

export function closePlayer(): void {
  const key = playerStore.get().openerKey;
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  playerStore.set({ current: null, openerKey: null, error: '' });
  if (key) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus());
}
