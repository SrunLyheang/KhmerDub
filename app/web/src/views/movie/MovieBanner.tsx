import { useState } from 'preact/hooks';
import { Icon } from '../../ui/Icon.js';
import * as api from '../../api/client.js';
import type { HistoryJob, Progress, QueueRow, Snapshot } from '../../api/types.js';
import type { FullPost } from '../../api/client.js';
import { plural } from '../../logic/format.js';
import { activeParts, partOneCard } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';
import { Segmented } from '../../ui/Segmented.js';
import { Select } from '../../ui/Select.js';
import { SPEEDS } from '../../state/prefs.js';
import { refreshLibrary } from '../../state/data.js';
import { downloadFull, downloadPart, sleep } from '../../state/download.js';
import { resumeMovie, resumeText, setPartSkipped } from '../../state/movie.js';
import { playerStore } from '../../state/player.js';
import { useAction } from '../../state/useAction.js';
import { PickControls } from '../shared/PickControls.js';
import { RunningBody } from '../home/RunningCard.js';
import { PostNow } from './PostNow.js';
import { PartOneCheck } from './PartOneCheck.js';
import { PartOneStopped } from './PartOneStopped.js';
import { LanguageAsk } from './LanguageAsk.js';
import { watchFull } from '../../ui/PostProgress.js';
import { CheckButton } from '../shared/CheckButton.js';

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;

function Box({ tone, id, title, children }: { tone?: 'warn'; id: string; title: string; children: preact.ComponentChildren }) {
  return (
    <section class={`card banner${tone ? ` banner-${tone}` : ''}`} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

function FinishedBanner({ progress, job }: { progress: Progress; job: HistoryJob | undefined }) {
  const done = progress.episodes.filter((e) => e.status === 'done');
  const [label, setLabel] = useState('');
  const all = useAction(async () => {
    for (let i = 0; i < done.length; i++) {
      setLabel(`Downloading ${i + 1} of ${done.length}…`);
      await downloadPart(progress.videoId, done[i]!, playerStore.get().speed);
      await sleep(1000);
    }
    return `Started ${plural(done.length, 'download')}.`;
  });
  const full = useAction(async () => {
    await downloadFull(progress.videoId);
    return 'Download started: the full video.';
  });
  const [postSpeed, setPostSpeed] = useState(() => playerStore.get().speed);
  const [sent, setSent] = useState<FullPost[]>([]);
  const postFull = (all: boolean) => async () => {
    setSent([]);
    await api.postFull(progress.videoId, all, postSpeed);
    watchFull(progress.videoId, progress.title);
    for (;;) {
      await sleep(5000);
      const { posts, busy } = await api.viewFull(progress.videoId);
      setSent(posts);
      if (busy || posts.some((p) => p.status === 'posting' || p.status === 'processing')) continue;
      const bad = posts.filter((p) => p.status === 'failed');
      if (bad.length) throw new Error(bad.map((p) => p.error ?? 'A platform refused the video.').join(' '));
      return all ? 'Full video posted to every platform.' : `Full video posted to YouTube${posts[0]?.url ? `: ${posts[0].url}` : '.'}`;
    }
  };
  const youtube = useAction(postFull(false));
  const everywhere = useAction(postFull(true));
  const [review, setReview] = useState(false);
  const [dest, setDest] = useState<'youtube' | 'all' | null>(null);
  const sending = youtube.busy || everywhere.busy;
  const oneVideo = progress.episodes.filter((e) => e.status !== 'cancelled').length === 1;
  const confirmPost = async () => {
    await (dest === 'all' ? everywhere : youtube).run();
    setReview(false);
    setDest(null);
  };
  const posted = job && done.every((e) => job.episodes.find((h) => h.id === e.id)?.posted);
  return (
    <Box id="fin-h" title={posted ? 'Finished and posted' : 'Finished'}>
      <div class="btn-row">
        {/* One part: its row's Post now is the page's one primary button. */}
        <Button kind={oneVideo ? 'secondary' : 'primary'} icon="download" busy={all.busy} busyLabel={label || `Downloading 1 of ${done.length}…`} onClick={() => void all.run()}>{`Download all (${done.length})`}</Button>
        {done.length > 1 && <Button icon="download" busy={full.busy} busyLabel="Joining the parts…" onClick={() => void full.run()}>Download full video</Button>}
        {oneVideo ? (
          <Button icon="upload" href={`#movie/${progress.videoId}/post/${done[0]?.id ?? 'ep01'}`}>Post…</Button>
        ) : (
          !review && <Button icon="upload" onClick={() => setReview(true)}>Post full video…</Button>
        )}
      </div>
      {review && !oneVideo && (
        <div class="postreview" role="group" aria-label="Review before posting the full video">
          <p><b>Check before it goes out</b></p>
          <Segmented name="post-dest" label="Post to" value={dest} onChange={setDest} disabled={sending} options={[{ value: 'youtube', label: 'YouTube only' }, { value: 'all', label: 'Every platform' }]} />
          <Select id="post-speed" value={postSpeed} ariaLabel="Speed of the video to post" disabled={sending} options={[...new Set([...SPEEDS, postSpeed])].map((s) => ({ value: s, label: `Speed ${Number(s)}×` }))} onChange={setPostSpeed} />
          <p class="hint">{dest ? <>Will post <b>{progress.title}</b> ({done.length} parts joined) at <b>{Number(postSpeed)}×</b> to <b>{dest === 'all' ? 'every connected platform' : 'YouTube'}</b>.</> : 'Choose where it goes.'}</p>
          <div class="btn-row">
            <Button kind="primary" icon="send" disabled={!dest} busy={sending} busyLabel={dest === 'all' ? 'Posting to all platforms…' : 'Posting to YouTube…'} onClick={() => void confirmPost()}>Post it</Button>
            <Button icon="x" disabled={sending} onClick={() => { setReview(false); setDest(null); }}>Cancel</Button>
          </div>
        </div>
      )}
      {sent.length > 0 && (
        <ul class="postlist" aria-label="Where the full video went">
          {sent.map((s) => {
            const tone = s.status === 'failed' ? 'error' : s.status === 'posting' || s.status === 'processing' ? 'warn' : 'success';
            return (
              <li key={`${s.platform}-${s.username}`}>
                <span class="postlist-name">{s.platform} <span class="hint">{s.username}</span></span>
                <Pill tone={tone} icon={tone === 'success' ? 'check' : tone === 'error' ? 'alert' : undefined} spinner={tone === 'warn'}>
                  {tone === 'success' ? 'Posted' : tone === 'error' ? 'Failed' : 'Sending'}
                </Pill>
                {s.url && <a href={s.url} target="_blank" rel="noreferrer">Open post</a>}
                {s.error && <span class="hint is-error">{s.error}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <ErrorBox message={all.error || full.error || youtube.error || everywhere.error} />
    </Box>
  );
}

export function MovieBanner({ progress, job, snap, row }: { progress: Progress; job: HistoryJob | undefined; snap: Snapshot | null; row: QueueRow | undefined }) {
  const id = progress.videoId;
  const runningThis = !!snap?.running && snap.videoId === id;
  const anythingRuns = !!snap?.running;
  const eps = activeParts(progress.episodes);
  const review = eps.filter((e) => e.status === 'review');
  const failed = eps.find((e) => e.status === 'failed');
  const next = eps.find((e) => e.status !== 'done' && e.status !== 'review');
  const left = eps.filter((e) => e.status !== 'done' && e.status !== 'review').length;
  const resume = useAction(async () => resumeMovie(id, failed ? (r) => (r.started ? `Trying ${failed.title} again.` : resumeText(r)) : resumeText));
  const skip = useAction(async () => setPartSkipped(id, failed!.id, true, `${failed!.title} skipped: Resume makes the rest.`));
  const remove = useAction(async () => {
    await api.queue('remove', { id: row!.id });
    void refreshLibrary();
    return 'Removed from the queue.';
  });

  if (runningThis && snap) {
    return (
      <section class="card banner" aria-labelledby="run-h">
        <h2 id="run-h">Running now</h2>
        <RunningBody snap={snap} progress={snap.progress ?? progress} />
        {review.length > 0 && (
          <p class="hint">
            {plural(review.length, 'part')} will wait for your translation check. Approve when it stops translating the next parts. <a href={`#movie/${id}/lines/${review[0]!.id}`}>Read the lines</a>
          </p>
        )}
      </section>
    );
  }
  const first = eps[0];
  const card = partOneCard(progress, runningThis, !!row);
  if (failed?.heard && !row) return <LanguageAsk progress={progress} part={failed} anythingRuns={anythingRuns} />;
  if (card === 'check') return <PartOneCheck progress={progress} first={first!} />;
  if (card === 'stopped' || card === 'failed') return <PartOneStopped progress={progress} first={first!} />;
  if (review.length > 0) {
    return (
      <Box tone="warn" id="rv-h" title="Translation to check">
        <p>{plural(review.length, 'part')} {review.length === 1 ? 'waits' : 'wait'} for your translation check.{anythingRuns ? ' Approve when the movie that is running now stops translating.' : ''}</p>
        <div class="btn-row">
          <CheckButton id={id} ep={review[0]!.id} kind="primary" />
        </div>
      </Box>
    );
  }
  if (row) {
    const queue = snap?.queue.items.filter((i) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted') ?? [];
    const pos = queue.findIndex((i) => i.id === row.id) + 1;
    return (
      <Box id="q-h" title={row.status === 'interrupted' ? 'Stopped' : `In the queue · ${ordinal(pos)}`}>
        {row.status === 'interrupted' && <p>Stopped: runs first when the queue starts.</p>}
        <div class="btn-row">
          <PickControls row={row} running={anythingRuns} primary />
          {row.status === 'waiting' && <Button icon="x" busy={remove.busy} busyLabel="Removing…" onClick={() => void remove.run()}>Remove from queue</Button>}
        </div>
        <ErrorBox message={remove.error} />
      </Box>
    );
  }
  if (failed) {
    return (
      <section class="card banner banner-error" aria-labelledby="fail-h">
        <h2 id="fail-h" class="sr">{failed.title} failed</h2>
        <p class="errorbox" role="alert">
          <b>{failed.title} failed.</b> {failed.error || 'No reason was saved.'}
        </p>
        <div class="btn-row">
          <Button kind="primary" icon="redo" busy={resume.busy} busyLabel="Trying again…" onClick={() => void resume.run()}>Try again from {failed.title}</Button>
          <Button icon="ban" busy={skip.busy} busyLabel="Skipping…" disabled={anythingRuns} title={anythingRuns ? 'Wait until nothing is running.' : undefined} onClick={() => void skip.run()}>Skip this part</Button>
        </div>
        {anythingRuns && <p class="hint">Skipping works when nothing is running.</p>}
        <ErrorBox message={resume.error || skip.error} />
      </section>
    );
  }
  if (progress.episodes.length > 0 && eps.length === 0) {
    return (
      <Box id="can-h" title="Every part is cancelled">
        <p>Every part is cancelled. Restore one to continue.</p>
      </Box>
    );
  }
  if (progress.episodes.length === 0 || left > 0) {
    return (
      <Box id="nf-h" title="Not finished">
        <p>{progress.episodes.length === 0 ? 'Not finished: no parts yet.' : `Not finished: ${plural(left, 'part')} left.`}</p>
        <div class="btn-row">
          <Button kind="primary" icon="play" busy={resume.busy} busyLabel="Resuming…" onClick={() => void resume.run()}>{next ? `Resume from ${next.title}` : 'Resume'}</Button>
        </div>
        <ErrorBox message={resume.error} />
      </Box>
    );
  }
  return <FinishedBanner progress={progress} job={job} />;
}

