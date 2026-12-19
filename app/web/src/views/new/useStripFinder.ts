import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Options } from '../../api/types.js';
import { bandFromCrop, bandToCrop } from '../../logic/options.js';
import { draftStore } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';

export interface Found {
  top: number;
  height: number;
}

export type FindState =
  | { phase: 'idle' }
  | { phase: 'looking' }
  | { phase: 'found'; frames: number }
  | { phase: 'failed'; message: string };

// Movies whose strip was found or moved by hand: choosing Blur/Cover never moves it again. Find again always does.
const settled = new Set<string>();
const searched = new Set<string>();
export const markStripTouched = (videoId: string | undefined) => void (videoId && settled.add(videoId));
const manualStrength = new Set<string>();
type Measured = { id: string; key: string; strength: number; tooStrong: boolean };
const bandKey = (b: { top: number; height: number }) => `${b.top}:${b.height}`;
const stripKey = (b: { top: number; height: number }, crop: Options['subtitles']['crop']) => `${bandKey(b)}|${crop ? `${crop.x},${crop.y},${crop.w},${crop.h}` : ''}`;

const round = (n: number) => Math.round(n * 100) / 100;
const hides = (h: Options['subtitles']['hide']) => h === 'blur' || h === 'cover';

export function useStripFinder(movie: { videoId: string } | null, options: Options, onChange: (o: Options) => void, autoOnLoad: boolean) {
  const [state, setState] = useState<FindState>({ phase: 'idle' });
  const [offer, setOffer] = useState<Found | null>(null);
  const id = movie?.videoId;
  const latest = useRef({ options, onChange, id });
  latest.current = { options, onChange, id };
  const running = useRef(false);
  const measured = useRef<Measured | null>(null);
  const [tooStrong, setTooStrong] = useState(false);
  const [manual, setManual] = useState(false);

  function apply(m: Measured, o: Options): Options {
    setTooStrong(m.tooStrong);
    if (o.subtitles.hide !== 'blur' || manualStrength.has(m.id) || o.subtitles.blurStrength === m.strength) return o;
    const next = structuredClone(o);
    next.subtitles.blurStrength = m.strength;
    return next;
  }

  async function freshPicture(videoId: string): Promise<Options> {
    const pic = await api.findPicture(videoId).catch(() => null);
    const next = structuredClone(latest.current.options);
    const old = next.subtitles.crop;
    if (!old) return next;
    next.subtitles.band = bandFromCrop(next.subtitles.band, old);
    delete next.subtitles.crop;
    if (pic?.ok) {
      next.subtitles.crop = pic.crop;
      next.subtitles.band = bandToCrop(next.subtitles.band, pic.crop) ?? next.subtitles.band;
    } else toast('No picture found on this movie, so it is not cut. Turn Black bars on again to retry.');
    latest.current.onChange(next);
    return next;
  }

  async function run(videoId: string, offerWhenOff: boolean, newMovie = false): Promise<void> {
    if (running.current) return;
    running.current = true;
    setState({ phase: 'looking' });
    setOffer(null);
    let opts = latest.current.options;
    if (newMovie && opts.subtitles.crop) {
      opts = await freshPicture(videoId);
      if (latest.current.id !== videoId) return void ((running.current = false), setState({ phase: 'idle' }));
    }
    const from = bandKey(opts.subtitles.band);
    const crop = opts.subtitles.crop;
    try {
      const r = await api.findText(videoId, crop);
      if (latest.current.id !== videoId) return setState({ phase: 'idle' });
      if (!r.ok) {
        const cur = latest.current.options;
        if (r.outside && hides(cur.subtitles.hide) && bandKey(cur.subtitles.band) === from) {
          const next = structuredClone(cur);
          next.subtitles.hide = 'none';
          latest.current.onChange(next);
        }
        return setState({ phase: 'failed', message: r.outside && hides(cur.subtitles.hide) ? 'The Chinese text is outside the picture box, so hiding is off.' : r.error });
      }
      if (bandKey(latest.current.options.subtitles.band) !== from) return setState({ phase: 'idle' });
      settled.add(videoId);
      const band = { top: round(r.band.top), height: round(r.band.height) };
      const m = r.blurStrength === undefined ? null : { id: videoId, key: stripKey(band, crop), strength: r.blurStrength, tooStrong: !!r.tooStrong };
      if (m) measured.current = m;
      const cur = latest.current.options;
      if (offerWhenOff && !hides(cur.subtitles.hide)) setOffer(band);
      else {
        const next = structuredClone(cur);
        next.subtitles.band = band;
        latest.current.onChange(m ? apply(m, next) : next);
      }
      setState({ phase: 'found', frames: r.frames });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setState({ phase: 'failed', message: /already looking/.test(m) ? 'Already looking: wait a moment.' : m });
    } finally {
      running.current = false;
    }
  }

  useEffect(() => {
    setState({ phase: 'idle' });
    setOffer(null);
    if (id && autoOnLoad && !searched.has(id) && !settled.has(id)) {
      searched.add(id);
      void run(id, true, true);
    }
    // A different movie starts over eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // A preset (or Last used / Defaults) brings its own saved strip: look again so it lands on this movie's text.
  // 'custom' is every hand edit, so it never counts.
  const startFrom = useStore(draftStore, (s) => s.startFrom);
  const lastStart = useRef(startFrom);
  useEffect(() => {
    const changed = lastStart.current !== startFrom;
    lastStart.current = startFrom;
    if (id && autoOnLoad && changed && startFrom !== 'custom') void run(id, true);
    // Only a change of the starting point eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startFrom]);

  const hide = options.subtitles.hide;
  const was = useRef(hide);
  useEffect(() => {
    if (id && hides(hide) && !hides(was.current) && !settled.has(id)) void run(id, false);
    was.current = hide;
    // Only a change of the hide choice eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hide]);

  async function measure(videoId: string, band: { top: number; height: number }): Promise<void> {
    try {
      const crop = latest.current.options.subtitles.crop;
      const r = await api.blurStrength(videoId, band, crop);
      const fresh = { id: videoId, key: stripKey(band, crop), strength: r.blurStrength, tooStrong: r.tooStrong };
      measured.current = fresh;
      const cur = latest.current.options;
      if (stripKey(cur.subtitles.band, cur.subtitles.crop) === fresh.key) latest.current.onChange(apply(fresh, cur));
    } catch {
    }
  }

  // Choosing Blur or moving the strip measures the strength again, 400 ms after the last change. Only on a change,
  // never on opening: a job's own options must not change just by looking at them.
  const key = `${hide}|${id}|${stripKey(options.subtitles.band, options.subtitles.crop)}`;
  const seen = useRef(key);
  useEffect(() => {
    setManual(!!id && manualStrength.has(id));
    if (seen.current === key) return;
    seen.current = key;
    if (!id || hide !== 'blur' || manualStrength.has(id) || running.current) return;
    const band = options.subtitles.band;
    const m = measured.current;
    if (m && m.id === id && m.key === stripKey(band, options.subtitles.crop)) return void latest.current.onChange(apply(m, latest.current.options));
    const t = setTimeout(() => void measure(id, band), 400);
    return () => clearTimeout(t);
    // The key lists everything the strength depends on eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return {
    state,
    tooStrong: hide === 'blur' && tooStrong,
    manualStrength: manual,
    strengthTouched: () => void (id && (manualStrength.add(id), setManual(true))),
    autoStrength: () => {
      if (!id) return;
      manualStrength.delete(id);
      setManual(false);
      void measure(id, options.subtitles.band);
    },
    offer,
    clearOffer: () => setOffer(null),
    again: () => void (id && run(id, false)),
    touched: () => markStripTouched(id),
    finding: state.phase === 'looking',
  };
}

export type StripFinder = ReturnType<typeof useStripFinder>;
