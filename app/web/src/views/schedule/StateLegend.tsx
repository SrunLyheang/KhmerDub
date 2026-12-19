import type { PlannedPost, PostState } from '../../api/types.js';
import { stateCounts } from '../../logic/schedule.js';
import { PostStatePill } from '../../ui/PostStatePill.js';

const ORDER: PostState[] = ['draft', 'scheduled', 'sending', 'hold', 'posted', 'failed'];
const MEANING: Record<PostState, string> = {
  draft: 'planned here, not sent yet',
  scheduled: 'with Zernio, goes out at its time',
  sending: 'being sent to Zernio now',
  hold: 'more than 7 days away: waits here',
  posted: 'live',
  failed: 'needs you',
};

// The key to the cards' colours, with how many of this week's posts are in each state. A state nobody is in is
// dimmed, so the legend also answers "is anything failed or still a draft?" at a glance.
export function StateLegend({ posts }: { posts: PlannedPost[] }) {
  const c = stateCounts(posts);
  return (
    <ul class="sch-legend" aria-label="This week by state">
      {ORDER.filter((s) => s !== 'hold' && s !== 'sending' || c[s] > 0).map((s) => (
        <li key={s} class={c[s] === 0 ? 'is-zero' : ''} title={MEANING[s]}>
          <PostStatePill state={s} />
          <span class="num">{c[s]}</span>
        </li>
      ))}
    </ul>
  );
}
