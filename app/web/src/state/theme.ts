// The colour theme, as in AI Fundamentals: light or dark, chosen with the switch in the top bar and kept in this
// browser only. With no choice saved the page follows the computer (styles/tokens.css). index.html applies a saved
// choice before the first paint, so the page never flashes the wrong theme.
import { createStore } from './store.js';

export type Theme = 'light' | 'dark';
const KEY = 'mt-theme';

function saved(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

const system = (): Theme => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
export const shownTheme = (): Theme => saved() ?? system();

export const themeStore = createStore<{ theme: Theme }>({ theme: shownTheme() });

const tint = () => document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--surface').trim());

export function applyTheme(): void {
  const choice = saved();
  if (choice) document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  themeStore.set({ theme: shownTheme() });
  tint();
}

export function setTheme(t: Theme): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
  }
  document.documentElement.dataset.theme = t;
  themeStore.set({ theme: t });
  tint();
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (!saved()) applyTheme();
});
