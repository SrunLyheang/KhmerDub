import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { prefs } from '../state/prefs.js';
import { Icon } from './Icon.js';

type CardProps = { title?: ComponentChildren; headingLevel?: 2 | 3; actions?: ComponentChildren; children: ComponentChildren; id?: string; class?: string; tabbableHeading?: boolean; fold?: string; forceOpen?: boolean };

export function Card(props: CardProps) {
  if (props.fold !== undefined && props.id) return <FoldCard {...props} id={props.id} fold={props.fold} />;
  const { title, headingLevel = 2, actions, children, id, class: cls, tabbableHeading } = props;
  const H = `h${headingLevel}` as 'h2' | 'h3';
  return (
    <section class={`card ${cls ?? ''}`.trim()} id={id ? `card-${id}` : undefined}>
      {(title || actions) && (
        <header class="card-head">
          {title && <H id={id} tabIndex={tabbableHeading ? -1 : undefined}>{title}</H>}
          {actions && <div class="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

function FoldCard({ title, headingLevel = 2, actions, children, id, class: cls, fold, forceOpen }: CardProps & { id: string; fold: string }) {
  const H = `h${headingLevel}` as 'h2' | 'h3';
  const [open, setOpen] = useState(() => prefs.adv(`card:${id}`));
  return (
    <details class={`card fold ${cls ?? ''}`.trim()} id={`card-${id}`} open={open || !!forceOpen} onToggle={(e) => {
      const now = (e.currentTarget as HTMLDetailsElement).open;
      if (now !== open) {
        setOpen(now);
        prefs.setAdv(`card:${id}`, now);
      }
    }}>
      <summary class="card-head">
        <span class="fold-title">
          <H id={id}>{title}</H>
          <span class="fold-sum">{fold}</span>
        </span>
        {actions && <span class="card-actions">{actions}</span>}
        <span class="fold-chev" aria-hidden="true"><Icon name="down" size={18} /></span>
      </summary>
      <div class="fold-body">{children}</div>
    </details>
  );
}
