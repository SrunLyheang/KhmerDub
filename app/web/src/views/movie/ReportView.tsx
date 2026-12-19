import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Episode } from '../../api/types.js';
import * as api from '../../api/client.js';
import { clock, plural, shortDate } from '../../logic/format.js';
import { byPart, counts, openPlaces, words, type ReportData, type ReportEntry, type Show } from '../../logic/report.js';
import { inPart, nextSteps, stepOf } from '../../logic/syncReport.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { FilterChips } from '../../ui/FilterChips.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { useMovieProgress } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';
import { playPart } from '../../state/player.js';
import { NextSteps } from './NextSteps.js';
import { RedoPart } from './RedoPart.js';

export function ReportView({ id }: { id: string }) {
  const { progress } = useMovieProgress(id);
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Show>('open');
  const load = () => api.getReport(id).then((d) => (setData(d), setError('')), (e: Error) => setError(e.message));

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    api.getReport(id).then((d) => alive && setData(d), (e: Error) => alive && setError(e.message));
    return () => void (alive = false);
  }, [id]);

  const tally = useMemo(() => counts(data?.entries ?? []), [data]);
  const groups = useMemo(() => (data ? byPart(data, show) : []), [data, show]);
  const open = useMemo(() => (data?.entries ?? []).filter((e) => !e.fixedAt), [data]);
  const steps = useMemo(() => nextSteps(openPlaces(open)), [open]);
  const multiRemake = new Set(open.filter((e) => stepOf(e.issue.flag) === 'remake').map((e) => e.issue.ep)).size > 1;
  const title = progress?.title ?? '';
  const crumb = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {title || 'Movie'}
    </a>
  );
  if (error && !data) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Problems</h1>
        <ErrorBox message={error} />
        <div><Button icon="left" href={`#movie/${id}`}>Back to the movie</Button></div>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Problems</h1>
        <p class="muted" role="status">Loading…</p>
      </>
    );
  }
  return (
    <>
      {crumb}
      <div class="view-head">
        <h1 data-heading tabIndex={-1}>Problems · {title || 'Movie'}</h1>
      </div>
      <p class="hint">
        {tally.open + tally.fixed === 0
          ? 'No problems found in any part.'
          : `${plural(tally.open, 'problem')} open, ${tally.fixed} fixed. A problem is marked fixed by itself when it is gone after a part is made again.`}
      </p>
      {/* From 1280 px: What to do and the filter in a sticky rail on the left, the problems on the right (styles/movie.css). */}
      <div class="reportgrid">
      <aside class="reportrail" aria-label="What to do and filters">
      <NextSteps steps={steps} action={(kind) => {
        if (kind !== 'shorten' && kind !== 'write' && kind !== 'remake') return null;
        // Fix lines and Make this part again work on one part: a button here only when every such place is in one
        // finished part (otherwise each part's heading has its own Make again, and each row its Fix lines).
        const eps = [...new Set(open.filter((e) => stepOf(e.issue.flag) === kind).map((e) => e.issue.ep))];
        const only = eps.length === 1 ? data.parts.find((p) => p.id === eps[0]) : undefined;
        if (only?.status !== 'done') return null;
        return kind === 'remake' ? <RedoPart videoId={id} ep={only.id} partTitle={only.title} onDone={() => void load()} /> : <Button icon="sub" href={`#movie/${id}/lines/${only.id}`}>Fix lines</Button>;
      }} />
      {tally.open + tally.fixed > 0 && (
        <div class="linetoolbar">
          <FilterChips label="Show" value={show} onChange={setShow}
            options={[{ value: 'open', label: 'Open', count: tally.open, ...(tally.open ? { tone: 'warn' as const } : {}) }, { value: 'fixed', label: 'Fixed', count: tally.fixed }, { value: 'all', label: 'All', count: tally.open + tally.fixed }]} />
        </div>
      )}
      </aside>
      <div class="reportlist">
      <ErrorBox message={error} />
      {groups.length === 0 ? (
        <p class="muted">{show === 'open' ? 'Nothing open.' : 'Nothing here.'}</p>
      ) : (
        groups.map((g) => (
          <section key={g.part.id} aria-label={g.part.title}>
            <div class="view-head">
              <h2>{g.part.title} <span class="muted">· {plural(g.entries.length, 'problem')}</span></h2>
              <div class="btn-row">
                {g.entries.some((e) => e.issue.kind === 'sync') && <Button kind="ghost" icon="clock" href={`#movie/${id}/sync/${g.part.id}`}>Sync report</Button>}
                {multiRemake && g.part.status === 'done' && g.entries.some((e) => !e.fixedAt && stepOf(e.issue.flag) === 'remake') && <RedoPart videoId={id} ep={g.part.id} partTitle={g.part.title} onDone={() => void load()} />}
              </div>
            </div>
            <ol class="lines">{g.entries.map((en) => <ReportRow key={en.issue.key} id={id} en={en} part={g.part} ep={progress?.episodes.find((e) => e.id === g.part.id)} title={title} reload={load} />)}</ol>
          </section>
        ))
      )}
      </div>
      </div>
      <div class="btn-row"><Button kind="ghost" icon="x" href={`#movie/${id}`}>Close</Button></div>
    </>
  );
}

function ReportRow({ id, en, part, ep, title, reload }: { id: string; en: ReportEntry; part: ReportData['parts'][number]; ep: Episode | undefined; title: string; reload: () => Promise<unknown> }) {
  const i = en.issue;
  const w = words(en);
  const fixed = !!en.fixedAt;
  const toggle = useAction(async () => {
    await api.setIssueFixed(id, i.key, !fixed);
    await reload();
  });
  const at = i.at ?? (i.start !== undefined && i.end !== undefined ? inPart({ start: i.start, end: i.end }, undefined, ep?.start) : undefined);
  const opener = `report-play-${i.key}`;
  return (
    <li class={`linerow syncitem${fixed ? ' isfixed' : ''}`}>
      <div>
        <p class="syncwhen num">
          <strong>{i.line ? `Line ${i.line}` : i.start !== undefined ? 'No line' : 'Whole part'}</strong>
          {at && <> · {clock(at.start)}–{clock(at.end)}</>}
          <Pill tone={fixed ? 'success' : i.severe ? 'error' : 'warn'} icon={fixed ? 'check' : 'alert'}>{fixed ? 'Fixed' : w.title}</Pill>
          {fixed && <span class="muted">{w.title} · {en.by === 'you' ? 'ticked off' : 'gone after the part was made again'} {shortDate(en.fixedAt!)}</span>}
        </p>
        {!fixed && <p class="syncwhy">{w.why} <span class="muted">{w.fix}</span></p>}
        {i.note && <p class="syncwhy muted">{i.note}</p>}
        {i.zh && <p class="syncsrc">{i.zh}</p>}
        {i.km && <p class="synckm" lang="km">{i.km}</p>}
      </div>
      <div>
        <div class="btn-row">
          {at && part.status === 'done' && (
            <Button icon="play" focusKey={opener} ariaLabel={`Play from ${clock(at.start)}`}
              onClick={() => playPart(id, i.ep, { title, partTitle: part.title }, { startAt: Math.max(0, at.start - 1), opener })}>Play</Button>
          )}
          {i.line && part.status === 'done' && !fixed && <Button icon="sub" href={`#movie/${id}/lines/${i.ep}`}>Fix lines</Button>}
          <Button icon={fixed ? 'redo' : 'check'} busy={toggle.busy} onClick={() => void toggle.run()}>{fixed ? 'Open again' : 'Mark fixed'}</Button>
        </div>
        <ErrorBox message={toggle.error} />
      </div>
    </li>
  );
}
