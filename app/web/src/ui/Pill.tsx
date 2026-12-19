import type { ComponentChildren } from 'preact';
import type { Tone } from '../logic/status.js';
import { Icon, type IconName } from './Icon.js';

// Always a word. Done, Failed and Needs-you also carry an icon, so colour is never the only signal.
export function Pill({ tone = 'muted', icon, spinner, children, class: cls }: { tone?: Tone; icon?: IconName; spinner?: boolean; children: ComponentChildren; class?: string }) {
  return (
    <span class={`pill tone-${tone} ${cls ?? ''}`.trim()}>
      {spinner && <span class="spin" aria-hidden="true" />}
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

export const pillIcon = (tone: Tone, word: string): IconName | undefined =>
  tone === 'success' ? 'check' : tone === 'error' ? 'alert' : tone === 'warn' ? 'alert' : word === 'Skipped' ? 'ban' : undefined;

export function StatusPill({ status }: { status: [string, Tone] }) {
  const [word, tone] = status;
  return (
    <Pill tone={tone} icon={pillIcon(tone, word)} spinner={word === 'Running'}>
      {word}
    </Pill>
  );
}
