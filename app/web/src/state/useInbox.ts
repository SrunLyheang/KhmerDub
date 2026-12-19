import { useMemo } from 'preact/hooks';
import { needsYou, type InboxItem } from '../logic/inbox.js';
import { dataStore } from './data.js';
import { liveStore } from './live.js';
import { useStore } from './store.js';

export function useInbox(): InboxItem[] {
  const history = useStore(dataStore, (s) => s.history);
  const snap = useStore(liveStore, (s) => s.snap);
  return useMemo(() => needsYou(history, snap), [history, snap]);
}
