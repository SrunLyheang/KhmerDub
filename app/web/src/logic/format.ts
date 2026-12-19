// Small text helpers. Pure: no DOM, no fetch, no storage.
export const clock = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const about = (sec: number): string => (sec < 5400 ? `about ${Math.max(1, Math.round(sec / 60))} min` : `about ${(sec / 3600).toFixed(1)} h`);
export const size = (b: number): string => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 2 ** 20))} MB`);
export const mb = (n: number): string => `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB`;
export const shortDate = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
export const partNo = (e: { id: string; title: string }): string => String(Number(e.id.replace(/\D/g, '')) || e.title);
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const signed = (n: number, unit: string): string => `${n >= 0 ? '+' : ''}${n}${unit}`;

export const lastLine = (s: string | undefined): string => (s ?? '').split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';

const graphemes = new Intl.Segmenter('km', { granularity: 'grapheme' });
export const firstGrapheme = (s: string): string => [...graphemes.segment(s.trim())][0]?.segment ?? '';
