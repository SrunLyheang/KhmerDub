import { useEffect, useState } from 'preact/hooks';
import { plural } from '../../logic/format.js';
import { scheduleStore, useScheduleRefresh } from '../../state/schedule.js';
import { PostingWeek } from './PostingWeek.js';
import { QuickStart } from './QuickStart.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { LinkLoading, useServerLoad } from '../new/StepSource.js';
import { liveStore } from '../../state/live.js';
import { useStore } from '../../state/store.js';
import { useInbox } from '../../state/useInbox.js';
import { NeedsYou } from './NeedsYou.js';
import { RunningCard } from './RunningCard.js';
import { SavedLinks } from './SavedLinks.js';
import { UpNext } from './UpNext.js';

function ConnectionBanner() {
  const reconnecting = useStore(liveStore, (s) => s.connection === 'reconnecting');
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!reconnecting) return setLate(false);
    const t = setTimeout(() => setLate(true), 5000);
    return () => clearTimeout(t);
  }, [reconnecting]);
  if (!reconnecting || !late) return null;
  return (
    <Callout tone="warn">
      Lost the connection to the page server. Is <code>npm run serve</code> still running? Trying again…
    </Callout>
  );
}

export function HomeView() {
  const snap = useStore(liveStore, (s) => s.snap);
  const inbox = useInbox();
  useScheduleRefresh();
  const posts = useStore(scheduleStore, (s) => s.data?.plan.posts ?? []);
  const failedPosts = posts.filter((p) => p.state === 'failed');
  const queue = snap?.queue;
  const open = !!queue?.items.some((i) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted');
  const stopped = !!snap && !snap.running && !!queue?.paused && !!queue.items.some((i) => i.status === 'interrupted');
  const waiting = queue?.items.filter((i) => i.status === 'waiting' || i.status === 'interrupted').length ?? 0;
  const loadingNow = useServerLoad(true);
  const needs = inbox.length + failedPosts.length;
  const summary = [snap?.running ? '1 movie being made' : 'Nothing being made', needs > 0 && `${plural(needs, 'thing')} need${needs === 1 ? 's' : ''} you`, waiting > 0 && `${waiting} waiting in the queue`].filter(Boolean).join(' · ');
  return (
    <>
      <div class="view-head">
        <div>
          <h1 data-heading tabIndex={-1}>Home</h1>
          {snap && <p class="muted">{summary}</p>}
        </div>
      </div>
      <ConnectionBanner />
      <QuickStart />
      <div class="homegrid">
        <div class="homecol is-main">
          {loadingNow && (
            <Card title="Downloading">
              <LinkLoading label={loadingNow.title ?? loadingNow.videoId} id={loadingNow.videoId} progress={loadingNow} hint="A long movie takes a few minutes. Open New movie to see it when it is ready." />
            </Card>
          )}
          {snap ? <RunningCard snap={snap} /> : <p class="muted" role="status">Connecting…</p>}
          {queue && snap && <UpNext items={queue.items} paused={queue.paused} running={snap.running} nowHasStart={!snap.running && queue.paused && open && !stopped} />}
        </div>
        <div class="homecol is-side">
          <NeedsYou items={inbox} posts={failedPosts} />
          <SavedLinks />
          <PostingWeek />
        </div>
      </div>
    </>
  );
}
