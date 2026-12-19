// The check editor's sound lanes (Chinese voice, Background). The browser decodes the small check-*.m4a once, keeps
// one loudness peak per 1/PEAKS_PER_SEC s, and each redraw (zoom, pan) takes the loudest peak under each pixel. Pure,
// so it is tested without a browser.

export const PEAKS_PER_SEC = 50;

export function wavePeaks(channels: readonly Float32Array[], sampleRate: number, perSec = PEAKS_PER_SEC): Float32Array {
  const n = channels[0]?.length ?? 0;
  const step = sampleRate / perSec;
  const out = new Float32Array(step > 0 ? Math.ceil(n / step) : 0);
  for (let k = 0; k < out.length; k++) {
    const a = Math.floor(k * step);
    const b = Math.min(n, Math.floor((k + 1) * step));
    let m = 0;
    for (const ch of channels) {
      for (let i = a; i < b; i++) {
        const v = Math.abs(ch[i]!);
        if (v > m) m = v;
      }
    }
    out[k] = m;
  }
  return out;
}

export function peaksInView(peaks: Float32Array, fromMs: number, toMs: number, columns: number, perSec = PEAKS_PER_SEC): Float32Array {
  const out = new Float32Array(Math.max(0, columns));
  const span = toMs - fromMs;
  if (span <= 0) return out;
  const at = (ms: number) => (ms / 1000) * perSec;
  for (let c = 0; c < out.length; c++) {
    const a = Math.max(0, Math.floor(at(fromMs + (c * span) / columns)));
    const b = Math.min(peaks.length, Math.max(a + 1, Math.ceil(at(fromMs + ((c + 1) * span) / columns))));
    let m = 0;
    for (let k = a; k < b; k++) if (peaks[k]! > m) m = peaks[k]!;
    out[c] = m;
  }
  return out;
}

// The loudest peak of the whole track, so a quiet separated track still fills its lane (never 0: no divide by zero).
export function peakMax(peaks: Float32Array): number {
  let m = 0;
  for (const v of peaks) if (v > m) m = v;
  return m || 1;
}
