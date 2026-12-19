import { useEffect, useRef, useState } from 'preact/hooks';
import { cancelPost, postFirstMinutes, viewFull } from '../api/client.js';
import type { PlannedPost, Platform } from '../api/types.js';
import { isGoingLive, isSending, PLATFORM_NAMES } from '../logic/schedule.js';
import { applySchedule, BUSY_MS, scheduleStore, useScheduleRefresh } from '../state/schedule.js';
import { createStore, useStore } from '../state/store.js';
import { clock } from '../logic/format.js';
import { Icon } from './Icon.js';
import { toast } from '../state/toast.js';

type CardPost = Pick<PlannedPost, 'id' | 'state' | 'platforms' | 'results' | 'title' | 'partTitle' | 'error' | 'uploaded' | 'shortFailed' | 'videoId' | 'ep'> & { immediate?: boolean };
const DONE_MS = 8000;
const STEP: Record<string, [number, string]> = { posting: [0.35, 'uploading'], processing: [0.75, 'processing'], posted: [1, 'done'], scheduled: [1, 'scheduled'], failed: [1, 'failed'] };
const stepOf = (status: string): [number, string] => STEP[status] ?? [0.1, 'waiting'];

const fullStore = createStore<{ full: Record<string, CardPost> }>({ full: {} });
export function watchFull(videoId: string, title: string): void {
  const id = `full:${videoId}:${Date.now()}`;
  const put = (state: CardPost['state'], results: CardPost['results'], error: string | null) =>
    fullStore.set((s) => ({ full: { ...s.full, [videoId]: { id, state, platforms: ['youtube'], results, title, partTitle: '', error, videoId, ep: 'full' } } }));
  put('sending', [], null);
  const mine = () => fullStore.get().full[videoId]?.id === id;
  const tick = () => void (mine() && viewFull(videoId).then(({ posts, busy }) => {
    if (!mine()) return;
    const sending = busy || posts.some((p) => p.status === 'posting' || p.status === 'processing');
    const bad = posts.find((p) => p.status === 'failed');
    put(sending ? 'sending' : bad ? 'failed' : 'posted', posts.map((r) => ({ ...r, platform: r.platform as Platform, draft: false })), bad ? bad.error ?? 'A platform refused the video.' : null);
    if (sending) setTimeout(tick, BUSY_MS);
  }, () => setTimeout(tick, BUSY_MS)));
  tick();
}

// A corner card, on every page, for posts being sent to Zernio: a spinner while one is on its way, then "Posted" or
// "Failed". It only watches posts it saw sending, so old failures and scheduled posts never pop up.
export function PostProgress() {
  useScheduleRefresh();
  const planned = useStore(scheduleStore, (s) => s.data?.plan.posts);
  const full = useStore(fullStore, (s) => s.full);
  const posts: CardPost[] = [...(planned ?? []), ...Object.values(full)];
  const seen = useRef(new Set<string>());
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [firstErr, setFirstErr] = useState(''); // "Post with the first 3 minutes" was refused
  const [, tick] = useState(0);
  const doneAt = useRef(new Map<string, number>());
  const startAt = useRef(new Map<string, number>());
  for (const p of posts) {
    if (isSending(p) || isGoingLive(p)) {
      seen.current.add(p.id);
      if (!startAt.current.has(p.id)) startAt.current.set(p.id, Date.now());
    }
    else if (seen.current.has(p.id) && !doneAt.current.has(p.id)) doneAt.current.set(p.id, Date.now());
  }
  const shown = posts.filter((p) => seen.current.has(p.id) && !closed.has(p.id) && (isSending(p) || isGoingLive(p) || p.state === 'failed' || Date.now() - (doneAt.current.get(p.id) ?? 0) < DONE_MS));
  const waiting = shown.some((p) => !isSending(p) && !isGoingLive(p) && p.state !== 'failed');
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => tick((n) => n + 1), DONE_MS);
    return () => clearTimeout(t);
  }, [waiting, planned, full]);
  const anySending = shown.some(isSending);
  useEffect(() => {
    if (!anySending) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [anySending]);
  if (!shown.length) return null;
  return (
    <div class="postprog" role="status" aria-live="polite">
      {shown.map((p) => {
        if (isGoingLive(p))
          return (
            <div key={p.id} class="postprog-card live">
              <Icon name="calendar" size={16} />
              <div class="postprog-text">
                <b>Scheduled post going live</b>
                <span>{p.partTitle || p.title}</span>
                <ul class="postprog-steps">
                  {p.results.map((r, i) => {
                    const s = r.status === 'processing' ? 'publishing' : stepOf(r.status)[1];
                    return (
                      <li key={i} class={`st-${s}`}>
                        {PLATFORM_NAMES[r.platform]} <em>{s}</em>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <a href="#schedule">Schedule</a>
              <button type="button" class="postprog-x" aria-label="Close" onClick={() => setClosed(new Set(closed).add(p.id))}>
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        const sending = isSending(p);
        const failed = p.state === 'failed';
        const up = p.uploaded ?? null;
        const uploading = (s: [number, string]): [number, string] => (s[1] === 'uploading' && up !== null ? [0.05 + 0.6 * up, up >= 1 ? 'sent, waiting for Zernio…' : `uploading ${Math.round(up * 100)}%`] : s);
        const steps = p.results.length ? p.results.map((r) => ({ name: PLATFORM_NAMES[r.platform], step: uploading(stepOf(r.status)) })) : p.platforms.map((x) => ({ name: PLATFORM_NAMES[x], step: stepOf('') }));
        const share = sending ? steps.reduce((n, x) => n + x.step[0], 0) / steps.length : 1;
        const done = steps.filter((x) => x.step[1] === 'done' || x.step[1] === 'scheduled').length;
        const bad = steps.filter((x) => x.step[1] === 'failed').length;
        return (
          <div key={p.id} class={`postprog-card${failed ? ' failed' : ''}`}>
            {sending ? <span class="spin" aria-hidden="true" /> : <Icon name={failed ? 'alert' : 'check'} size={16} />}
            <div class="postprog-text">
              <b>
                {sending ? `Posting… ${done} of ${steps.length} done${bad ? `, ${bad} failed` : ''}` : failed ? 'Post failed' : 'Posted'}
                {sending && <time class="postprog-clock">{clock(Math.floor((Date.now() - (startAt.current.get(p.id) ?? Date.now())) / 1000))}</time>}
              </b>
              <span>{p.partTitle || p.title}</span>
              {sending && (
                <>
                  <div class="postprog-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
                    <i style={{ width: `${Math.round(share * 100)}%` }} />
                  </div>
                  <ul class="postprog-steps">
                    {steps.map((x, i) => (
                      <li key={i} class={`st-${x.step[1].split(' ')[0]}`}>
                        {x.name} <em>{x.step[1]}</em>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {sending && (
                <button type="button" class="postprog-first" onClick={() => void cancelPost(p.videoId, p.ep).then(({ cancelled }) => { if (!cancelled) toast('Nothing to cancel: Zernio already has it. Delete it on zernio.com.', { kind: 'error' }); }, (e: Error) => toast(e.message, { kind: 'error' }))}>Cancel</button>
              )}
              {failed && p.error && <span class="postprog-err">{p.error}</span>}
              {failed && p.shortFailed && (
                <button type="button" class="postprog-first" onClick={() => { setFirstErr(''); void postFirstMinutes(p.id).then(applySchedule, (e: Error) => setFirstErr(e.message)); }}>Post with the first 3 minutes</button>
              )}
              {failed && firstErr && <span class="postprog-err">{firstErr}</span>}
            </div>
            <a href="#schedule">Schedule</a>
            {!sending && (
              <button type="button" class="postprog-x" aria-label="Close" onClick={() => setClosed(new Set(closed).add(p.id))}>
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
