import type { Episode } from '../../api/types.js';
import { partNo } from '../../logic/format.js';
import { STATUS_WORD } from '../../logic/status.js';
import { Icon, type IconName } from '../../ui/Icon.js';

const ICON: Partial<Record<Episode['status'], IconName>> = { done: 'check', failed: 'alert', cancelled: 'ban', review: 'sub' };

export function PartDots({ videoId, episodes }: { videoId: string; episodes: Episode[] }) {
  return (
    <ul class="partdots" aria-label="Parts">
      {episodes.map((e) => (
        <li key={e.id}>
          <a class={`partdot st-${e.status}`} href={`#movie/${videoId}`} aria-label={`${e.title}, ${STATUS_WORD[e.status].toLowerCase()}`} title={`${e.title}: ${STATUS_WORD[e.status].toLowerCase()}`}>
            <span class="num">{partNo(e)}</span>
            {e.status === 'running' ? <span class="spin" aria-hidden="true" /> : ICON[e.status] ? <Icon name={ICON[e.status]!} size={14} /> : null}
          </a>
        </li>
      ))}
    </ul>
  );
}
