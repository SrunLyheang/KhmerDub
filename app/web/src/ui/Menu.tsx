import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './Icon.js';

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect?: () => void;
  href?: string;
  download?: string;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  hint?: string;
}

// The 44 x 44 "more" button and its popup. Arrow keys, Home and End move; Escape closes and returns focus; Tab
// closes. `trigger` shows a text button (the Check translation choices) instead of the "more" icon.
export function Menu({ label, items, focusKey, trigger }: { label: string; items: MenuItem[]; focusKey?: string; trigger?: { text: string; icon?: IconName; kind?: 'primary' | 'secondary'; size?: 'sm' } }) {
  const [open, setOpen] = useState(false);
  // Fixed coordinates from the button, so a scrolling card (the Parts table) can never clip the popup.
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight: number }>({ right: 0, maxHeight: 320 });
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const entries = () => [...(pop.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const below = window.innerHeight - r.bottom;
      const up = below < 240 && r.top > below;
      const room = (up ? r.top : below) - 16;
      const width = pop.current?.offsetWidth || 248;
      setPos({ ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }), right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - width - 8)), maxHeight: room });
    }
    entries()[0]?.focus();
    const shut = (e: Event) => {
      if (e.type === 'scroll' && pop.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('resize', shut);
    window.addEventListener('scroll', shut, true);
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', shut);
      window.removeEventListener('scroll', shut, true);
    };
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };

  const onKey = (e: KeyboardEvent) => {
    const list = entries();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') close(false);
  };

  return (
    <div class="menuwrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        class={trigger ? ['btn', trigger.kind ?? 'secondary', trigger.size ?? ''].filter(Boolean).join(' ') : 'btn secondary icon-only'}
        aria-label={trigger ? undefined : label}
        title={trigger ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-focus-key={focusKey}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger ? <>{trigger.icon && <Icon name={trigger.icon} />}{trigger.text}<Icon name="down" /></> : <Icon name="more" />}
      </button>
      {open && (
        <div class="menu" style={{ ...pos, transformOrigin: pos.bottom !== undefined ? 'bottom right' : 'top right' }} role="menu" aria-label={label} ref={pop} onKeyDown={onKey}>
          {items.map((it) => {
            const cls = `menuitem${it.danger ? ' danger' : ''}${it.disabled ? ' is-disabled' : ''}`;
            const inner = (
              <>
                {it.icon && <Icon name={it.icon} />}
                <span>
                  {it.label}
                  {it.disabled && it.disabledReason && <small class="reason">{it.disabledReason}</small>}
                  {it.hint && <small class="reason">{it.hint}</small>}
                </span>
              </>
            );
            if (it.href && !it.disabled) {
              return (
                <a key={it.label} role="menuitem" class={cls} href={it.href} download={it.download} tabIndex={-1} onClick={() => close(false)}>
                  {inner}
                </a>
              );
            }
            return (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                class={cls}
                aria-disabled={it.disabled ? 'true' : undefined}
                tabIndex={-1}
                onClick={() => {
                  if (it.disabled) return;
                  close(true);
                  it.onSelect?.();
                }}
              >
                {inner}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
