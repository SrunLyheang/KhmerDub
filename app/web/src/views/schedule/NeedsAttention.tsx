import type { PlannedPost } from '../../api/types.js';
import { whenText } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';

export function reasonOf(p: PlannedPost): string {
  return p.error || p.results.find((r) => r.error)?.error || 'Zernio did not say why.';
}

export function NeedsAttention({ posts, onOpen }: { posts: PlannedPost[]; onOpen: (id: string) => void }) {
  const failed = posts.filter((p) => p.state === 'failed');
  if (failed.length === 0) return null;
  return (
    <section class="box is-danger sch-attn" aria-label="Posts that failed">
      <h2 class="section-title"><Icon name="alert" size={18} /> {failed.length === 1 ? '1 post needs you' : `${failed.length} posts need you`}</h2>
      <ul class="sch-attn-list">
        {failed.map((p) => (
          <li key={p.id}>
            <span class="sch-attn-text">
              <span><strong>{p.partTitle}</strong> <span class="muted">{p.title}</span></span>
              <span class="sch-attn-why">{reasonOf(p)} <span class="hint num">{whenText(new Date(p.at))}</span></span>
            </span>
            <Button icon="right" onClick={() => onOpen(p.id)}>Open</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
