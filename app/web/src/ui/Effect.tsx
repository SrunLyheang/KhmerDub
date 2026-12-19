import type { ComponentChildren } from 'preact';
import { Icon } from './Icon.js';

export function Effect({ children }: { children: ComponentChildren }) {
  return (
    <div class="effect" role="status">
      <span class="effect-label">
        <Icon name="sparkles" size={14} />
        What this does
      </span>
      <p>{children}</p>
    </div>
  );
}
