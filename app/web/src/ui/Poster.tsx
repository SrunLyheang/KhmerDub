import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { thumbUrl } from '../api/client.js';
import { firstGrapheme } from '../logic/format.js';
import { Icon } from './Icon.js';

export function Poster({ videoId, title, size, children }: { videoId: string; title: string; size: 'card' | 'row' | 'hero'; children?: ComponentChildren }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [videoId]);
  return (
    <div class={`poster poster-${size}`}>
      {failed ? (
        <div class="poster-ph" aria-hidden="true">
          <Icon name="film" size={size === 'row' ? 16 : 24} />
          <span lang={/[ក-៿]/.test(title) ? 'km' : undefined}>{firstGrapheme(title)}</span>
        </div>
      ) : (
        <img src={thumbUrl(videoId)} alt="" loading="lazy" onError={() => setFailed(true)} />
      )}
      {children}
    </div>
  );
}
