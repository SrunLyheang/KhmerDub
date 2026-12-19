import { MARK_WORD, type PartMark } from '../logic/library.js';
import type { Tone } from '../logic/status.js';
import type { IconName } from './Icon.js';
import { Pill } from './Pill.js';

const TONE: Record<PartMark, Tone> = { posted: 'success', scheduled: 'accent', drafted: 'muted', ready: 'warn', failed: 'error', working: 'accent', waiting: 'muted', review: 'warn' };
const ICON: Partial<Record<PartMark, IconName>> = { posted: 'check', scheduled: 'clock', drafted: 'calendar', failed: 'alert', review: 'sub' };

export function PartMarkPill({ mark, when, failedWhat, what }: { mark: PartMark; when?: string; failedWhat?: string; what?: string | undefined }) {
  const word = what ?? (mark === 'failed' && failedWhat ? failedWhat : MARK_WORD[mark]);
  return (
    <Pill tone={TONE[mark]} {...(ICON[mark] ? { icon: ICON[mark] } : {})} spinner={mark === 'working'}>
      {word}
      {when ? ` · ${when}` : ''}
    </Pill>
  );
}
