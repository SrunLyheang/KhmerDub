import { encodeVideo } from '../media/encoder.js';
import { settings } from '../core/config.js';

// A hand-cut copy of a finished part, from `start` to `end` seconds. Re-encoded, so it starts on the exact frame. The
// original is never touched; the copy is written beside it as <ep>_cut.mp4.

export const MIN_CUT_SEC = 1;
const FADE_IN_SEC = 0.1;
const FADE_OUT_SEC = 0.3;

export function badRange(start: unknown, end: unknown, durationSec: number): string | null {
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) return 'start and end must be numbers of seconds';
  if (start < 0 || end > durationSec + 0.05) return `the cut must stay inside the video (0 to ${durationSec.toFixed(1)} s)`;
  if (end - start < MIN_CUT_SEC) return `keep at least ${MIN_CUT_SEC} second`;
  if (start === 0 && end >= durationSec - 0.05) return 'that is the whole video: move a handle first';
  return null;
}

// Ss before -i: still frame-exact because the video is re-encoded, and the audio filter then sees time starting at 0.
// With -ss after -i the fade-out time (len - 0.3) was compared with the original timeline, so any cut starting later
// than its own length came out fully faded: silent. `vf` a video filter for the cut, e.g. the clip's hook text.
// Without it the arguments are as before. only the inputs and filters; encodeVideo adds the codec, the 160k audio and
// the.part file.
export const cutArgs = (src: string, start: number, end: number, vf?: string): string[] => {
  const len = end - start;
  return [
    '-ss', start.toFixed(3), '-i', src, '-t', len.toFixed(3), ...(vf ? ['-vf', vf] : []),
    '-af', `afade=t=in:st=0:d=${FADE_IN_SEC},afade=t=out:st=${Math.max(0, len - FADE_OUT_SEC).toFixed(3)}:d=${FADE_OUT_SEC}`,
  ];
};

export const cutVideo = (src: string, out: string, start: number, end: number, vf?: string, cwd?: string): Promise<void> =>
  encodeVideo(out, cutArgs(src, start, end, vf), { what: 'cut', quality: settings.burnQuality, audio: '160k', cwd });
