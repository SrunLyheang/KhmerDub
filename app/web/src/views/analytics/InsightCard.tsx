import { useState } from 'preact/hooks';
import type { AnalyticsInsight } from '../../api/types.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';

const KIND: Record<AnalyticsInsight['kind'], string> = { trend: 'Trend', weekday: 'Timing', platform: 'Platform', post: 'Top post' };

// One insight: what, why (the numbers it rests on), what to do, and Copy actions (ported from InsightCard).
export function InsightCard({ insight }: { insight: AnalyticsInsight }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const id = `insight-${insight.id}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${insight.headline}\n${insight.actions.map((a) => `- ${a}`).join('\n')}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
    setTimeout(() => setCopied(null), 2000);
  };
  return (
    <article class={`ana-insight is-${insight.tone}`} aria-labelledby={`${id}-title`}>
      <div class="ana-insight-top">
        <span class="ana-chip"><Icon name={insight.tone === 'down' ? 'alert' : 'sparkles'} size={12} /> {KIND[insight.kind]}</span>
        <button type="button" class="ana-more" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen(!open)}>
          {open ? 'Less' : 'Details'} <Icon name="down" size={12} />
        </button>
      </div>
      <h3 id={`${id}-title`} class="ana-insight-title">{insight.headline}</h3>
      <p class="ana-insight-body">{insight.body}</p>
      {open && (
        <div id={`${id}-more`} class="ana-insight-more">
          <ul class="ana-evidence" aria-label="The numbers behind it">
            {insight.evidence.map((e) => <li key={e} class="ana-chip num">{e}</li>)}
          </ul>
          <p class="ana-subhead">What to do</p>
          <ol class="ana-actions">{insight.actions.map((a) => <li key={a}>{a}</li>)}</ol>
          <Button kind="ghost" icon={copied ? 'check' : 'bookmark'} onClick={() => void copy()}>{copied === true ? 'Copied' : copied === false ? "Couldn't copy" : 'Copy actions'}</Button>
        </div>
      )}
    </article>
  );
}
