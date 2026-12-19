import { useEffect, useMemo } from 'preact/hooks';
import * as api from '../api/client.js';
import { failedPostKeys } from '../logic/library.js';
import { partPlans, type PartPlan } from '../logic/posted.js';
import type { ScheduleData } from '../api/types.js';
import { createStore, useStore } from './store.js';

export const REFRESH_MS = 30_000;
export const BUSY_MS = 4_000;

export const scheduleStore = createStore<{ data: ScheduleData | null; error: string }>({ data: null, error: '' });

export const applySchedule = (data: ScheduleData): void => scheduleStore.set({ data, error: '' });

export async function loadSchedule(): Promise<void> {
  try {
    applySchedule(await api.getSchedule());
  } catch (e) {
    scheduleStore.set({ error: (e as Error).message });
  }
}

export const busy = (d: ScheduleData | null): boolean => !!d?.plan.posts.some((p) => p.state === 'sending' || p.results.some((r) => r.status === 'posting' || r.status === 'processing'));

export function useScheduleRefresh(): void {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    let alive = true;
    const tick = async () => {
      await loadSchedule();
      if (alive) t = setTimeout(tick, busy(scheduleStore.get().data) ? BUSY_MS : REFRESH_MS);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, []);
}

// The same, plus the parts whose only post failed: the Library marks those so a failure is never missed.
export function usePartMarks(): { plans: Map<string, PartPlan>; failedPosts: Set<string> } {
  useScheduleRefresh();
  const posts = useStore(scheduleStore, (s) => s.data?.plan.posts);
  return useMemo(() => {
    const plans = partPlans(posts ?? []);
    return { plans, failedPosts: failedPostKeys(posts ?? [], plans) };
  }, [posts]);
}
