import { useEffect, useReducer, useRef } from 'preact/hooks';

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  subscribe(fn: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...p };
      for (const fn of [...subs]) fn();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

export function useStore<T, S>(store: Store<T>, select: (s: T) => S, equal: (a: S, b: S) => boolean = Object.is): S {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const latest = useRef({ select, equal });
  latest.current = { select, equal };
  const last = useRef<{ value: S } | null>(null);
  const next = select(store.get());
  if (!last.current || !equal(last.current.value, next)) last.current = { value: next };
  useEffect(() => {
    const check = () => {
      const n = latest.current.select(store.get());
      if (!last.current || !latest.current.equal(last.current.value, n)) force(0);
    };
    check();
    return store.subscribe(check);
  }, [store]);
  return last.current.value;
}
