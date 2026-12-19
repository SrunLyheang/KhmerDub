import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Platform, TiktokMode } from '../../api/types.js';
import { aiHint, atIso, bestTimeChips, captionsProblem, isoDay, MOVABLE, partPlatforms, PLATFORMS, PLATFORM_NAMES, sendLabel, SHORTS_MAX_SEC, whenText } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { FullTitleCheck, PlatformTexts } from '../shared/PlatformTexts.js';
import { BeforeItGoes, BestTimeChips, PlatformCard, type Check } from '../shared/PostParts.js';
import { TitlesBox } from '../schedule/TitlesBox.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { Segmented } from '../../ui/Segmented.js';
import { Switch } from '../../ui/Switch.js';
import { applySchedule, scheduleStore, useScheduleRefresh } from '../../state/schedule.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { useOnChange } from '../../state/useOnChange.js';
import { toast } from '../../state/toast.js';
import { SPEEDS } from '../../state/prefs.js';
import { navigate } from '../../router.js';
import { Select } from '../../ui/Select.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { PostStatePill } from '../../ui/PostStatePill.js';
import { Callout } from '../../ui/Callout.js';
import { watchFull } from '../../ui/PostProgress.js';
import { useMovieProgress } from '../../state/movie.js';
import { clock, plural } from '../../logic/format.js';

const LEAD_MS = 60_000;
const ON_WORD = { sent: 'posted', marked: 'marked posted', planned: 'planned' } as const;

export function PostNow({ videoId, ep, partTitle, onClose, cover }: { videoId: string; ep: string; partTitle: string; onClose: () => void; cover?: ComponentChildren }) {
  const severe = useMovieProgress(videoId).progress?.episodes.find((e) => e.id === ep)?.auditSevere ?? 0;
  useScheduleRefresh();
  const accounts = useStore(scheduleStore, (s) => s.data?.setup.accounts) ?? [];
  const noCover = useStore(scheduleStore, (s) => !!s.data && !s.data.parts.find((p) => p.videoId === videoId && p.ep === ep)?.coverAt);
  const uploading = useStore(scheduleStore, (s) => !!s.data?.plan.posts.some((p) => p.videoId === videoId && p.ep === ep && p.state === 'sending'));
  const single = useStore(scheduleStore, (s) => !!s.data?.parts.find((p) => p.videoId === videoId && p.ep === ep)?.whole);
  const durationSec = useStore(scheduleStore, (s) => s.data?.parts.find((p) => p.videoId === videoId && p.ep === ep)?.durationSec ?? Infinity);
  const wide = useStore(scheduleStore, (s) => !!s.data?.parts.find((p) => p.videoId === videoId && p.ep === ep)?.wide);
  const [noMusic, setNoMusic] = useState(false);
  const [asShort, setAsShort] = useState(false);
  const short = !single || asShort;
  const shortLabel = short || durationSec <= SHORTS_MAX_SEC;
  const cutLabel = short && durationSec > SHORTS_MAX_SEC;
  const connected = (single || short ?([...PLATFORMS, 'youtube'] as Platform[]) : PLATFORMS).filter((p) => accounts.some((a) => a.platform === p));
  const [picked, setPicked] = useState<Platform[] | null>(null);
  const part = useStore(scheduleStore, (s) => s.data?.parts.find((p) => p.videoId === videoId && p.ep === ep));
  const posts = useStore(scheduleStore, (s) => s.data?.plan.posts) ?? [];
  const on = part ? partPlatforms(part, posts, connected).filter((x) => x.on) : [];
  const taken = on.map((x) => x.platform);
  const platforms = picked ?? connected.filter((p) => !taken.includes(p));
  const again = on.filter((x) => platforms.includes(x.platform));
  const planPlatforms = platforms.filter((p) => p !== 'youtube' || short);
  const [tiktok, setTiktok] = useState<TiktokMode | null>(null);
  const [fbDraft, setFbDraft] = useState(false);
  const [ytDraft, setYtDraft] = useState(false);
  const [ai, setAi] = useState(true);
  const [speed, setSpeed] = useState('1');
  const [captions, setCaptions] = useState<Partial<Record<Platform, string>>>({});
  const [sentTo, setSentTo] = useState<Platform[] | null>(null);
  const [postId, setPostId] = useState<string | null>(null);
  const sentPost = useStore(scheduleStore, (s) => s.data?.plan.posts.find((p) => p.id === postId));
  const [full, setFull] = useState<{ state: 'sending' | 'posted' | 'failed'; error: string | null } | null>(null);
  useEffect(() => {
    if (full?.state !== 'sending') return;
    const t = setInterval(() => void api.viewFull(videoId).then(({ posts, busy }) => {
      if (busy || posts.some((p) => p.status === 'posting' || p.status === 'processing')) return;
      const bad = posts.find((p) => p.status === 'failed');
      setFull(bad ? { state: 'failed', error: bad.error ?? 'YouTube refused the video.' } : { state: 'posted', error: null });
    }, () => {}), 5000);
    return () => clearInterval(t);
  }, [full?.state]);
  const states = [...(postId ? [sentPost?.state] : []), ...(full ? [full.state] : [])];
  const state = states.includes('failed') ? 'failed' : states.length && states.every((s) => s === 'posted') ? 'posted' : states.find((s) => s !== 'posted') ?? 'sending';
  const pending = !!sentTo && state !== 'posted' && state !== 'failed';
  const [copied, setCopied] = useState<boolean | null>(null);
  const problem = captionsProblem(captions, platforms);
  const toggle = (p: Platform) => setPicked(platforms.includes(p) ? platforms.filter((x) => x !== p) : [...platforms, p]);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [day, setDay] = useState(isoDay(new Date(Date.now() + 86_400_000)));
  const [time, setTime] = useState('18:00');
  const planMin = (Number(time.split(':')[0]) || 0) * 60 + (Number(time.split(':')[1]) || 0);
  const planAt = atIso(day, planMin);
  const best = useStore(scheduleStore, (s) => s.data?.insights.best) ?? {};
  const chips = bestTimeChips(best, planPlatforms);
  const titles = useStore(scheduleStore, (s) => s.data?.titles[videoId] ?? null);
  const planned = posts.find((p) => p.videoId === videoId && p.ep === ep && !p.immediate && MOVABLE.has(p.state) && p.state !== 'sending');
  const [askRemove, setAskRemove] = useState(false);
  const remove = useAction(async () => {
    applySchedule(await api.removePost(planned!.id));
    setAskRemove(false);
    return 'Post removed from the plan.';
  });
  const vid = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (vid.current) vid.current.defaultPlaybackRate = vid.current.playbackRate = Number(speed);
  }, [speed]);
  const write = useAction(async (titles: boolean) => {
    const r = await api.renderCaption(videoId, ep, titles);
    setCaptions(r.captions);
    setCopied(null);
  });
  const ready = platforms.length > 0 && (!platforms.includes('tiktok') || tiktok !== null) && !problem && !write.busy;
  useEffect(() => { void write.run(false); }, []);
  useOnChange(titles?.at, () => void write.run(false));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText((captions.tiktok ?? '').trim());
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const plan = useAction(async () => {
    if (problem) throw new Error(problem);
    const added = await api.addPost(videoId, ep, { at: planAt, platforms: planPlatforms, tiktok: planPlatforms.includes('tiktok') ? tiktok : null, ai, captions, speed, ...(single && asShort ? { ytShort: true } : {}), ...(short && noMusic ? { ytNoMusic: true } : {}), ...(fbDraft ? { fbDraft: true } : {}), ...(ytDraft ? { ytDraft: true } : {}) });
    applySchedule(added);
    navigate({ name: 'schedule' });
  });

  const send = useAction(async () => {
    if (problem) throw new Error(problem);
    const d = new Date(Date.now() + LEAD_MS);
    const at = atIso(isoDay(d), d.getHours() * 60 + d.getMinutes());
    const others = platforms.filter((p) => p !== 'youtube' || short);
    if (others.length) await sendOthers(others, at);
    if (platforms.includes('youtube') && !short) {
      try {
        await api.postFull(videoId, false, speed, captions.youtube, false, ytDraft);
      } catch (e) {
        if (!others.length) throw e;
        toast(`Sent to ${others.map((p) => PLATFORM_NAMES[p]).join(', ')}, but not to YouTube: ${(e as Error).message}`, { kind: 'error' });
        onClose();
        return;
      }
      watchFull(videoId, partTitle);
      setFull({ state: 'sending', error: null });
    }
    setSentTo(platforms);
  });

  async function sendOthers(platforms: Platform[], at: string) {
    const added = await api.addPost(videoId, ep, { at, platforms, tiktok: platforms.includes('tiktok') ? tiktok : null, ai, captions, speed, immediate: true, ...(single && asShort ? { ytShort: true } : {}), ...(short && noMusic ? { ytNoMusic: true } : {}), ...(fbDraft ? { fbDraft: true } : {}), ...(ytDraft ? { ytDraft: true } : {}) });
    applySchedule(added);
    const id = added.postId;
    setPostId(id);
    try {
      applySchedule(await api.confirmPosts(null, [id]));
    } catch (e) {
      const now = await api.getSchedule().catch(() => null);
      if (!now) throw new Error(`${(e as Error).message} Check Schedule before trying again: it may be on its way.`);
      applySchedule(now);
      const post = now.plan.posts.find((p) => p.id === id);
      if (!post || post.state === 'failed') throw e;
      if (post.state === 'draft') {
        const removed = await api.removePost(id).then(applySchedule, () => false);
        if (removed === false) throw new Error(`${(e as Error).message} The draft is still on Schedule: remove it or send it from there.`);
        throw e;
      }
    }
  }

  const length = durationSec !== Infinity && durationSec > 0 ? (Number(speed) === 1 ? clock(durationSec) : `${clock(durationSec)} → ${clock(durationSec / Number(speed))}`) : '';
  const left = (
    <div class="postcol">
      <Card title="Video" actions={length && <span class="mono hint">{length}</span>}>
        <video ref={vid} class="post-video" controls playsInline preload="metadata" src={api.fileUrl(videoId, ep, `${ep}.mp4`)} />
        <Field label="Video speed" id={`pn-speed-${videoId}-${ep}`} hint="This speed is used in the video sent to each platform. The preview plays at it.">
          <Select id={`pn-speed-${videoId}-${ep}`} value={speed} ariaLabel="Video speed" options={SPEEDS.map((s) => ({ value: s, label: `${Number(s)}×` }))} onChange={setSpeed} />
        </Field>
      </Card>
      {cover}
    </div>
  );
  const names = (p: Platform) => accounts.filter((a) => a.platform === p).map((a) => a.username).join(', ');
  const already = (p: Platform) => (taken.includes(p) ? <> · already {ON_WORD[on.find((x) => x.platform === p)!.on!]}</> : null);
  const nowDate = new Date(`${day}T${time || '00:00'}`);
  const sendCount = mode === 'now' ? platforms.length : planPlatforms.length;
  const checks: Check[] = [
    noCover ? { ok: false, text: 'This part has no cover and will go out without one. Add a cover in the Cover section first.' } : { ok: true, text: 'Cover set, with its part number' },
    problem ? { ok: false, text: problem } : platforms.length ? { ok: true, text: `Texts written for ${plural(platforms.length, 'platform')}` } : { ok: false, text: 'No platform ticked yet' },
    severe > 0 ? { ok: false, text: `Sync: ${plural(severe, 'place')} over a second off`, link: { href: `#movie/${videoId}/sync/${ep}`, label: 'See what is wrong' } } : { ok: true, text: 'Sync: no places over a second off' },
    accounts.length ? { ok: true, text: `Zernio connected · ${plural(accounts.length, 'account')}` } : { ok: false, text: 'Zernio: no account connected', link: { href: '#settings/keys', label: 'Settings' } },
  ];
  if (sentTo) {
    return (
      <div class="postcols">
      {left}
      <div class="postnow postnow-sent postcols-span" role="status">
        <p>
          {state === 'posted' ? <Icon name="check" size={16} /> : state === 'failed' ? <Icon name="alert" size={16} /> : <span class="spin" aria-hidden="true" />}{' '}
          <b>{partTitle}</b> {state === 'posted' ? 'is posted' : state === 'failed' ? 'failed to post' : uploading ? 'is uploading to Zernio…' : 'is on its way'} ({sentTo.map((p) => PLATFORM_NAMES[p]).join(', ')}). {sentPost && <PostStatePill state={sentPost.state} />}
        </p>
        {pending && (
          <Callout tone="info" title="This can take several minutes">
            The video is uploaded to YouTube and the texts are written by DeepSeek before it goes out. Keep the app running: restarting it cuts the send off.
          </Callout>
        )}
        {state === 'failed' && (
          <Callout tone="error" title="This post failed">
            {sentPost?.error || full?.error || 'The send failed.'}
          </Callout>
        )}
        {sentPost && sentPost.results.length > 0 && (
          <ul class="sch-results">
            {sentPost.results.map((r, i) => (
              <li key={i}>
                <strong>{PLATFORM_NAMES[r.platform]}</strong> <Pill tone={r.status === 'posted' ? 'success' : r.status === 'failed' ? 'error' : 'accent'}>{r.status}</Pill>{' '}
                {r.url && <a href={r.url} target="_blank" rel="noopener">Open <Icon name="link" size={12} /></a>}
                {r.error && <span class="field-error">{r.error}</span>}
              </li>
            ))}
          </ul>
        )}
        <p class="hint">{state === 'posted' ? 'Every platform has it.' : 'Each platform takes a few minutes. This updates by itself; you can also follow it on '}{state !== 'posted' && <a href="#schedule">Schedule</a>}{state !== 'posted' && '.'}</p>
        <div class="confirm-actions">
          {state === 'failed' && <Button icon="redo" onClick={() => { setSentTo(null); setPostId(null); setFull(null); }}>Try again</Button>}
          <Button icon="check" onClick={() => onClose()}>{pending ? 'Close (keeps sending)' : 'Done'}</Button>
        </div>
      </div>
      </div>
    );
  }
  return (
    <div class="postcols" role="group" aria-label={`Post ${partTitle}`}>
      {left}
      <div class="postcol">
        <div class="postcol-head">
          <h2>Where it goes</h2>
          <span class="hint">Each platform keeps its own options and its own text.</span>
        </div>
        {severe > 0 && (
          <Callout tone="warn" title="Check the sync first"
            actions={<><Button icon="clock" href={`#movie/${videoId}/sync/${ep}`}>See what is wrong</Button><Button kind="ghost" icon="alert" href={`#movie/${videoId}/report`}>All problems</Button></>}>
            {plural(severe, 'place')} in this part {severe === 1 ? 'is' : 'are'} over a second off, so the voice and the picture drift apart there. You can still post it.
          </Callout>
        )}
        {connected.length === 0 ? (
          <p class="hint">No account is connected in Zernio yet. Connect one at zernio.com, then try again.</p>
        ) : (
          <>
            {again.length > 0 && (
              <Callout tone="warn" title="Already on there">
                This part is already {again.map((x) => `${ON_WORD[x.on!]} on ${PLATFORM_NAMES[x.platform]}`).join(', ')}. Posting again puts a second copy there. Untick it unless that is what you want.
              </Callout>
            )}
            {connected.includes('tiktok') && (
              <PlatformCard platform="tiktok" on={platforms.includes('tiktok')} onToggle={() => toggle('tiktok')} account={names('tiktok')} note={already('tiktok')}
                summary={tiktok === null ? 'Public or draft?' : tiktok === 'draft' ? 'Draft' : ai ? 'Public · AI label' : 'Public'} summaryTone={tiktok === null ? 'warn' : 'muted'}>
                <Field label="On TikTok" id={`pn-tt-${videoId}-${ep}`} group>
                  <Segmented name={`pn-tt-${videoId}-${ep}`} label="On TikTok" value={tiktok} onChange={setTiktok} options={[{ value: 'post', label: 'Post publicly' }, { value: 'draft', label: 'Save as draft' }]} />
                </Field>
                <Field label="AI-generated content" id={`pn-ai-${videoId}-${ep}`} group hint={aiHint(tiktok, ai)}>
                  <Switch id={`pn-ai-switch-${videoId}-${ep}`} checked={ai} onChange={setAi} ariaLabel="AI-generated content on TikTok" />
                </Field>
                <PlatformTexts id={`pn-text-${videoId}-${ep}`} videoId={videoId} ep={ep} platforms={['tiktok']} texts={captions} busy={write.busy} onInput={(p, text) => { setCaptions((c) => ({ ...c, [p]: text })); setCopied(null); }} />
                {tiktok === 'draft' && captions.tiktok?.trim() && (
                  <div class="btn-row">
                    <Button size="sm" icon={copied ? 'check' : 'bookmark'} onClick={() => void copy()}>{copied === true ? 'Copied: paste it in TikTok' : copied === false ? "Couldn't copy: select it" : 'Copy TikTok text'}</Button>
                  </div>
                )}
              </PlatformCard>
            )}
            {connected.includes('facebook') && (
              <PlatformCard platform="facebook" on={platforms.includes('facebook')} onToggle={() => toggle('facebook')} account={names('facebook')} note={already('facebook')} summary={fbDraft ? 'Draft' : 'Published'}>
                <Field label="Facebook draft" id={`pn-fb-${videoId}-${ep}`} group hint={fbDraft ? 'Not published. It waits in Facebook Publishing Tools (kept about 30 days): review it there and publish it yourself.' : 'Published to your Page.'}>
                  <Switch id={`pn-fb-switch-${videoId}-${ep}`} checked={fbDraft} onChange={setFbDraft} ariaLabel="Save as a draft on Facebook" />
                </Field>
                <PlatformTexts id={`pn-text-${videoId}-${ep}`} videoId={videoId} ep={ep} platforms={['facebook']} texts={captions} busy={write.busy} onInput={(p, text) => { setCaptions((c) => ({ ...c, [p]: text })); setCopied(null); }} />
              </PlatformCard>
            )}
            {connected.includes('youtube') && (
              <PlatformCard platform="youtube" on={platforms.includes('youtube')} onToggle={() => toggle('youtube')} account={names('youtube')}
                note={<>{shortLabel && <> · posts as a YouTube Short{cutLabel ? ', cut to its best 3 minutes' : ''}</>}{already('youtube')}</>}
                summary={`${short ? 'Short' : 'Full video'} · ${ytDraft ? 'private' : 'public'}`}>
                {single && (
                  <Field label="On YouTube" id={`pn-yt-${videoId}-${ep}`} group hint={asShort ? 'Cut to its best 3 minutes for YouTube only: the other platforms get the whole video.' : 'The whole movie, at its full length.'}>
                    <Segmented name={`pn-yt-${videoId}-${ep}`} label="On YouTube" value={asShort ? 'short' : 'full'} onChange={(v) => setAsShort(v === 'short')} options={[{ value: 'full', label: 'Full video' }, { value: 'short', label: 'Shorts' }]} />
                  </Field>
                )}
                {short && (
                  <Field label="YouTube sound" id={`pn-ytm-${videoId}-${ep}`} group hint={noMusic ? 'YouTube gets the Khmer voice only, with no background music. The other platforms keep theirs.' : 'The same sound as the other platforms.'}>
                    <Segmented name={`pn-ytm-${videoId}-${ep}`} label="YouTube sound" value={noMusic ? 'none' : 'music'} onChange={(v) => setNoMusic(v === 'none')} options={[{ value: 'music', label: 'With music' }, { value: 'none', label: 'No music' }]} />
                  </Field>
                )}
                {short && wide && (
                  <Callout tone="warn" title="This part is wide, not vertical">
                    YouTube only lists a vertical or square video as a Short. If you post, YouTube gets a copy in a tall 9:16 frame with a blurred background (the Fill effect). The other platforms keep the original.
                  </Callout>
                )}
                <Field label="YouTube private" id={`pn-ytd-${videoId}-${ep}`} group hint={ytDraft ? 'Uploaded as Private with its title and description. Make it public in YouTube Studio when you are ready.' : 'Public as soon as it is up.'}>
                  <Switch id={`pn-ytd-switch-${videoId}-${ep}`} checked={ytDraft} onChange={setYtDraft} ariaLabel="Upload privately to YouTube" />
                </Field>
                <PlatformTexts id={`pn-text-${videoId}-${ep}`} videoId={videoId} ep={ep} platforms={['youtube']} texts={captions} busy={write.busy} onInput={(p, text) => { setCaptions((c) => ({ ...c, [p]: text })); setCopied(null); }} />
              </PlatformCard>
            )}
            {!platforms.length && <p class="hint">Tick a platform to see its post text.</p>}
            {single && !asShort && <FullTitleCheck platforms={platforms} texts={captions} busy={write.busy} onInput={(p, text) => { setCaptions((c) => ({ ...c, [p]: text })); setCopied(null); }} />}
            <div class="post-titles">
              <TitlesBox key={titles?.at ?? 'none'} videoId={videoId} titles={titles} />
              <div class="btn-row">
                <Button size="sm" icon="sparkles" busy={write.busy} busyLabel="Writing…" onClick={() => void write.run(true)}>Write titles with DeepSeek</Button>
                <Button kind="link" href="#settings/captions">Caption style</Button>
              </div>
              <ErrorBox message={write.error} />
            </div>
          </>
        )}
      </div>
      <aside class="postcol postside" aria-label="Send">
        <Card title="When" headingLevel={3}>
          <Segmented name={`pn-when-${videoId}-${ep}`} label="When" value={mode} onChange={setMode} options={[{ value: 'now', label: 'Post now' }, { value: 'schedule', label: 'Schedule' }]} />
          {mode === 'schedule' ? (
            <>
              <div class="sch-form-row">
                <Field label="Day" id={`pn-day-${videoId}-${ep}`}>
                  <input id={`pn-day-${videoId}-${ep}`} type="date" value={day} min={isoDay(new Date())} onInput={(e) => setDay(e.currentTarget.value)} required />
                </Field>
                <Field label="Time" id={`pn-time-${videoId}-${ep}`}>
                  <input id={`pn-time-${videoId}-${ep}`} type="time" step={300} value={time} onInput={(e) => setTime(e.currentTarget.value)} required />
                </Field>
              </div>
              <BestTimeChips id={`pn-best-${videoId}-${ep}`} times={chips.times} from={chips.from} value={time} onPick={setTime} />
              <p class="hint">Added to Schedule as a draft. You can still drag it to another time there.</p>
            </>
          ) : (
            <p class="hint">Sent right away to the ticked platforms. It can take several minutes; this page shows when each one is through.</p>
          )}
        </Card>
        <BeforeItGoes items={checks} />
        {mode === 'now' ? (
          <Button kind="primary" size="big" icon="send" busy={send.busy} busyLabel="Sending…" disabled={!ready || plan.busy} onClick={() => void send.run()}>{sendLabel('now', sendCount, nowDate)}</Button>
        ) : (
          <Button kind="primary" size="big" icon="calendar" busy={plan.busy} busyLabel="Planning…" disabled={!ready || send.busy || !planPlatforms.length || !day || !time} onClick={() => void plan.run()}>{sendLabel('schedule', sendCount, nowDate)}</Button>
        )}
        <p class="hint">
          {mode === 'schedule' && platforms.length > 0 && !planPlatforms.length ? 'Schedule has no YouTube full video: post it now instead.' : ready ? <>Will post to <b>{platforms.map((p) => PLATFORM_NAMES[p]).join(', ')}</b>{platforms.includes('tiktok') && <> (TikTok {tiktok === 'draft' ? 'saved as a draft' : 'public'})</>}{platforms.includes('facebook') && fbDraft && <> (Facebook as a draft)</>}{platforms.includes('youtube') && ytDraft && <> (YouTube private)</>} at <b>{Number(speed)}×</b>{noCover ? ', without a cover' : ''}.</> : problem || 'Pick a platform (and public or draft for TikTok), and write each text, to post.'}
        </p>
        {askRemove && planned ? (
          <Confirm text="Remove this post from the plan? The part itself is kept." yesLabel="Yes, remove" busyLabel="Removing…" busy={remove.busy} onYes={() => void remove.run()} onNo={() => setAskRemove(false)} error={remove.error} />
        ) : (
          <div class="btn-row postside-actions">
            <Button kind="ghost" icon="x" onClick={() => onClose()}>Cancel</Button>
            {planned && <Button kind="danger" icon="trash" onClick={() => setAskRemove(true)}>Remove</Button>}
          </div>
        )}
        {planned && !askRemove && <p class="hint">Remove takes the draft on {whenText(new Date(planned.at))} off the plan. The part itself is kept.</p>}
        <ErrorBox message={send.error || plan.error} />
      </aside>
    </div>
  );
}
