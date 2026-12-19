import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Episode, HistoryJob, Progress } from '../../api/types.js';
import { clock, lastLine, shortDate } from '../../logic/format.js';
import { partMark, type PartMark } from '../../logic/library.js';
import { STATUS_TONE, STATUS_WORD, stageWord } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Menu, type MenuItem } from '../../ui/Menu.js';
import { Pill, pillIcon } from '../../ui/Pill.js';
import { PartMarkPill } from '../../ui/PartMarkPill.js';
import { refreshLibrary } from '../../state/data.js';
import { copyKey, copyStore, downloadPart, inBackground, speedWord, type CopyJob } from '../../state/download.js';
import { liveStore } from '../../state/live.js';
import { playPart, playerStore } from '../../state/player.js';
import { makeParts } from '../../state/movie.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { planKey, type PartPlan } from '../../logic/posted.js';
import { usePartMarks } from '../../state/schedule.js';
import { auditWords } from '../../logic/syncReport.js';
import { RedoPart } from './RedoPart.js';
import { PartMusic } from './PartMusic.js';
import { CheckButton } from '../shared/CheckButton.js';

export function CopyJobs() {
  const jobs = useStore(copyStore, (s) => s.jobs);
  if (jobs.length === 0) return null;
  return <div class="copyjobs">{jobs.map((j) => <SpeedCopyScreen {...j} key={j.key} />)}</div>;
}

function SpeedCopyScreen({ videoId, ep, partTitle, partSec, speed, kind }: CopyJob) {
  const waits = useStore(liveStore, (s) => !!s.snap?.running);
  const name = [speed === '1' ? '' : speedWord(speed), kind].filter(Boolean).join(' ');
  const [start] = useState(Date.now);
  const [, tick] = useState(0);
  const [done, setDone] = useState<number | null>(null);
  const [first, setFirst] = useState<{ t: number; d: number } | null>(null);
  useEffect(() => {
    const t = setInterval(() => {
      tick((n) => n + 1);
      if (speed === '1') return;
      api.copyProgress(videoId, ep, speed).then((r) => {
        setDone(r.done);
        if (r.done !== null) setFirst((f) => f ?? { t: Date.now(), d: r.done! });
      }, () => {});
    }, 1000);
    return () => clearInterval(t);
  }, [videoId, ep, speed]);
  const moved = done !== null && first ? done - first.d : 0;
  const left = moved > 0.02 && first ? ((Date.now() - first.t) / 1000 / moved) * (1 - done!) : null;
  return (
    <div class="busy-card" role="status" aria-label={`Making the ${name} copy`}>
      {done === null && <span class="spin" aria-hidden="true" />}
      <strong>Making the {name} copy of {partTitle}…</strong>
      {done !== null && (
        <>
          <progress class="progressbar" max={1} value={done} aria-label={`${name} copy progress`} />
          <span class="num">{Math.floor(done * 100)}%{left !== null && ` · about ${clock(left)} left`}</span>
        </>
      )}
      <time class="num">{clock((Date.now() - start) / 1000)}</time>
      {waits && <p>A movie is being made right now, so this copy waits its turn.</p>}
      <p>{clock(partSec)} of video is made again. You can keep using the app; the download starts by itself. Don't close or reload this tab.</p>
    </div>
  );
}

function PartRow({ progress, ep, hist, plan, mark, isNext, anythingRuns }: { progress: Progress; ep: Episode; hist: HistoryJob['episodes'][number] | undefined; plan: PartPlan | undefined; mark: PartMark; isNext: boolean; anythingRuns: boolean }) {
  const speed = useStore(playerStore, (s) => s.speed);
  const [phase, setPhase] = useState<'making' | 'downloading'>('making');
  const id = progress.videoId;
  const n = Number(ep.id.slice(2));
  const key = copyKey(id, ep.id, speed);
  const making = useStore(copyStore, (s) => s.jobs.some((j) => j.key === key));
  const download = useAction(async () => {
    setPhase('making');
    const get = () => downloadPart(id, ep, speed, () => setPhase('downloading'));
    await (speed === '1' ? get() : inBackground({ key, videoId: id, ep: ep.id, partTitle: ep.title, partSec: ep.end - ep.start, speed }, get));
    return `Download started: ${ep.title}${speed === '1' ? '' : ` at ${speedWord(speed)}`}.`;
  });
  const posted = useAction(async (on: boolean) => {
    await api.setPosted(id, ep.id, on);
    await refreshLibrary();
  });
  const cliff = useAction(async () => {
    const r = await api.cliffhanger(id, ep.id);
    const a = document.createElement('a');
    a.href = api.fileUrl(id, ep.id, r.file);
    a.click();
    return `Ending after line ${r.n}: ${r.km} (${r.reason || 'picked by DeepSeek'})`;
  });
  const [redoAsk, setRedoAsk] = useState(false);
  // Places over a second off do not block posting, but the part no longer looks ready to go.
  const syncCheck = ep.status === 'done' && (ep.auditSevere ?? 0) > 0;
  const focusKey = `play-${id}-${ep.id}`;
  const label = ep.status === 'running' ? `Running · ${stageWord(ep.stage)}` : STATUS_WORD[ep.status];
  const tone = STATUS_TONE[ep.status];
  const postedAt = hist?.posted ?? (plan?.state === 'posted' ? plan.at : undefined);

  let actions;
  if (ep.status === 'done') {
    const more: MenuItem[] = [
      { label: 'Khmer subtitles (km.srt)', icon: 'download', href: api.fileUrl(id, ep.id, 'km.srt'), download: `${progress.title} - ${ep.title}.km.srt` },
      { label: 'Original subtitles (source.srt)', icon: 'download', href: api.fileUrl(id, ep.id, 'source.srt'), download: `${progress.title} - ${ep.title}.source.srt` },
      { label: 'Voice only, no music (m4a)', icon: 'download', href: api.fileUrl(id, ep.id, 'voice-only.m4a'), download: `${progress.title} - ${ep.title}.voice.m4a` },
      { label: 'Edit part', icon: 'sliders', href: `#movie/${id}/edit/${ep.id}` },
      { label: 'Fix lines', icon: 'sub', href: `#movie/${id}/lines/${ep.id}` },
      { label: 'Cut video', icon: 'scissors', href: `#movie/${id}/cut/${ep.id}` },
      { label: 'Make this part again', icon: 'redo', onSelect: () => setRedoAsk(true), disabled: anythingRuns, ...(anythingRuns ? { disabledReason: 'Wait until nothing is running.' } : {}) },
      ...(progress.episodes.length > 1 ? [{ label: cliff.busy ? 'Finding the ending…' : 'Cliffhanger ending', icon: 'sparkles' as const, onSelect: () => void cliff.run(), disabled: cliff.busy }] : []),
      { label: postedAt ? 'Mark as not posted' : 'Mark as posted', icon: 'check', onSelect: () => void posted.run(!postedAt), disabled: posted.busy || plan?.state === 'posted', ...(plan?.state === 'posted' ? { disabledReason: 'It was posted from Schedule.' } : {}) },
    ];
    actions = (
      <>
        <Button icon="play" focusKey={focusKey} onClick={() => playPart(id, ep.id, { title: progress.title, partTitle: ep.title }, { opener: focusKey })}>Play</Button>
        <Button icon="download" busy={download.busy || making} busyLabel={making || (phase === 'making' && speed !== '1') ? `Making ${speedWord(speed)} copy…` : 'Downloading…'} onClick={() => void download.run()}>
          {speed === '1' ? 'Download' : `Download ${speedWord(speed)}`}
        </Button>
        {!postedAt && !plan && <Button kind={isNext && !syncCheck ? 'primary' : 'secondary'} icon="send" href={`#movie/${id}/post/${ep.id}`}>{mark === 'failed' ? 'Try posting again' : 'Post now'}</Button>}
        {!postedAt && plan && plan.state !== 'posted' && <Button kind="ghost" icon="calendar" href="#schedule">Open in Schedule</Button>}
        <Menu label={`More actions for ${ep.title}`} items={more} />
      </>
    );
  } else if (ep.status === 'review') {
    actions = <CheckButton id={id} ep={ep.id} />;
  }
  return (
    <>
    <tr>
      <th scope="row" data-label="Part">
        {ep.title}
      </th>
      <td data-label="Length" class="num" title={`${clock(ep.start)}–${clock(ep.end)}`}>{clock(ep.end - ep.start)}</td>
      <td data-label="Status">
        {ep.status === 'done' ? (
          <PartMarkPill mark={mark} {...(postedAt ? { when: shortDate(postedAt) } : plan && plan.state !== 'posted' ? { when: shortDate(plan.at) } : {})} failedWhat="Post failed" what={mark === 'ready' && syncCheck ? 'Check sync first' : undefined} />
        ) : (
          <Pill tone={tone} icon={pillIcon(tone, label)} spinner={ep.status === 'running'}>{label}</Pill>
        )}
        {ep.status === 'done' && progress.options.audio.music && 'auto' in progress.options.audio.music && <PartMusic videoId={progress.videoId} ep={ep.id} />}
        {ep.status === 'failed' && <p class="rowerror">{lastLine(ep.error) || 'No reason was saved.'}</p>}
        {ep.status === 'done' && ep.audit && (
          <p class={ep.auditSevere ? 'rowerror' : 'hint'}>
            {auditWords(ep.audit)}. <a href={`#movie/${id}/sync/${ep.id}`}>See what is wrong</a> · <a href={`#movie/${id}/report`}>All problems</a>
          </p>
        )}
      </td>
      <td data-label="Actions">
        <div class="rowactions">{actions}</div>
        {redoAsk && <RedoPart videoId={id} ep={ep.id} partTitle={ep.title} ask onClose={() => setRedoAsk(false)} />}
        <ErrorBox message={download.error || posted.error || cliff.error} />
        {cliff.busy && (
          <div class="busy-screen" role="alertdialog" aria-modal="true" aria-live="polite" aria-label="Making the cliffhanger ending">
            <div class="busy-card">
              <span class="spin" aria-hidden="true" />
              <strong>Making the cliffhanger ending…</strong>
              <p>DeepSeek is picking the line, then the video is re-encoded. This can take a few minutes. Keep this page open.</p>
            </div>
          </div>
        )}
      </td>
    </tr>
    </>
  );
}

function NotMade({ progress, thisRuns }: { progress: Progress; thisRuns: boolean }) {
  const todo = progress.episodes.filter((e) => e.status !== 'done' && e.status !== 'running');
  const [picked, setPicked] = useState(() => new Set(todo.filter((e) => e.status !== 'cancelled').map((e) => e.id)));
  const make = useAction(() => makeParts(progress.videoId, progress.episodes, picked));
  if (todo.length === 0) return null;
  const count = todo.filter((e) => picked.has(e.id)).length;
  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  return (
    <details class="notmade" open>
      <summary>Not made yet ({todo.length})</summary>
      <div class="sch-checks">
        {todo.map((e) => (
          <label key={e.id} class="sch-check">
            <input type="checkbox" checked={picked.has(e.id)} onChange={() => toggle(e.id)} />
            <span>{e.title} <span class="hint num">{clock(e.end - e.start)}{e.status === 'cancelled' ? ' · skipped' : e.status === 'failed' ? ' · failed' : ''}</span></span>
          </label>
        ))}
      </div>
      <div class="btn-row">
        <Button kind="ghost" onClick={() => setPicked(new Set(todo.map((e) => e.id)))}>All</Button>
        <Button kind="ghost" onClick={() => setPicked(new Set())}>None</Button>
        <Button kind={count ? 'primary' : 'secondary'} icon={count ? 'play' : 'ban'} busy={make.busy} busyLabel={count ? 'Starting…' : 'Skipping…'} disabled={thisRuns} title={thisRuns ? 'Stop this movie first.' : undefined} onClick={() => void make.run()}>
          {count === todo.length ? `Make all (${count})` : count === 0 ? `Skip all (${todo.length})` : `Make ${count}, skip ${todo.length - count}`}
        </Button>
      </div>
      <ErrorBox message={make.error} />
    </details>
  );
}

export function PartsTable({ progress, job, anythingRuns, thisRuns }: { progress: Progress; job: HistoryJob | undefined; anythingRuns: boolean; thisRuns: boolean }) {
  const { plans, failedPosts } = usePartMarks();
  const plan = (ep: string) => plans.get(planKey(progress.videoId, ep));
  const nextId = progress.episodes.find((e) => e.status === 'done' && !job?.episodes.find((h) => h.id === e.id)?.posted && !plan(e.id))?.id;
  if (progress.episodes.length === 0) return null;
  return (
    <section class="card" aria-labelledby="parts-h">
      <header class="card-head">
        <h2 id="parts-h">Parts</h2>
      </header>
      <NotMade progress={progress} thisRuns={thisRuns} />
      <div class="tablewrap">
        <table class="parts">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Length</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {progress.episodes.map((e) => (
              <PartRow key={e.id} progress={progress} ep={e} hist={job?.episodes.find((h) => h.id === e.id)} plan={plan(e.id)} mark={partMark(progress.videoId, { id: e.id, title: e.title, status: e.status, speeds: [], ...(job?.episodes.find((h) => h.id === e.id)?.posted ? { posted: job.episodes.find((h) => h.id === e.id)!.posted! } : {}) }, plans, failedPosts)} isNext={e.id === nextId} anythingRuns={anythingRuns} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
