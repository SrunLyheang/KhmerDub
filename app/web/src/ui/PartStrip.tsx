import { MARK_WORD, type PartMark } from '../logic/library.js';
import { partNo } from '../logic/format.js';
import { Icon, type IconName } from './Icon.js';

const ICON: Partial<Record<PartMark, IconName>> = { posted: 'check', scheduled: 'clock', drafted: 'calendar', failed: 'alert', review: 'sub' };

export function PartStrip({ parts }: { parts: { id: string; title: string; mark: PartMark }[] }) {
  if (parts.length === 0) return null;
  return (
    <ul class="partstrip" aria-label="Parts">
      {parts.map((p) => (
        <li key={p.id} class={`ps ps-${p.mark}`} title={`${p.title}: ${MARK_WORD[p.mark].toLowerCase()}`}>
          <span class="num">{partNo(p)}</span>
          {p.mark === 'working' ? <span class="spin" aria-hidden="true" /> : ICON[p.mark] ? <Icon name={ICON[p.mark]!} size={12} /> : null}
          <span class="sr"> {p.title}, {MARK_WORD[p.mark].toLowerCase()}</span>
        </li>
      ))}
    </ul>
  );
}
