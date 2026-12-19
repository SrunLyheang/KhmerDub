import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Account, MovieTitles, Platform, PlannedPost, TiktokMode } from '../../api/types.js';
import { aiHint, atIso, bestTimeChips, platformsFor, captionsProblem, isoDay, MOVABLE, pad, PLATFORM_NAMES, sendLabel, tiktokTooLong, whenText } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { PostStatePill } from '../../ui/PostStatePill.js';
import { Segmented } from '../../ui/Segmented.js';
import { Switch } from '../../ui/Switch.js';
import { applySchedule, loadSchedule, scheduleStore } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { useMovieProgress } from '../../state/movie.js';
import { plural } from '../../logic/format.js';
import { useAction } from '../../state/useAction.js';
import { useOnChange } from '../../state/useOnChange.js';
import { TitlesBox } from './TitlesBox.js';
import { FullTitleCheck, PlatformTexts } from '../shared/PlatformTexts.js';
import { BeforeItGoes, BestTimeChips, PlatformCard, type Check } from '../shared/PostParts.js';
import { SPEEDS } from '../../state/prefs.js';
import { Select } from '../../ui/Select.js';
import { CoverSection } from '../movie/CoverSection.js';

export function TiktokTag({ draft }: { draft: boolean }) {
  return draft ? <Pill icon="inbox">Draft</Pill> : <Pill tone="success" icon="globe">Public</Pill>;
}

// One planned post. A post not yet with Zernio can be moved, sent elsewhere, recaptioned or removed (it goes back to
// draft); one Zernio has shows where it went, read only. The parent remounts this with a new key when the post
// changes.
export function PostEditor({ post, titles, accounts, durationSec, wide = false, onClose, onDirty }: { post: PlannedPost; titles: MovieTitles | null; accounts: Account[]; durationSec: number; wide?: boolean; onClose: () => void; onDirty?: (dirty: boolean) => void }) {
  const at = new Date(post.at);
  const [day, setDay] = useState(isoDay(at));
  const [time, setTime] = useState(`${pad(at.getHours())}:${pad(at.getMinutes())}`);
  const [platforms, setPlatforms] = useState<Platform[]>(post.platforms);
  const [tiktok, setTiktok] = useState<TiktokMode | null>(post.tiktok);
  const [ytNoMusic, setYtNoMusic] = useState(post.ytNoMusic === true);
  const [ytShort, setYtShort] = useState(post.ytShort === true);
  const [ytLong, setYtLong] = useState(post.ytLong === true);
  const [fbDraft, setFbDraft] = useState(post.fbDraft === true);
  const [ytDraft, setYtDraft] = useState(post.ytDraft === true);
  const [ai, setAi] = useState(post.ai);
  const [captions, setCaptions] = useState<Partial<Record<Platform, string>>>(post.captions ?? {});
  const [speed, setSpeed] = useState(post.speed ?? '1');
  const [ask, setAsk] = useState(false);
  const [keeping, setKeeping] = useState(0);
  const [keepErrors, setKeepErrors] = useState<Record<string, string>>({});
  const keepError = Object.values(keepErrors)[0] ?? null;
  const keepQueue = useRef<Promise<void>>(Promise.resolve()); // Choices go one after another, so an older one never lands last
  const vid = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (vid.current) vid.current.defaultPlaybackRate = vid.current.playbackRate = Number(speed);
  }, [speed]);
  const editable = MOVABLE.has(post.state);
  const dirty = editable && (keeping > 0 || keepError !== null || day !== isoDay(at) || time !== `${pad(at.getHours())}:${pad(at.getMinutes())}` || JSON.stringify(captions) !== JSON.stringify(post.captions ?? {}) ||
    (post.state !== 'draft' && JSON.stringify([platforms, tiktok, ytShort, ytLong, ytNoMusic, fbDraft, ytDraft, ai, speed]) !== JSON.stringify([post.platforms, post.tiktok, post.ytShort === true, post.ytLong === true, post.ytNoMusic === true, post.fbDraft === true, post.ytDraft === true, post.ai, post.speed ?? '1'])));
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty]);
  useEffect(() => () => {
    onDirty?.(false);
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const problem = captionsProblem(captions, platforms);
  const allowed = platformsFor(post.ep, post.onePart);
  const connected = (p: Platform) => accounts.filter((a) => a.platform === p);
  const best = useStore(scheduleStore, (s) => s.data?.insights.best) ?? {};
  const hasCover = useStore(scheduleStore, (s) => !!s.data?.parts.find((x) => x.videoId === post.videoId && x.ep === post.ep)?.coverAt);
  const severe = useMovieProgress(post.videoId).progress?.episodes.find((e) => e.id === post.ep)?.auditSevere;

  // A draft keeps each choice (platforms, speed, switches) the moment it is picked, so Schedule sends what the editor
  // shows. A queued or sent post is left alone (saving would put it back to draft), Save does that. Until the server
  // has a choice it counts as not saved (dirty), so Schedule asks first; a failed one shows why.
  const keep = (fields: api.PostFields) => {
    if (post.state !== 'draft') return;
    setKeeping((n) => n + 1);
    const keys = Object.keys(fields);
    const without = (errs: Record<string, string>) => Object.fromEntries(Object.entries(errs).filter(([k]) => !keys.includes(k)));
    keepQueue.current = keepQueue.current.then(() => api.changePost(post.id, fields).then(
      (d) => { applySchedule(d); setKeepErrors(without); },
      (e: Error) => setKeepErrors((errs) => ({ ...without(errs), ...Object.fromEntries(keys.map((k) => [k, `That choice wasn't saved: ${e.message} Press Save to try again.`])) })),
    )).finally(() => setKeeping((n) => n - 1));
  };
  const pickSpeed = (v: string) => {
    setSpeed(v);
    keep({ speed: v });
  };

  const save = useAction(async () => {
    if (problem) throw new Error(problem);
    const [h, m] = time.split(':').map(Number);
    applySchedule(await api.changePost(post.id, { at: atIso(day, (h ?? 0) * 60 + (m ?? 0)), platforms, tiktok: platforms.includes('tiktok') ? tiktok : null, ai, captions: Object.fromEntries(platforms.map((p) => [p, captions[p]])), speed, ytShort, ytLong, ytNoMusic, fbDraft, ytDraft }));
    setKeepErrors({});
    return post.state === 'draft' ? 'Draft saved.' : 'Saved as a draft. Press Schedule to send it again.';
  });
  const firstMinutes = useAction(async () => {
    applySchedule(await api.postFirstMinutes(post.id));
    return 'Sending YouTube the first 3 minutes.';
  });
  const remove = useAction(async () => {
    applySchedule(await api.removePost(post.id));
    onClose();
    return 'Post removed from the plan.';
  });

  const rewrite = useAction(async () => {
    const r = await api.renderCaption(post.videoId, post.ep, true);
    setCaptions(r.captions);
    await loadSchedule();
    return 'Titles written. Press Save to keep them.';
  });

  useOnChange(titles?.at, () => {
    if (editable) void api.renderCaption(post.videoId, post.ep).then((r) => setCaptions(r.captions), () => {});
  });

  const toggle = (p: Platform) => {
    const next = platforms.includes(p) ? platforms.filter((x) => x !== p) : allowed.filter((x) => x === p || platforms.includes(x));
    setPlatforms(next);
    keep({ platforms: next, tiktok: next.includes('tiktok') ? tiktok : null });
  };

  const chips = bestTimeChips(best, platforms);
  const when = new Date(`${day}T${time || '00:00'}`);
  const saveWords = sendLabel('schedule', Math.max(1, platforms.length), when);
  const checks: Check[] = [
    hasCover || post.ep === 'full' ? { ok: true, text: 'Cover set, with its part number' } : { ok: false, text: 'No cover: it goes out without one.', link: { href: `#movie/${post.videoId}/post/${post.ep}`, label: 'Add a cover' } },
    problem ? { ok: false, text: problem } : platforms.length ? { ok: true, text: `Texts written for ${plural(platforms.length, 'platform')}` } : { ok: false, text: 'No platform ticked yet: Schedule asks for one' },
    ...(severe === undefined ? [] : [severe > 0 ? { ok: false, text: `Sync: ${plural(severe, 'place')} over a second off`, link: { href: `#movie/${post.videoId}/sync/${post.ep}`, label: 'See what is wrong' } } : { ok: true, text: 'Sync: no places over a second off' }]),
    accounts.length ? { ok: true, text: `Zernio connected · ${plural(accounts.length, 'account')}` } : { ok: false, text: 'Zernio: no account connected', link: { href: '#settings/keys', label: 'Settings' } },
  ];
  return (
    <Card
      id="post-editor"
      title={post.partTitle}
      actions={
        <>
          <PostStatePill state={post.state} />
          <Button kind="ghost" icon="x" ariaLabel="Close" onClick={onClose} />
        </>
      }
    >
      <p class="sch-editor-movie" title={post.title}>{post.title}</p>
      <p class="hint">
        {whenText(at)}
        {` · Video ${Number(speed)}×`}
        {post.holdUntil && ` · sent to Zernio from ${whenText(new Date(post.holdUntil))} (Zernio takes posts up to 7 days ahead)`}
        {post.sourceUrl && /^https?:\/\//.test(post.sourceUrl) && (
          <>
            {' · '}
            <a href={post.sourceUrl} target="_blank" rel="noopener">
              Original <Icon name="link" size={12} />
            </a>
          </>
        )}
      </p>
      {/* preload none: the full movie is joined from its parts on first request, so only do that when Play is pressed */}
      <video ref={vid} class="sch-editor-video" controls playsInline preload="none" src={post.ep === 'full' ? `/files/${encodeURIComponent(post.videoId)}/full.mp4` : api.fileUrl(post.videoId, post.ep, `${post.ep}.mp4`)} />
      {post.error && <ErrorBox message={post.error} />}
      {post.shortFailed && (
        <Button icon="redo" busy={firstMinutes.busy} busyLabel="Sending…" onClick={() => void firstMinutes.run()}>Post with the first 3 minutes</Button>
      )}
      {firstMinutes.error && <ErrorBox message={firstMinutes.error} />}
      {post.results.length > 0 && (
        <ul class="sch-results">
          {post.results.map((r, i) => (
            <li key={i}>
              <strong>{PLATFORM_NAMES[r.platform]}</strong> <span class="hint">{r.username}</span> <Pill tone={r.status === 'posted' ? 'success' : r.status === 'failed' ? 'error' : 'accent'}>{r.status}</Pill>{' '}
              {r.platform === 'tiktok' && r.status !== 'failed' && <TiktokTag draft={r.draft} />}{' '}
              {r.url && (
                <a href={r.url} target="_blank" rel="noopener">
                  Open <Icon name="link" size={12} />
                </a>
              )}
              {r.error && <span class="field-error">{r.error}</span>}
            </li>
          ))}
        </ul>
      )}
      {!editable ? (
        <p class="hint">{post.state === 'posted' ? 'This post is live.' : 'Zernio has this post and sends it at its time. Change or cancel it on zernio.com.'}</p>
      ) : (
        <form class="sch-form posteditor" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
          <Field label="Video speed" id="sch-speed" hint="This speed is used in the video sent to each platform. The preview plays at it.">
            <Select id="sch-speed" value={speed} ariaLabel="Video speed" options={SPEEDS.map((s) => ({ value: s, label: `${Number(s)}×` }))} onChange={pickSpeed} />
          </Field>
          <div class="posteditor-cols">
            <div class="postcol">
              <div class="postcol-head">
                <h3>Where it goes</h3>
                <span class="hint">Each platform keeps its own options and its own text.</span>
              </div>
              {!accounts.length && <p class="hint">No account is connected in Zernio yet: you can plan now and connect one at zernio.com before it is sent.</p>}
              {allowed.includes('tiktok') && (
                <PlatformCard platform="tiktok" on={platforms.includes('tiktok')} onToggle={() => toggle('tiktok')} account={connected('tiktok').map((a) => a.username).join(', ') || 'not connected'}
                  summary={tiktok === null ? 'Public or draft?' : tiktok === 'draft' ? 'Draft' : ai ? 'Public · AI label' : 'Public'} summaryTone={tiktok === null ? 'warn' : 'muted'}>
                  <Field label="On TikTok" id="sch-tiktok" group hint={tiktok === 'draft' ? 'Sent to your TikTok app’s drafts right away when you press Schedule (a post more than 7 days away waits here until Zernio can take it), so you can pick a sound and post it there.' : tiktok === 'post' ? 'It goes out publicly at its time.' : 'Not chosen yet. You’ll be asked when you press Schedule.'}>
                    <Segmented name="sch-tiktok" label="On TikTok" value={tiktok} onChange={(v) => { setTiktok(v); keep({ tiktok: v }); }} options={[{ value: 'post', label: 'Post publicly' }, { value: 'draft', label: 'Save as draft' }]} />
                  </Field>
                  <Field label="AI-generated content" id="sch-ai" group hint={aiHint(tiktok, ai)}>
                    <Switch id="sch-ai-switch" checked={ai} onChange={(v) => { setAi(v); keep({ ai: v }); }} ariaLabel="AI-generated content on TikTok" />
                  </Field>
                  {tiktokTooLong(durationSec, speed) && (
                    <Callout tone="warn">At {Number(speed)}× this part is over 60 minutes, and TikTok takes videos up to 60 minutes: TikTok will fail. Pick a faster speed or untick TikTok.</Callout>
                  )}
                  <PlatformTexts id="sch-caption" videoId={post.videoId} ep={post.ep} platforms={['tiktok']} texts={captions} busy={rewrite.busy} onInput={(p, text) => setCaptions((c) => ({ ...c, [p]: text }))} />
                </PlatformCard>
              )}
              {allowed.includes('facebook') && (
                <PlatformCard platform="facebook" on={platforms.includes('facebook')} onToggle={() => toggle('facebook')} account={connected('facebook').map((a) => a.username).join(', ') || 'not connected'} summary={fbDraft ? 'Draft' : 'Published'}>
                  <Field label="Facebook draft" id="sch-fbdraft" group hint={fbDraft ? 'Not published. It waits in Facebook Publishing Tools (kept about 30 days): review it there and publish it yourself.' : 'Published to your Page at its time.'}>
                    <Switch id="sch-fbdraft-switch" checked={fbDraft} onChange={(v) => { setFbDraft(v); keep({ fbDraft: v }); }} ariaLabel="Save as a draft on Facebook" />
                  </Field>
                  <PlatformTexts id="sch-caption" videoId={post.videoId} ep={post.ep} platforms={['facebook']} texts={captions} busy={rewrite.busy} onInput={(p, text) => setCaptions((c) => ({ ...c, [p]: text }))} />
                </PlatformCard>
              )}
              {allowed.includes('youtube') && (
                <PlatformCard platform="youtube" on={platforms.includes('youtube')} onToggle={() => toggle('youtube')} account={connected('youtube').map((a) => a.username).join(', ') || 'not connected'}
                  summary={`${post.ep === 'full' ? 'Full video' : post.whole ? (ytShort ? 'Short' : 'Full video') : ytLong ? 'Normal video' : 'Short'} · ${ytDraft ? 'private' : 'public'}`}>
                  {post.ep !== 'full' && !post.whole && (
                    <Field label="On YouTube" id="sch-youtube" group hint={ytLong ? 'The whole part, as a normal YouTube video.' : 'A YouTube Short: cut to 3 minutes for YouTube only, the other platforms get the whole part.'}>
                      <Segmented name="sch-youtube" label="On YouTube" value={ytLong ? 'full' : 'short'} onChange={(v) => { setYtLong(v === 'full'); keep({ ytLong: v === 'full' }); }} options={[{ value: 'short', label: 'Shorts' }, { value: 'full', label: 'Normal video' }]} />
                    </Field>
                  )}
                  {post.ep !== 'full' && post.whole && (
                    <Field label="On YouTube" id="sch-youtube" group hint={ytShort ? 'Cut to its best 3 minutes for YouTube only: the other platforms get the whole video.' : 'The whole movie, at its full length.'}>
                      <Segmented name="sch-youtube" label="On YouTube" value={ytShort ? 'short' : 'full'} onChange={(v) => { setYtShort(v === 'short'); keep({ ytShort: v === 'short' }); }} options={[{ value: 'full', label: 'Full video' }, { value: 'short', label: 'Shorts' }]} />
                    </Field>
                  )}
                  {post.ep !== 'full' && (ytShort || (!post.whole && !ytLong)) && (
                    <Field label="YouTube sound" id="sch-ytmusic" group hint={ytNoMusic ? 'YouTube gets the Khmer voice only, with no background music.' : 'The same sound as the other platforms.'}>
                      <Segmented name="sch-ytmusic" label="YouTube sound" value={ytNoMusic ? 'none' : 'music'} onChange={(v) => { setYtNoMusic(v === 'none'); keep({ ytNoMusic: v === 'none' }); }} options={[{ value: 'music', label: 'With music' }, { value: 'none', label: 'No music' }]} />
                    </Field>
                  )}
                  {wide && post.ep !== 'full' && (ytShort || (!post.whole && !ytLong)) && (
                    <Callout tone="warn" title="This part is wide, not vertical">
                      YouTube only lists a vertical or square video as a Short. When it posts, YouTube gets a copy in a tall 9:16 frame with a blurred background (the Fill effect). The other platforms keep the original.
                    </Callout>
                  )}
                  <Field label="YouTube private" id="sch-ytdraft" group hint={ytDraft ? 'Uploaded as Private with its title and description. Make it public in YouTube Studio when you are ready.' : 'Public at its time.'}>
                    <Switch id="sch-ytdraft-switch" checked={ytDraft} onChange={(v) => { setYtDraft(v); keep({ ytDraft: v }); }} ariaLabel="Upload privately to YouTube" />
                  </Field>
                  <PlatformTexts id="sch-caption" videoId={post.videoId} ep={post.ep} platforms={['youtube']} texts={captions} busy={rewrite.busy} onInput={(p, text) => setCaptions((c) => ({ ...c, [p]: text }))} />
                </PlatformCard>
              )}
              {!platforms.length && <p class="hint">Tick a platform to see its post text.</p>}
              {(post.whole || post.ep === 'full') && <FullTitleCheck platforms={platforms} texts={captions} busy={rewrite.busy} onInput={(p, text) => setCaptions((c) => ({ ...c, [p]: text }))} />}
              <div class="post-titles">
                <TitlesBox videoId={post.videoId} titles={titles} />
                <div class="btn-row">
                  <Button size="sm" icon="sparkles" busy={rewrite.busy} busyLabel="Writing…" onClick={() => void rewrite.run()}>Write titles with DeepSeek</Button>
                  <Button kind="link" href="#settings/captions">Caption style</Button>
                </div>
                <ErrorBox message={rewrite.error} />
              </div>
            </div>
            <div class="postcol postside">
              <section class="card">
                <h3 class="mono-label">When</h3>
                <div class="sch-form-row">
                  <Field label="Day" id="sch-day">
                    <input id="sch-day" type="date" value={day} min={isoDay(new Date())} onInput={(e) => setDay(e.currentTarget.value)} required />
                  </Field>
                  <Field label="Time" id="sch-time">
                    <input id="sch-time" type="time" step={300} value={time} onInput={(e) => setTime(e.currentTarget.value)} required />
                  </Field>
                </div>
                <BestTimeChips id="sch-best" times={chips.times} from={chips.from} value={time} onPick={setTime} />
              </section>
              <BeforeItGoes items={checks} />
              {/* Owner, 2026-11-10: the movie's cover here too, with its landscape picture for YouTube. It saves at once (per movie, not per post). */}
              {editable && <CoverSection videoId={post.videoId} showParts={false} perMovie />}
              {ask ? (
                <Confirm text="Remove this post from the plan? The part itself is kept." yesLabel="Yes, remove" busyLabel="Removing…" busy={remove.busy} onYes={() => void remove.run()} onNo={() => setAsk(false)} error={remove.error} />
              ) : (
                <>
                  <Button kind="primary" size="big" type="submit" icon="check" busy={save.busy} busyLabel="Saving…">{saveWords}</Button>
                  <p class="hint">{post.state !== 'draft' ? 'Saving puts it back to draft: nothing is sent until you press Schedule again.' : 'Kept as a draft on the week. Nothing is sent until you press Schedule at the top of this page.'}</p>
                  <div class="btn-row postside-actions">
                    <Button kind="ghost" icon="x" onClick={onClose}>Cancel</Button>
                    <Button kind="danger" icon="trash" onClick={() => setAsk(true)}>Remove</Button>
                  </div>
                </>
              )}
              <ErrorBox message={save.error || keepError || ''} />
            </div>
          </div>
        </form>
      )}
    </Card>
  );
}
