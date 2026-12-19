import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { templateSampleUrl } from '../../api/client.js';

// The picture on a Look tile: Khmer (or English) drawn by libass on the server. The plain CSS drawing shows until it
// has loaded, and stays if it can't. The label next to it carries the name, so the image has no alt text.
export function SampleArt({ id, lang, fallback }: { id: string; lang: 'km' | 'en'; fallback?: ComponentChildren }) {
  const src = templateSampleUrl(id, lang);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => setState('loading'), [src]);
  return (
    <span class="sample">
      {state !== 'ready' && fallback}
      {state !== 'failed' && <img class={state === 'ready' ? undefined : 'is-loading'} src={src} alt="" width={360} height={120} decoding="async" onLoad={() => setState('ready')} onError={() => setState('failed')} />}
    </span>
  );
}
