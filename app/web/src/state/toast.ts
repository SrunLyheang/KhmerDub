import { createStore } from './store.js';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
  actionHref?: string;
  actionLabel?: string;
}

export const toastStore = createStore<{ toasts: Toast[] }>({ toasts: [] });
let nextId = 1;

export function dismissToast(id: number): void {
  toastStore.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function toast(text: string, opts: { kind?: Toast['kind']; actionHref?: string; actionLabel?: string } = {}): void {
  const id = nextId++;
  toastStore.set((s) => ({ toasts: [...s.toasts, { id, text, kind: opts.kind ?? 'info', ...(opts.actionHref ? { actionHref: opts.actionHref } : {}), ...(opts.actionLabel ? { actionLabel: opts.actionLabel } : {}) }].slice(-3) }));
  setTimeout(() => dismissToast(id), 6000);
}
