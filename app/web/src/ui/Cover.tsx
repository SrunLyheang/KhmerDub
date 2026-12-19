import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { coverUrl, thumbUrl } from '../api/client.js';
import { Icon } from './Icon.js';

// A part's picture: its numbered cover when its movie has one, else the movie's picture; the film icon shows behind
// it and stays when there is none. children: what lies over the picture (a time, a state, a length). One component
// for the week's cards, the parts list and the editor, instead of one copy each. coverAt null: the movie is deleted,
// so no picture is asked for (it was a 404 per old post when browsing past weeks); the film icon shows.
export function Cover({ videoId, ep, coverAt, size = 20, class: cls, children }: { videoId: string; ep: string; coverAt?: string | null | undefined; size?: number; class?: string; children?: ComponentChildren }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [videoId, ep, coverAt]);
  return (
    <span class={`cover ${cls ?? ''}`.trim()}>
      <Icon name="film" size={size} />
      {!failed && coverAt !== null && <img src={coverAt && ep !== 'full' ? coverUrl(videoId, ep, coverAt) : thumbUrl(videoId)} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />}
      {children}
    </span>
  );
}
