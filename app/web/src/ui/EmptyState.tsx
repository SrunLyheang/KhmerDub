import type { ComponentChildren } from 'preact';
import { Icon, type IconName } from './Icon.js';

export function EmptyState({ text, action, icon = 'film' }: { text: ComponentChildren; action?: ComponentChildren; icon?: IconName }) {
  return (
    <div class="empty">
      <Icon name={icon} size={24} />
      <p>{text}</p>
      {action}
    </div>
  );
}
