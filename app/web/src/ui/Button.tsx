import type { ComponentChildren } from 'preact';
import { Icon, type IconName } from './Icon.js';

export interface ButtonProps {
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'link';
  size?: 'sm' | 'big';
  icon?: IconName;
  busy?: boolean;
  busyLabel?: string;
  children?: ComponentChildren;
  onClick?: (e: MouseEvent) => void;
  href?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  softDisabled?: boolean; // Looks disabled and says so to screen readers, but a click still runs (to explain why)
  type?: 'button' | 'submit';
  ariaPressed?: boolean;
  ariaExpanded?: boolean;
  focusKey?: string;
  class?: string;
  download?: string;
  target?: string;
  describedBy?: string;
  onKeyDown?: (e: KeyboardEvent) => void;
  buttonRef?: (el: HTMLElement | null) => void;
}

export function Button(p: ButtonProps) {
  const iconOnly = p.children === undefined || p.children === '';
  const cls = ['btn', p.kind ?? 'secondary', p.size ?? '', iconOnly ? 'icon-only' : '', p.softDisabled ? 'soft-disabled' : '', p.class ?? ''].filter(Boolean).join(' ');
  const content = p.busy ? (
    <>
      <span class="spin" aria-hidden="true" />
      {!iconOnly && (p.busyLabel ?? p.children)}
    </>
  ) : (
    <>
      {p.icon && <Icon name={p.icon} />}
      {p.children}
    </>
  );
  const common = {
    class: cls,
    'aria-label': p.ariaLabel,
    title: p.title ?? p.ariaLabel,
    'data-focus-key': p.focusKey,
    'aria-describedby': p.describedBy,
    'aria-disabled': p.softDisabled ? true : undefined,
    ref: p.buttonRef as never,
  };
  if (p.href !== undefined && !p.disabled) {
    return (
      <a
        {...common}
        href={p.href}
        download={p.download}
        target={p.target}
        rel={p.target ? 'noopener' : undefined}
        onClick={((e: MouseEvent) => {
          if (p.softDisabled) e.preventDefault(); // It looks disabled: the click only explains why
          p.onClick?.(e);
        }) as never}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      {...common}
      type={p.type ?? 'button'}
      disabled={p.disabled || p.busy}
      aria-pressed={p.ariaPressed}
      aria-expanded={p.ariaExpanded}
      onClick={p.onClick as never}
      onKeyDown={p.onKeyDown as never}
    >
      {content}
    </button>
  );
}
