// The New movie draft: sources (links and files), the video loaded for the preview, and the options being chosen. It
// lives here, not in a component, so it survives moving between views (but not a page reload: files cannot be kept).
import * as api from '../api/client.js';
import { ApiError } from '../api/client.js';
import { uploadFile, type UploadMode } from '../api/upload.js';
import type { LoadResult, Options, Progress, QueueRow, StartResult, LoadProgress } from '../api/types.js';
import { parseLinks, urlFor } from '../logic/links.js';
import { navigate } from '../router.js';
import { dataStore, loadSettings, refreshLibrary } from './data.js';
import { prefs } from './prefs.js';
import { createStore } from './store.js';
import { toast } from './toast.js';

export interface FileRow {
  id: number;
  file: File;
  mode: UploadMode;
  state: 'ready' | 'uploading' | 'loaded' | 'done' | 'error';
  loaded: number;
  total: number;
  note: string;
  videoId?: string;
}

export interface LoadedVideo {
  videoId: string;
  title: string;
  durationSec: number;
  existing: boolean;
  source: { kind: 'link'; id: string } | { kind: 'file'; rowId: number };
}

export type LoadState =
  | { phase: 'idle' }
  | { phase: 'loading'; label: string; id?: string; progress?: LoadProgress | null }
  | { phase: 'uploading'; label: string; loaded: number; total: number }
  | { phase: 'error'; message: string };

export interface Rerun {
  videoId: string;
  title: string;
  durationSec: number;
}

export interface StartError {
  message: string;
  options: boolean;
  source?: string;
}

export interface Draft {
  linksText: string;
  files: FileRow[];
  lastMode: UploadMode;
  loadState: LoadState;
  loaded: LoadedVideo | null;
  options: Options | null;
  startFrom: string;
  rerunOf: Rerun | null;
  testPart: boolean;
  starting: string | null;
  startError: StartError | null;
  look: boolean;
}

export const draftStore = createStore<Draft>({
  linksText: '', files: [], lastMode: 'cut', loadState: { phase: 'idle' }, loaded: null, options: null, startFrom: 'last',
  rerunOf: null, testPart: prefs.testPart(), starting: null, startError: null, look: false,
});

export function ensureDraftOptions(): void {
  const { options } = draftStore.get();
  const settings = dataStore.get().settings;
  if (!options && settings) draftStore.set({ options: structuredClone(settings.options), startFrom: 'last' });
}

export function setOptions(options: Options, startFrom = 'custom'): void {
  draftStore.set({ options, startFrom });
}

export function pickStartFrom(v: string): string | null {
  const { settings, presets } = dataStore.get();
  if (v === 'custom' || !settings) return null;
  if (v === 'last') setOptions(structuredClone(settings.options), 'last');
  else if (v === 'defaults') setOptions(structuredClone(settings.defaults), 'defaults');
  else {
    const p = (presets ?? []).find((x) => `preset:${x.name}` === v);
    if (!p || !('options' in p)) return null;
    setOptions(structuredClone(p.options), v);
  }
  return v === 'last' ? 'Last used' : v === 'defaults' ? 'Defaults' : v.slice(7);
}

export function startFromChoices(startFrom: string): { value: string; label: string; disabled?: boolean }[] {
  const presets = dataStore.get().presets ?? [];
  return [
    { value: 'last', label: 'Last used' },
    ...presets.map((p) => ('options' in p ? { value: `preset:${p.name}`, label: p.name } : { value: `preset:${p.name}`, label: `${p.name} (needs updating)`, disabled: true })),
    { value: 'defaults', label: 'Defaults' },
    ...(startFrom === 'custom' ? [{ value: 'custom', label: 'Changed by hand' }] : []),
  ];
}

export function setTestPart(on: boolean): void {
  prefs.setTestPart(on);
  draftStore.set({ testPart: on });
}

let nextRow = 1;

export function setLinks(text: string): void {
  draftStore.set({ linksText: text, startError: null, look: false });
  failedKey = null;
  reconcile();
}

export function addFiles(list: FileList | File[]): void {
  const d = draftStore.get();
  const rows: FileRow[] = [...list].map((file) => ({ id: nextRow++, file, mode: d.lastMode, state: 'ready', loaded: 0, total: file.size, note: '' }));
  if (rows.length === 0) return;
  draftStore.set({ files: [...d.files, ...rows], startError: null, look: false });
  reconcile();
}

export function removeFile(id: number): void {
  draftStore.set((d) => ({ files: d.files.filter((f) => f.id !== id), look: false }));
  reconcile();
}

export function setMode(id: number, mode: UploadMode): void {
  draftStore.set((d) => ({ lastMode: mode, files: d.files.map((f) => (f.id === id ? { ...f, mode } : f)) }));
}

const patchRow = (id: number, patch: Partial<FileRow>) => draftStore.set((d) => ({ files: d.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));

export function forgetLoaded(): void {
  draftStore.set({ loaded: null, loadState: { phase: 'idle' }, look: false });
}

let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
let again = false;
let failedKey: string | null = null;

const firstLink = () => parseLinks(draftStore.get().linksText).find((l) => l.status === 'ok');

export function reconcile(): void {
  clearTimeout(timer);
  const d = draftStore.get();
  if (d.rerunOf) return;
  const link = firstLink();
  const L = d.loaded;
  if (L && !busy) {
    if (L.source.kind === 'link' && L.source.id !== link?.id) forgetLoaded();
    else if (L.source.kind === 'file' && !d.files.some((f) => f.id === (L.source as { rowId: number }).rowId)) forgetLoaded();
  }
  if (busy) {
    again = true;
    return;
  }
  const now = draftStore.get();
  if (now.loaded || !now.options) {
    if (!link && !now.files.some((f) => f.state === 'ready') && !now.loaded) draftStore.set({ loadState: { phase: 'idle' } });
    return;
  }
  if (link) {
    if (failedKey === `link:${link.id}`) return;
    draftStore.set({ loadState: { phase: 'loading', label: link.text } });
    timer = setTimeout(() => void loadLink(link.id, link.text), 800);
  } else {
    const f = now.files.find((x) => x.state === 'ready');
    if (f && failedKey !== `file:${f.id}`) void loadFile(f.id);
    else if (!f) draftStore.set({ loadState: { phase: 'idle' } });
  }
}

export async function cancelLoad(): Promise<void> {
  await api.cancelLoad();
}

// After a page reload the links box is empty while the server may still be downloading the first link: put that link
// back, so the page waits for the same download (the server joins it) instead of refusing.
export async function resumeServerLoad(): Promise<void> {
  const d = draftStore.get();
  if (d.rerunOf || d.linksText.trim() || d.files.length || d.loaded) return;
  const progress = await api.loadProgress().catch(() => null);
  const url = progress && urlFor(progress.videoId);
  if (url && !draftStore.get().linksText.trim()) setLinks(url);
}

export function retryLoad(): void {
  failedKey = null;
  draftStore.set({ loadState: { phase: 'idle' } });
  reconcile();
}

async function loadLink(id: string, text: string): Promise<void> {
  const options = draftStore.get().options;
  if (!options || busy) return;
  busy = true;
  draftStore.set({ loadState: { phase: 'loading', label: text, id } });
  const poll = setInterval(() => {
    api.loadProgress().then((progress) => {
      const ls = draftStore.get().loadState;
      if (ls.phase === 'loading' && ls.id === id && (!progress || progress.videoId === id)) draftStore.set({ loadState: { ...ls, progress } });
    }, () => undefined);
  }, 1000);
  try {
    const r: LoadResult = await api.load(urlFor(id)!, options);
    if (firstLink()?.id === id) draftStore.set({ loaded: { videoId: r.videoId, title: r.title, durationSec: r.durationSec, existing: !r.loaded, source: { kind: 'link', id } }, loadState: { phase: 'idle' } });
    void refreshLibrary();
  } catch (e) {
    failedKey = `link:${id}`;
    const m = e instanceof Error ? e.message : String(e);
    const message = /cancelled/.test(m) ? 'Loading cancelled.' : /already loading another video/.test(m) ? 'Another video is still loading. Wait for it or cancel it.' : m;
    draftStore.set({ loadState: { phase: 'error', message } });
  } finally {
    clearInterval(poll);
    busy = false;
    settle();
  }
}

async function loadFile(rowId: number): Promise<void> {
  const d = draftStore.get();
  const row = d.files.find((f) => f.id === rowId);
  if (!row || !d.options || busy) return;
  busy = true;
  patchRow(rowId, { state: 'uploading', loaded: 0 });
  draftStore.set({ loadState: { phase: 'uploading', label: row.file.name, loaded: 0, total: row.file.size } });
  try {
    const r = (await uploadFile(row.file, row.mode, d.options, { load: true }, (loaded, total) => {
      patchRow(rowId, { loaded, total });
      draftStore.set({ loadState: { phase: 'uploading', label: row.file.name, loaded, total } });
    })) as LoadResult;
    if (draftStore.get().files.some((f) => f.id === rowId)) {
      patchRow(rowId, { state: r.loaded ? 'loaded' : 'done', videoId: r.videoId, note: r.loaded ? 'loaded: Start uses it' : 'already has a job' });
      draftStore.set({ loaded: { videoId: r.videoId, title: r.title, durationSec: r.durationSec, existing: !r.loaded, source: { kind: 'file', rowId } }, loadState: { phase: 'idle' } });
    }
    void refreshLibrary();
  } catch (e) {
    failedKey = `file:${rowId}`;
    const m = e instanceof Error ? e.message : String(e);
    patchRow(rowId, { state: 'ready', note: `not loaded: ${m}` });
    draftStore.set({ loadState: { phase: 'error', message: m } });
  } finally {
    busy = false;
    settle();
  }
}

function settle(): void {
  if (!again) return;
  again = false;
  reconcile();
}

export function enterRerun(p: Progress): void {
  const options = structuredClone(p.options);
  if (options.subtitles.hide === 'crop') options.subtitles.hide = 'cover';
  draftStore.set({ rerunOf: { videoId: p.videoId, title: p.title, durationSec: p.durationSec }, options, startFrom: 'custom', linksText: '', files: [], loaded: null, loadState: { phase: 'idle' }, startError: null });
  navigate({ name: 'new', step: 'look' });
}

export function leaveRerun(): void {
  const settings = dataStore.get().settings;
  draftStore.set({ rerunOf: null, ...(settings ? { options: structuredClone(settings.options), startFrom: 'last' } : {}) });
}

export async function queueLinks(): Promise<void> {
  const d = draftStore.get();
  const urls = parseLinks(d.linksText).flatMap((l) => (l.status === 'ok' ? [l.text] : []));
  if (!d.options || d.starting || urls.length === 0) return;
  draftStore.set({ starting: 'Queueing…', startError: null });
  try {
    const r = await api.quickQueue(urls, d.options);
    void loadSettings();
    const skipped = r.skipped ? ` ${r.skipped} skipped: already queued, loading or started.` : '';
    toast(r.added === 0 ? (r.skipped ? `Nothing queued.${skipped}` : 'Already in the queue.') : `${r.added} queued: they download now and wait for your strip & crop check.${skipped}`);
    draftStore.set({ linksText: '', loaded: null, loadState: { phase: 'idle' }, starting: null, look: false });
    await refreshLibrary();
    navigate({ name: 'home' });
  } catch (e) {
    draftStore.set({ startError: optionsError(e), starting: null });
  }
}

export function checkLook(row: QueueRow): void {
  const link = row.url ? parseLinks(row.url)[0] : undefined;
  if (!link || link.status !== 'ok' || !row.options) return;
  draftStore.set({
    rerunOf: null, linksText: row.url!, files: [], options: structuredClone(row.options), startFrom: 'custom', startError: null, look: true,
    loaded: { videoId: row.videoId, title: row.title, durationSec: row.durationSec ?? 0, existing: false, source: { kind: 'link', id: link.id } },
    loadState: { phase: 'idle' },
  });
  navigate({ name: 'new', step: 'look' });
}

const optionsError = (e: unknown, source?: string): StartError => {
  const message = e instanceof Error ? e.message : String(e);
  return { message, options: e instanceof ApiError && e.isOptions, ...(source ? { source } : {}) };
};

export async function startAll(): Promise<void> {
  const d = draftStore.get();
  const options = d.options;
  if (!options || d.starting) return;
  draftStore.set({ starting: 'Starting…', startError: null });
  let added = 0;
  let started = false;
  let existing = false;
  let failed = false;
  const links = parseLinks(d.linksText).filter((l) => l.status === 'ok');
  const loadedRows = d.files.filter((f) => f.state === 'loaded');
  const readyRows = d.files.filter((f) => f.state === 'ready');
  const count = (r: StartResult) => {
    if (r.added) added++;
    started ||= r.started;
    existing ||= r.existing;
  };
  try {
    if (d.rerunOf) {
      let r: Awaited<ReturnType<typeof api.rerun>>;
      try {
        r = await api.rerun(d.rerunOf.videoId, options);
      } catch (e) {
        // Same as a refused link below: say why under Start, with the options link when the options were the problem.
        draftStore.set({ startError: optionsError(e) });
        return;
      }
      toast(r.started ? 'Rendering again as a new movie…' : 'Added to the queue as a new movie.');
      draftStore.set({ rerunOf: null, starting: null });
      leaveRerun();
      await refreshLibrary();
      navigate({ name: 'home' });
      return;
    }
    // "Keep in one part" (or a file kept as one) has no Part 1 to check first: never stop after it.
    const testPart = d.testPart && !options.episodes.onePart;
    for (const l of links) {
      try {
        count(await api.start(l.text, options, testPart));
      } catch (e) {
        draftStore.set({ startError: optionsError(e, l.text) });
        failed = true;
        break;
      }
    }
    if (!failed) {
      for (const f of loadedRows) {
        try {
          const r = await api.startLoaded(f.videoId!, options, testPart && f.mode !== 'single');
          count(r);
          patchRow(f.id, { state: 'done', note: r.started ? 'starting' : 'queued' });
        } catch (e) {
          draftStore.set({ startError: optionsError(e, f.file.name) });
          failed = true;
          break;
        }
      }
    }
    if (!failed) {
      let n = 0;
      for (const f of readyRows) {
        n++;
        draftStore.set({ starting: `Uploading ${n} of ${readyRows.length} · 0%` });
        patchRow(f.id, { state: 'uploading', loaded: 0 });
        try {
          const r = (await uploadFile(f.file, f.mode, options, { testPart: testPart && f.mode !== 'single' }, (loaded, total) => {
            patchRow(f.id, { loaded, total });
            draftStore.set({ starting: `Uploading ${n} of ${readyRows.length} · ${Math.floor((100 * loaded) / total)}%` });
          })) as StartResult;
          if (r.existing) patchRow(f.id, { state: 'done', note: 'already has a job: showing it' });
          else patchRow(f.id, { state: 'done', note: r.started ? 'uploaded, starting' : 'uploaded, queued' });
          count(r);
        } catch (e) {
          const err = optionsError(e, f.file.name);
          patchRow(f.id, { state: err.options ? 'ready' : 'error', note: err.options ? 'not uploaded: check the options' : `${err.message}: not uploaded` });
          draftStore.set({ startError: err });
          failed = true;
          break;
        }
      }
    }
  } finally {
    draftStore.set({ starting: null });
  }
  if (failed) return;
  void loadSettings();
  const onlyLink = links.length === 1 && readyRows.length === 0 && loadedRows.length === 0;
  if (onlyLink && existing) toast('This video already has a job: it runs with its original options.');
  else if (added === 0) toast('Already in the queue.');
  else toast(started && added === 1 ? 'Starting…' : `Added ${added} to the queue.`);
  draftStore.set({ linksText: '', files: [], loaded: null, loadState: { phase: 'idle' }, look: false });
  await refreshLibrary();
  navigate({ name: 'home' });
}
