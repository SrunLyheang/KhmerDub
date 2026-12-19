import { useEffect, useRef, useState } from 'preact/hooks';
import type { PlannedPost, TiktokMode } from '../../api/types.js';
import { plural } from '../../logic/format.js';
import { counts, PLATFORM_NAMES, whenText } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { toast } from '../../state/toast.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';

export function ScheduleBar({ posts, hasCover, asking, busy, error, onAsk, onNo, onYes, onFix }: { posts: PlannedPost[]; hasCover: (videoId: string, ep: string) => boolean; asking: boolean; busy: boolean; error: string; onAsk: () => void; onNo: () => void; onYes: (tiktok: TiktokMode | null) => void; onFix: (id: string) => void }) {
  const ready = posts.filter((p) => p.state === 'draft' && p.platforms.length);
  const bare = posts.filter((p) => p.state === 'draft' && !p.platforms.length);
  const c = counts(posts, new Date());
  const facts = [
    c.waiting ? `${c.waiting} waiting` : '',
    c.withZernio ? `${c.withZernio} scheduled to post` : '',
    c.postedWeek ? `${c.postedWeek} posted this week` : '',
  ].filter(Boolean);
  const sending = posts.filter((p) => p.state === 'sending').length;
  const wasSending = useRef(0);
  useEffect(() => {
    if (wasSending.current > 0 && sending === 0) toast('Done uploading to Zernio.');
    wasSending.current = sending;
  }, [sending]);
  const [pressed, setPressed] = useState<TiktokMode | null>(null);
  const answer = (m: TiktokMode) => { setPressed(m); onYes(m); };
  const noCover = ready.filter((p) => !hasCover(p.videoId, p.ep)).length;
  const tiktok = ready.filter((p) => p.platforms.includes('tiktok'));
  const open = tiktok.filter((p) => !p.tiktok);
  const others = ready.some((p) => p.platforms.some((x) => x !== 'tiktok'));
  const chosen = (m: TiktokMode) => tiktok.filter((p) => p.tiktok === m).length;
  const tiktokSays = [
    chosen('post') ? `${plural(chosen('post'), 'TikTok post')} ${chosen('post') === 1 ? 'goes' : 'go'} public` : '',
    chosen('draft') ? `${plural(chosen('draft'), 'TikTok post')} ${chosen('draft') === 1 ? 'waits' : 'wait'} in your TikTok drafts` : '',
  ].filter(Boolean).join('; ');
  return (
    <div class={`sch-bar ${ready.length ? 'has-ready' : ''}`} role="region" aria-label="Send drafts">
      {asking ? (
        <div class="sch-bar-ask" role="group" aria-label="Please confirm">
          <p>
            <strong>Send {plural(ready.length, 'post')} to Zernio?</strong> {others ? 'They go out publicly at their times' : 'They go out at their times'}
            {tiktokSays ? `; ${tiktokSays}.` : '.'} Posts more than 7 days away wait here until Zernio can take them.
          </p>
          <ul class="sch-review" aria-label="Review each post before it goes out">
            {ready.map((p) => (
              <li key={p.id}>
                <b>{p.title} · {p.partTitle}</b> <span class="hint">{whenText(new Date(p.at))}</span>
                <div class="hint">
                  {p.platforms.map((x) => x === 'tiktok' ? `TikTok (${p.tiktok === 'post' ? 'public' : p.tiktok === 'draft' ? 'draft' : 'you choose below'})` : PLATFORM_NAMES[x]).join(', ')} · speed {Number(p.speed)}× · {hasCover(p.videoId, p.ep) ? 'cover set' : 'no cover'}
                </div>
                {p.platforms.map((x) => (
                  <div key={x} class="sch-review-text km" lang="km"><b>{PLATFORM_NAMES[x]}:</b> {(p.captions[x] ?? p.caption).trim()}</div>
                ))}
              </li>
            ))}
          </ul>
          {noCover > 0 && (
            <p class="sch-bar-warn">
              <Icon name="alert" size={14} /> {noCover === ready.length && noCover === 1 ? 'This post has' : `${plural(noCover, 'post')} ${noCover === 1 ? 'has' : 'have'}`} no cover and will go out without one. Add a cover on the movie's page first.
            </p>
          )}
          {open.length > 0 ? (
            <div class="sch-tt-ask" role="group" aria-label="What TikTok gets">
              <p class="sch-tt-q">
                <strong>{open.length === 1 ? 'Where should the TikTok post go?' : `Where should these ${open.length} TikTok posts go?`}</strong>{' '}
                Pick one to schedule. You can change a post's choice in its details.
              </p>
              <div class="sch-tt-choices">
                <button type="button" class="sch-tt-choice is-post" disabled={busy} aria-busy={busy && pressed === 'post'} onClick={() => answer('post')}>
                  <Icon name="send" size={18} />
                  <span><strong>{busy && pressed === 'post' ? 'Scheduling…' : 'Post'}</strong><span class="hint">Goes public on TikTok at its time, with the caption and cover you set.</span></span>
                </button>
                <button type="button" class="sch-tt-choice" disabled={busy} aria-busy={busy && pressed === 'draft'} onClick={() => answer('draft')}>
                  <Icon name="inbox" size={18} />
                  <span><strong>{busy && pressed === 'draft' ? 'Scheduling…' : 'Save as draft'}</strong><span class="hint">Lands in your TikTok app's drafts right away; a post more than 7 days away waits here until Zernio can take it. You pick the sound there and tap Post.</span></span>
                </button>
              </div>
              <div class="btn-row"><Button icon="x" onClick={onNo}>Cancel</Button></div>
            </div>
          ) : (
            <div class="btn-row">
              <Button kind="primary" icon="send" busy={busy} busyLabel="Scheduling…" onClick={() => onYes(null)}>Yes, schedule</Button>
              <Button icon="x" onClick={onNo}>No</Button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div class="sch-bar-facts">
            <span class="sch-bar-main">
              {ready.length ? <><strong class="num">{ready.length}</strong> {ready.length === 1 ? 'draft' : 'drafts'} ready to send</> : posts.some((p) => p.state === 'draft') ? 'No draft is ready yet' : 'No drafts'}
            </span>
            {bare.length > 0 && (
              <span class="sch-bar-warn">
                <Icon name="alert" size={14} /> {plural(bare.length, 'draft')} {bare.length === 1 ? 'needs' : 'need'} a platform
                <Button kind="link" onClick={() => onFix(bare[0]!.id)}>Fix</Button>
              </span>
            )}
            {sending > 0 && <span class="sch-bar-sending" role="status"><span class="spin" aria-hidden="true" /> Uploading {plural(sending, 'post')} to Zernio…</span>}
            {c.failed > 0 && <span class="sch-bar-bad"><Icon name="alert" size={14} /> {c.failed} failed</span>}
            {facts.length > 0 && <span class="hint">{facts.join(' · ')}</span>}
          </div>
          <Button kind="primary" icon="send" softDisabled={!ready.length} title={ready.length ? undefined : bare.length ? 'Pick a platform for your drafts first' : 'Drag a part onto the week first'} onClick={() => ready.length && onAsk()}>
            {ready.length ? `Schedule ${plural(ready.length, 'post')}` : 'Schedule'}
          </Button>
        </>
      )}
      <ErrorBox message={error} />
    </div>
  );
}
