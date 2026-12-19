const get = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string | null): void => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
  }
};

export type DownloadFile = 'video' | 'voice' | 'srt';

export const SPEEDS = ['0.50', '0.75', '0.80', '0.90', '1', '1.10', '1.20', '1.25', '1.30', '1.50', '2.00'] as const;

export const prefs = {
  speed: (): string => {
    const v = get('speed');
    return v !== null && (v === '1' || /^\d\.\d{2}$/.test(v)) ? v : '1';
  },
  setSpeed: (v: string) => set('speed', v),
  testPart: (): boolean => get('testPart') !== '0',
  setTestPart: (on: boolean) => set('testPart', on ? '1' : '0'),
  libraryView: (): string | null => get('libraryView'),
  setLibraryView: (v: 'grid' | 'list') => set('libraryView', v),
  lookBox: (): string | null => get('lookBox'),
  setLookBox: (id: string | null) => set('lookBox', id),
  adv: (group: string): boolean => get(`adv:${group}`) === '1',
  setAdv: (group: string, open: boolean) => set(`adv:${group}`, open ? '1' : '0'),
  draft: (videoId: string, ep: string): string[] | null => {
    try {
      const d: unknown = JSON.parse(get(`rv:${videoId}/${ep}`) ?? 'null');
      return Array.isArray(d) && d.every((x) => typeof x === 'string') ? (d as string[]) : null;
    } catch {
      return null;
    }
  },
  setDraft: (videoId: string, ep: string, km: string[]) => set(`rv:${videoId}/${ep}`, JSON.stringify(km)),
  clearDraft: (videoId: string, ep: string) => set(`rv:${videoId}/${ep}`, null),
  editorDraft: (videoId: string, ep: string): { at: string; doc: unknown } | null => {
    try {
      const d = JSON.parse(get(`pe:${videoId}/${ep}`) ?? 'null') as { at?: unknown; doc?: unknown } | null;
      return d && typeof d.at === 'string' && typeof d.doc === 'object' && d.doc !== null ? { at: d.at, doc: d.doc } : null;
    } catch {
      return null;
    }
  },
  setEditorDraft: (videoId: string, ep: string, doc: unknown | null) => set(`pe:${videoId}/${ep}`, doc === null ? null : JSON.stringify({ at: new Date().toISOString(), doc })),
  analytics: (key: string): unknown => {
    try {
      return JSON.parse(get(key) ?? '{}');
    } catch {
      return {};
    }
  },
  setAnalytics: (key: string, v: unknown) => set(key, JSON.stringify(v)),
  snap: (): boolean => get('editorSnap') !== '0',
  setSnap: (on: boolean) => set('editorSnap', on ? '1' : '0'),
  downloadFile: (): DownloadFile => {
    const v = get('dlFile');
    return v === 'voice' || v === 'srt' ? v : 'video';
  },
  setDownloadFile: (v: DownloadFile) => set('dlFile', v),
  downloadMusic: (): boolean => get('dlMusic') !== '0',
  setDownloadMusic: (on: boolean) => set('dlMusic', on ? '1' : '0'),
};
