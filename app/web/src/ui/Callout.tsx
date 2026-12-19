import type { ComponentChildren } from 'preact';
import { Icon } from './Icon.js';

// Warnings are amber, not red: red is for things that failed.
export function Callout({ tone = 'info', title, children, actions }: { tone?: 'info' | 'warn' | 'error'; title?: string; children?: ComponentChildren; actions?: ComponentChildren }) {
  return (
    <div class={`callout tone-${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <Icon name={tone === 'info' ? 'eye' : 'alert'} size={18} />
      <div class="callout-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
        {actions && <div class="callout-actions">{actions}</div>}
      </div>
    </div>
  );
}
