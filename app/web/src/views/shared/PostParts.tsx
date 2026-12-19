import type { ComponentChildren } from 'preact';
import type { Platform } from '../../api/types.js';
import { PLATFORM_NAMES, timeOfDay, zoneText } from '../../logic/schedule.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import type { Tone } from '../../logic/status.js';

const MARK: Record<Platform, string> = { tiktok: 'TT', facebook: 'FB', youtube: 'YT' };

export function PlatformCard({ platform, on, onToggle, account, note, summary, summaryTone = 'muted', disabled, children }: {
  platform: Platform;
  on: boolean;
  onToggle: () => void;
  account: string;
  note?: ComponentChildren;
  summary: string;
  summaryTone?: Tone;
  disabled?: boolean;
  children?: ComponentChildren;
}) {
  return (
    <section class={`platcard${on ? ' is-on' : ''}`} aria-label={PLATFORM_NAMES[platform]}>
      <label class="platcard-hd">
        <input type="checkbox" checked={on} disabled={disabled} onChange={onToggle} />
        <span class={`platcard-mark is-${platform}`} aria-hidden="true">{MARK[platform]}</span>
        <span class="platcard-name">
          <b>{PLATFORM_NAMES[platform]}</b>
          <span class="hint">{account}{note}</span>
        </span>
        <Pill tone={on ? summaryTone : 'muted'}>{on ? summary : 'Not ticked'}</Pill>
      </label>
      {on && children && <div class="platcard-bd">{children}</div>}
    </section>
  );
}

export type Check = { ok: boolean; text: ComponentChildren; link?: { href: string; label: string } };

// "Before it goes": what posting will use, each line ticked or a warning with its link. A warning never blocks
// posting.
export function BeforeItGoes({ items }: { items: Check[] }) {
  return (
    <section class="card postcheck" aria-labelledby="postcheck-h">
      <p class="mono-label" id="postcheck-h">Before it goes</p>
      <ul>
        {items.map((c, i) => (
          <li key={i} class={c.ok ? 'is-ok' : 'is-warn'}>
            <Icon name={c.ok ? 'check' : 'alert'} size={16} />
            <span>
              {c.text}
              {c.link && <> <a class="link" href={c.link.href}>{c.link.label}</a></>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BestTimeChips({ id, times, from, value, onPick }: { id: string; times: number[]; from: Platform[]; value: string; onPick: (hhmm: string) => void }) {
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return (
    <div class="field" role="group" aria-labelledby={`${id}-l`}>
      <span class="label" id={`${id}-l`}>Best times</span>
      <div class="chips">
        {times.map((m) => (
          <button key={m} type="button" class="chip mono" aria-pressed={value === hhmm(m)} onClick={() => onPick(hhmm(m))}>{timeOfDay(m)}</button>
        ))}
      </div>
      <p class="hint">
        {from.length ? `From your ${from.map((p) => PLATFORM_NAMES[p]).join(' and ')} results.` : 'A rule of thumb until your results show a pattern (Best times on Schedule).'} {zoneText()}.
      </p>
    </div>
  );
}
