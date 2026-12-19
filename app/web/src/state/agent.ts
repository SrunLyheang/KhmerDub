import * as api from '../api/client.js';
import type { AgentTurn } from '../api/types.js';
import { createStore } from './store.js';
import { loadSchedule } from './schedule.js';

export const agentStore = createStore<{ open: boolean; turns: AgentTurn[]; ready: boolean; loaded: boolean; sending: string | null; error: string }>({
  open: false, turns: [], ready: true, loaded: false, sending: null, error: '',
});

export async function loadAgent(): Promise<void> {
  try {
    const v = await api.getAgent();
    agentStore.set({ turns: v.turns, ready: v.ready, loaded: true, error: '' });
  } catch (e) {
    agentStore.set({ loaded: true, error: (e as Error).message });
  }
}

export function toggleAgent(open = !agentStore.get().open): void {
  agentStore.set({ open });
  if (open && !agentStore.get().loaded) void loadAgent();
}

export async function sendToAgent(message: string): Promise<string> {
  const text = message.trim();
  if (!text || agentStore.get().sending) return message;
  agentStore.set({ sending: text, error: '' });
  try {
    const v = await api.sendAgent(text);
    agentStore.set({ turns: v.turns, ready: v.ready, sending: null });
    if (v.turns.at(-1)?.done?.some((d) => d.ok)) void loadSchedule();
    return '';
  } catch (e) {
    agentStore.set({ sending: null, error: (e as Error).message });
    return text;
  }
}

export async function clearAgent(): Promise<void> {
  const v = await api.clearAgent();
  agentStore.set({ turns: v.turns, ready: v.ready, error: '' });
}
