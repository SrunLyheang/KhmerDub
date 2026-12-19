import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Episode, Progress, Snapshot } from '../../api/types.js';
import { about, partNo } from '../../logic/format.js';
import { activeParts, modelDownload, movieStatus, phase, stageWord, STATUS_WORD, stepOf, STEPS } from '../../logic/status.js';
import { TitleEn } from '../../ui/TitleEn.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Confirm } from '../../ui/Confirm.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill, StatusPill } from '../../ui/Pill.js';
import { Poster } from '../../ui/Poster.js';
import { RunClock } from '../../ui/RunClock.js';
import { Stepper } from '../../ui/Stepper.js';
import { LoadBar } from '../shared/DownloadOnly.js';
import { dataStore } from '../../state/data.js';
import { resumeMovie } from '../../state/movie.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { useInbox } from '../../state/useInbox.js';
import { PartDots } from './PartDots.js';

type RunProps = { snap: Snapshot; progress: Progress | null };

function runInfo(snap: Snapshot, progress: Progress | null) {
  const all = progress?.episodes ?? [];
  const eps = activeParts(all);
  const run = eps.find((e) => e.status === 'running');
  const row = snap.queue.items.find((i) => i.videoId === progress?.videoId && i.etaSec !== undefined);
  const dl = modelDownload(run?.detail, run?.stage);
  const eta = row?.etaSec;
  const left = dl
    ? { label: 'Model download', text: dl.leftSec !== undefined ? `${about(dl.leftSec)} left` : 'time left unknown' }
    : eta !== undefined ? { label: 'Movie left', text: eta < 60 ? 'under a minute left' : `${about(eta)} left` } : undefined;
  return {
    dl,
    left,
    testRun: progress?.testPart === 'waiting',
    all,
    eps,
    done: eps.filter((e) => e.status === 'done').length,
    run,
    pct: row?.pct,
    step: run ? stepOf(run.stage) : -1,
    first: eps[0],
  };
}

export function RunHead({ snap, progress }: RunProps) {
  const { testRun, all, eps, done, run, dl, left, pct, first } = runInfo(snap, progress);
  return (
    <>
      {progress && (
        <p class="meta">
          {run && <span><b>Part {partNo(run)}</b> of {all.length}</span>}
          {eps.length > 0 && <span><b class="num">{done} of {eps.length}</b> done</span>}
          {all.length > eps.length && <span>{all.length - eps.length} cancelled</span>}
          {snap.startedAt && <span>Running <b><RunClock startedAt={snap.startedAt} /></b></span>}
        </p>
      )}
      {left && (
        <div class="runbar">
          <progress class="progressbar" max={100} value={pct ?? 0} aria-label="Movie progress" />
          <span class="hint"><b class="num">{pct ?? 0}%</b> · {dl ? `model download, ${left.text}` : left.text}</span>
        </div>
      )}
      {testRun && first && <div><Pill tone="warn">Test run: stops after {first.title}</Pill></div>}
      <p class="nowline">
        <span class="spin" aria-hidden="true" />
        <span>{run ? `${run.title} · ${stageWord(run.stage)}` : phase(progress, snap.load)}</span>
      </p>
      {!progress && snap.load && <LoadBar progress={snap.load} />}
      {run?.detail && <p class="hint">{dl ? dl.text : run.detail}</p>}
    </>
  );
}

export function RunSteps({ snap, progress }: RunProps) {
  const { step } = runInfo(snap, progress);
  return step >= 0 ? <Stepper current={step} /> : null;
}

export function RunDots({ snap, progress }: RunProps) {
  const { all } = runInfo(snap, progress);
  return progress && all.length > 0 ? <PartDots videoId={progress.videoId} episodes={all} /> : null;
}

export const RunClose = () => <p class="hint">You can close this page; the job keeps going.</p>;

function useStop({ snap, progress }: RunProps) {
  const [asking, setAsking] = useState(false);
  const { testRun, run } = runInfo(snap, progress);
  const stop = useAction(async () => {
    if (testRun) await api.testPartStop(progress!.videoId);
    else await api.queue('pause');
    setAsking(false);
    return testRun ? 'Part 1 stopped. The parts are kept: change the settings on the movie page, then make Part 1 again.' : 'Stopped. Finished parts are kept.';
  });
  return { asking, setAsking, testRun, run, stop };
}
type Stop = ReturnType<typeof useStop>;
const TERMINAL = 'Started from the terminal: stop it there with Ctrl+C.';
const StopButton = ({ s, size }: { s: Stop; size?: 'sm' }) => (
  <Button kind="danger" icon="stop" size={size} ariaExpanded={s.asking} onClick={() => s.setAsking(true)}>{s.testRun ? 'Stop Part 1' : 'Stop'}</Button>
);
const StopConfirm = ({ s }: { s: Stop }) => (
  <Confirm text={s.testRun ? 'Stop Part 1 now? The parts stay cut; you can change the settings and make Part 1 again. The next movie in the queue starts.' : `Stop now? Finished parts are kept; Resume continues from ${s.run ? s.run.title : 'the stopped part'}.`} yesLabel="Yes, stop" busyLabel="Stopping…" busy={s.stop.busy} onYes={() => void s.stop.run()} onNo={() => s.setAsking(false)} error={s.stop.error} />
);

export function RunStop(p: RunProps) {
  const s = useStop(p);
  if (!p.snap.startedAt) return <p class="hint">{TERMINAL}</p>;
  return s.asking ? <StopConfirm s={s} /> : <div class="btn-row"><StopButton s={s} /></div>;
}

function PartBlocks({ videoId, episodes }: { videoId: string; episodes: Episode[] }) {
  return (
    <ul class="partblocks" aria-label="Parts">
      {episodes.map((e) => {
        const step = e.status === 'running' ? stepOf(e.stage) : -1;
        const word = e.status === 'running' ? (step >= 0 ? STEPS[step]![0] : STATUS_WORD.running) : e.status === 'pending' ? '' : STATUS_WORD[e.status];
        const said = `${e.title}, ${e.status === 'running' && step >= 0 ? `${STATUS_WORD.running.toLowerCase()}: ${STEPS[step]![0].toLowerCase()}` : STATUS_WORD[e.status].toLowerCase()}`;
        return (
          <li key={e.id}>
            <a class={`pb st-${e.status}`} href={`#movie/${videoId}`} title={said} aria-label={said}>
              <span class="pb-name">P{partNo(e)}{word && ` · ${word}`}</span>
              {e.status === 'running' && <span class="spin" aria-hidden="true" />}
            </a>
            <span class="pb-ticks" aria-hidden="true">
              {STEPS.map(([name], i) => <i key={name} class={e.status === 'done' || i < step ? 'd' : i === step ? 'c' : ''} />)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function StageLine({ run }: { run: Episode }) {
  const step = stepOf(run.stage);
  if (step < 0) return null;
  return (
    <ol class="stageline mono" aria-label={`Stages of ${run.title}`}>
      {STEPS.map(([name], i) => (
        <li key={name} class={i < step ? 'is-done' : i === step ? 'is-now' : ''} aria-current={i === step ? 'step' : undefined}>
          {i < step ? '✓ ' : i === step ? '● ' : ''}{name}
        </li>
      ))}
    </ol>
  );
}

function NowMaking({ snap, stop }: { snap: Snapshot; stop: Stop }) {
  const p = snap.progress;
  const { testRun, all, eps, done, run, dl, left, pct, first } = runInfo(snap, p);
  return (
    <>
      <div class="nowtop">
        {p && <Poster videoId={p.videoId} title={p.title} size="hero" />}
        <div class="nowmain">
          <div>
            <h3 class="nowtitle clamp" title={p?.title}>{p ? title(p.title, p.videoId) : 'Starting…'}</h3>
            {p && <TitleEn text={p.title} />}
            {p && (
              <p class="meta">
                {run && <span><b>Part {partNo(run)}</b> of {all.length}</span>}
                {all.length > eps.length && <span>{all.length - eps.length} cancelled</span>}
              </p>
            )}
          </div>
          {testRun && first && <div><Pill tone="warn">Test run: stops after {first.title}</Pill></div>}
          {p && all.length > 0 && <PartBlocks videoId={p.videoId} episodes={all} />}
          {run ? <StageLine run={run} /> : null}
          <p class="nowline">
            <span class="spin" aria-hidden="true" />
            <span>{run ? `${run.title} · ${stageWord(run.stage)}` : phase(p, snap.load)}</span>
          </p>
          {!p && snap.load && <LoadBar progress={snap.load} />}
          {run?.detail && <p class="hint">{dl ? dl.text : run.detail}</p>}
          {stop.asking && <StopConfirm s={stop} />}
          {!snap.startedAt && <p class="hint">{TERMINAL}</p>}
          <RunClose />
        </div>
      </div>
      <dl class="nowstats">
        {snap.startedAt && <div><dt>Running</dt><dd class="num"><RunClock startedAt={snap.startedAt} /></dd></div>}
        {eps.length > 0 && <div><dt>Parts</dt><dd><span class="num">{done} of {eps.length}</span> done</dd></div>}
        {left && <div><dt>{left.label}</dt><dd class="num">{left.text}</dd></div>}
        {left && (
          <div class="nowstats-bar">
            <dt>Progress</dt>
            <dd><span class="num">{pct ?? 0}%</span><progress class="progressbar" max={100} value={pct ?? 0} aria-label="Movie progress" /></dd>
          </div>
        )}
      </dl>
    </>
  );
}

export function RunningBody(p: RunProps) {
  return (
    <div class="stack">
      <RunHead {...p} />
      <RunSteps {...p} />
      <RunDots {...p} />
      <RunClose />
      <RunStop {...p} />
    </div>
  );
}

const title = (t: string, id: string) => <a href={`#movie/${id}`}>{t}</a>;

// The "Now" section of Home: the movie being made, or why nothing is.
export function RunningCard({ snap }: { snap: Snapshot }) {
  const history = useStore(dataStore, (s) => s.history);
  const stop = useStop({ snap, progress: snap.progress });
  const inbox = useInbox();
  const resume = useAction(async (id: string) => resumeMovie(id, () => 'Resuming.'));
  const startQueue = useAction(async () => {
    await api.queue('resume');
    return 'Queue started.';
  });
  const { queue } = snap;
  const open = queue.items.some((i) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted');
  const stopped = !snap.running && queue.paused ? queue.items.find((i) => i.status === 'interrupted') : undefined;

  let body;
  let state: ComponentChildren = null;
  let actions: ComponentChildren = null;
  if (snap.running) {
    const p = snap.progress;
    state = <Pill tone="accent" spinner>Running</Pill>;
    actions = (
      <>
        {p && <Button kind="ghost" size="sm" href={`#movie/${p.videoId}`}>Open movie</Button>}
        {snap.startedAt && !stop.asking && <StopButton s={stop} size="sm" />}
      </>
    );
    body = <NowMaking snap={snap} stop={stop} />;
  } else if (stopped) {
    state = <Pill tone="warn">Stopped</Pill>;
    const job = history.find((j) => j.videoId === stopped.videoId);
    const next = job?.episodes.find((e) => e.status !== 'done' && e.status !== 'cancelled' && e.status !== 'review');
    body = (
      <div class="stack">
        <h3 class="clamp">Stopped: {title(stopped.title, stopped.videoId)}</h3>
        <p>Finished parts are kept. Resume continues from {next ? next.title : 'the stopped part'}.</p>
        <div class="btn-row">
          <Button kind="primary" icon="play" busy={resume.busy} busyLabel="Resuming…" onClick={() => void resume.run(stopped.videoId)}>Resume</Button>
          <Button kind="link" href={`#movie/${stopped.videoId}`}>Open movie</Button>
        </div>
        <ErrorBox message={resume.error} />
      </div>
    );
  } else if (queue.paused && open) {
    state = <Pill>Paused</Pill>;
    body = (
      <div class="stack">
        <p>Queue paused.</p>
        <div class="btn-row">
          <Button kind="primary" icon="play" busy={startQueue.busy} busyLabel="Starting…" onClick={() => void startQueue.run()}>Start queue</Button>
        </div>
        <ErrorBox message={startQueue.error} />
      </div>
    );
  } else {
    const last = snap.videoId && snap.progress ? history.find((j) => j.videoId === snap.videoId) : undefined;
    body = (
      <div class="stack">
        <EmptyState icon="film" text="Nothing is running." action={<Button kind="primary" icon="plus" href="#new">New movie</Button>} />
        {last && (
          <p class="lastmovie">
            <span class="muted">Last movie:</span> <span>{last.title}</span> <StatusPill status={movieStatus(last, snap, inbox)} /> <Button kind="link" href={`#movie/${last.videoId}`}>Open</Button>
          </p>
        )}
        {snap.message && (
          <Callout tone="error" title="The last run ended with an error">
            <details>
              <summary>Show details</summary>
              <pre class="pre">{snap.message}</pre>
            </details>
          </Callout>
        )}
      </div>
    );
  }
  return (
    <section class={`card now${snap.running ? ' is-running' : ''}`} aria-labelledby="now-h">
      <header class="card-head">
        <h2 id="now-h" class="now-h">{snap.running ? 'Now making' : 'Now'} {state}</h2>
        {actions && <div class="card-actions">{actions}</div>}
      </header>
      {body}
    </section>
  );
}

