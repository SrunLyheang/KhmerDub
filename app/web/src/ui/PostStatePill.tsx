import type { PostState } from '../api/types.js';
import { STATE_TONE, STATE_WORD } from '../logic/schedule.js';
import type { IconName } from './Icon.js';
import { Pill } from './Pill.js';

const ICON: Partial<Record<PostState, IconName>> = { scheduled: 'clock', posted: 'check', failed: 'alert', hold: 'clock' };

export function PostStatePill({ state }: { state: PostState }) {
  return (
    <Pill tone={STATE_TONE[state]} {...(ICON[state] ? { icon: ICON[state] } : {})} spinner={state === 'sending'}>
      {STATE_WORD[state]}
    </Pill>
  );
}
