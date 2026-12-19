import * as api from '../api/client.js';
import type { Disk, HistoryJob, Keys, Models, SavedPreset, Settings, UiSettings } from '../api/types.js';
import { createStore } from './store.js';

export interface DataState {
  settings: Settings | null;
  presets: SavedPreset[] | null;
  ui: UiSettings | null;
  keys: Keys | null;
  models: Models | null;
  history: HistoryJob[];
  loadedJobs: HistoryJob[]; // Loaded for a preview, never started: listed only under Settings → Disk space
  historyReady: boolean;
  disk: Disk | null;
  glossary: string | null;
  glossaryError: string;
}

export const dataStore = createStore<DataState>({
  settings: null, presets: null, ui: null, keys: null, models: null,
  history: [], loadedJobs: [], historyReady: false, disk: null, glossary: null, glossaryError: '',
});

// Each loader is best effort: a section that fails to load just stays empty, and the next refresh tries again.
const quiet = <T>(p: Promise<T>, then: (v: T) => void): Promise<void> => p.then(then, () => {});

export const loadSettings = () => quiet(api.getSettings(), (settings) => dataStore.set({ settings }));
export const loadPresets = () => quiet(api.getPresets(), (presets) => dataStore.set({ presets }));
export const loadUi = () => quiet(api.getUi(), (ui) => dataStore.set({ ui }));
export const loadKeys = () => quiet(api.getKeys(), (keys) => dataStore.set({ keys }));
export const loadModels = () => quiet(api.getModels(), (models) => dataStore.set({ models }));
export const loadGlossary = () =>
  api.getGlossary().then(
    (glossary) => dataStore.set({ glossary, glossaryError: '' }),
    (e: Error) => dataStore.set({ glossaryError: e.message }),
  );

let refreshing = false;
let again = false;
export async function refreshLibrary(): Promise<void> {
  if (refreshing) {
    again = true;
    return;
  }
  refreshing = true;
  try {
    do {
      again = false;
      await Promise.all([
        quiet(api.getHistory(), (jobs) => dataStore.set({ history: jobs.filter((j) => !j.loaded), loadedJobs: jobs.filter((j) => j.loaded), historyReady: true })),
        quiet(api.getDisk(), (disk) => dataStore.set({ disk })),
      ]);
    } while (again);
  } finally {
    refreshing = false;
  }
}

export function loadAll(): void {
  void loadSettings();
  void loadPresets();
  void loadUi();
  void loadKeys();
  void loadModels();
  void refreshLibrary();
  window.addEventListener('focus', () => void refreshLibrary());
}
