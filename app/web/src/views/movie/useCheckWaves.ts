import { useEffect, useState } from 'preact/hooks';
import { checkAudioUrl } from '../../api/client.js';
import { wavePeaks } from '../../logic/wavePeaks.js';

export type Wave = Float32Array | null | undefined;
export type Track = 'zh' | 'bg';

// Decoded at a low rate: the wave needs loudness, not quality, and a 2 h part at 44.1 kHz would be gigabytes of
// samples. A browser that refuses a rate tries the next one.
const RATES = [3000, 8000, 22050, 44100];

async function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  let last: unknown;
  for (const rate of RATES) {
    try {
      return await new OfflineAudioContext(1, 1, rate).decodeAudioData(data.slice(0));
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function loadWave(videoId: string, ep: string, track: Track, signal: AbortSignal): Promise<Float32Array | null> {
  const r = await fetch(checkAudioUrl(videoId, ep, track), { signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${track}: HTTP ${r.status}`);
  const buf = await decode(await r.arrayBuffer());
  return wavePeaks(Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)), buf.sampleRate);
}

export function useCheckWaves(videoId: string, ep: string): Record<Track, Wave> {
  const [waves, setWaves] = useState<Record<Track, Wave>>({ zh: undefined, bg: undefined });
  useEffect(() => {
    const ac = new AbortController();
    setWaves({ zh: undefined, bg: undefined });
    for (const track of ['zh', 'bg'] as const) {
      loadWave(videoId, ep, track, ac.signal)
        .then((w) => !ac.signal.aborted && setWaves((s) => ({ ...s, [track]: w })))
        .catch((e: Error) => {
          if (ac.signal.aborted) return;
          console.error(`check wave ${track}: ${e.message}`);
          setWaves((s) => ({ ...s, [track]: null }));
        });
    }
    return () => ac.abort();
  }, [videoId, ep]);
  return waves;
}
