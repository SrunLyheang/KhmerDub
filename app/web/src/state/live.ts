import type { Snapshot } from '../api/types.js';
import { refreshLibrary } from './data.js';
import { createStore } from './store.js';

export type Connection = 'connecting' | 'open' | 'reconnecting';
export const liveStore = createStore<{ snap: Snapshot | null; connection: Connection }>({ snap: null, connection: 'connecting' });

let source: EventSource | null = null;
let backoff = 0;
const PAUSES = [1000, 2000, 5000, 10000];
let libraryKey = '';

export function libraryKeyOf(s: Snapshot): string {
  return [s.running, s.videoId, s.progress ? s.progress.episodes.map((e) => e.status).join() : '', s.queue.items.map((i) => i.videoId + i.status).join()].join('|');
}

export function startLive(): void {
  if (source) return;
  const es = new EventSource('/api/events');
  source = es;
  es.onmessage = (m: MessageEvent<string>) => {
    let data: unknown;
    try {
      data = JSON.parse(m.data);
    } catch {
      return;
    }
    if (typeof data !== 'object' || data === null || typeof (data as { running?: unknown }).running !== 'boolean') return;
    const snap = data as Snapshot;
    liveStore.set({ snap });
    const key = libraryKeyOf(snap);
    if (key !== libraryKey) {
      libraryKey = key;
      void refreshLibrary();
    }
  };
  es.onopen = () => {
    backoff = 0;
    liveStore.set({ connection: 'open' });
  };
  es.onerror = () => {
    liveStore.set({ connection: 'reconnecting' });
    if (es.readyState === EventSource.CLOSED) {
      es.close();
      source = null;
      const pause = PAUSES[Math.min(backoff++, PAUSES.length - 1)]!;
      setTimeout(startLive, pause);
    }
  };
}
