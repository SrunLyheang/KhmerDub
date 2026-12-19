import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { toast } from './toast.js';

export interface Action<A extends unknown[]> {
  run: (...args: A) => Promise<void>;
  busy: boolean;
  error: string;
  clearError: () => void;
}

export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<string | void | undefined>): Action<A> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(fn);
  latest.current = fn;
  const inflight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  const run = useCallback(async (...args: A) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError('');
    try {
      const msg = await latest.current(...args);
      if (typeof msg === 'string' && msg) toast(msg);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);
  return { run, busy, error, clearError: () => setError('') };
}
