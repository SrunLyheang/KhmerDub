import { Button } from '../../ui/Button.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { navigate } from '../../router.js';
import { useMovieProgress } from '../../state/movie.js';
import { scheduleStore } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { PLATFORM_NAMES, STATE_TONE, STATE_WORD, whenText } from '../../logic/schedule.js';
import { useMemo, useState } from 'preact/hooks';
import { CoverPreview } from './CoverPreview.js';
import { CoverSection } from './CoverSection.js';
import { PostNow } from './PostNow.js';

export function PostView({ id, ep }: { id: string; ep: string }) {
  const { progress, ready } = useMovieProgress(id);
  const [tick, setTick] = useState(0);
  const part = progress?.episodes.find((e) => e.id === ep);
  const allPosts = useStore(scheduleStore, (s) => s.data?.plan.posts);
  const posts = useMemo(() => allPosts?.filter((p) => p.videoId === id && p.ep === ep) ?? [], [allPosts, id, ep]);
  const marked = useStore(scheduleStore, (s) => s.data?.parts.find((p) => p.videoId === id && p.ep === ep)?.marked) ?? [];
  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (!ready) return <>{back}<h1 data-heading tabIndex={-1}>Post</h1><p class="muted" role="status">Loading…</p></>;
  if (!progress || !part || part.status !== 'done') {
    return <>{back}<h1 data-heading tabIndex={-1}>Nothing to post</h1><EmptyState text="This part is not finished or no longer exists." action={<Button kind="primary" icon="left" href={`#movie/${id}`}>Back to the movie</Button>} /></>;
  }
  return (
    <>
      <div class="posthead">
        {back}
        <div class="posthead-row">
          <h1 data-heading tabIndex={-1}>Post {part.title}</h1>
          <Pill tone="success" icon="check">Ready to post</Pill>
          {posts.map((p) => (
            <Pill key={p.id} tone={STATE_TONE[p.state]}>
              {p.state === 'draft' ? 'Draft on the plan' : STATE_WORD[p.state]}
              {p.platforms.length > 0 && ` · ${p.platforms.map((x) => PLATFORM_NAMES[x]).join(', ')}`}
              {!p.immediate && p.state !== 'posted' && ` · ${whenText(new Date(p.at))}`}
            </Pill>
          ))}
          {marked.length > 0 && <Pill>Posted outside the app · {marked.map((x) => PLATFORM_NAMES[x]).join(', ')}</Pill>}
        </div>
      </div>
      <PostNow
        videoId={id}
        ep={ep}
        partTitle={part.title}
        onClose={() => navigate({ name: 'movie', id })}
        cover={<CoverSection videoId={id} showParts={false} perMovie onChange={() => setTick((n) => n + 1)} preview={<CoverPreview videoId={id} ep={ep} refresh={tick} />} />}
      />
    </>
  );
}
