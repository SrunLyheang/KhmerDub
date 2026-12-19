import { useEffect, useMemo, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Cue } from '../../api/types.js';
import { clock, plural } from '../../logic/format.js';
import { inPart, items, nextSteps, tally, type Item, type SyncReport } from '../../logic/syncReport.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { FilterChips } from '../../ui/FilterChips.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { Switch } from '../../ui/Switch.js';
import { useMovieProgress } from '../../state/movie.js';
import { NextSteps } from './NextSteps.js';
import { RedoPart } from './RedoPart.js';
import { playPart, playerStore, seekTo } from '../../state/player.js';

export function SyncView({ id, ep }: { id: string; ep: string }) {
  const { progress } = useMovieProgress(id);
  const [data, setData] = useState<{ report: SyncReport; cues: Cue[] } | null>(null);
  const [error, setError] = useState('');
  const [problem, setProblem] = useState('all');
  // Over a second only, by default, when there is something over a second; otherwise the small ones are all there is.
  const [severeOnly, setSevereOnly] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    setSevereOnly(null);
    setProblem('all');
    api.getSync(id, ep).then((d) => alive && setData(d), (e: Error) => alive && setError(e.message));
    return () => void (alive = false);
  }, [id, ep]);

  const all = useMemo(() => (data ? items(data.report) : []), [data]);
  const severeCount = all.filter((i) => i.severe).length;
  const onlySevere = severeOnly ?? severeCount > 0;
  const pool = onlySevere ? all.filter((i) => i.severe) : all;
  const chips = useMemo(() => tally(pool), [all, onlySevere]);
  const steps = useMemo(() => nextSteps(all.map((i) => i.problems.map((p) => p.flag))), [all]);
  const shownSteps = useMemo(() => nextSteps(pool.map((i) => i.problems.map((p) => p.flag))), [pool]);
  const shown = pool.filter((it) => problem === 'all' || it.problems.some((p) => p.flag === problem));
  const part = progress?.episodes.find((e) => e.id === ep);
  const cueOf = (it: Item) => (it.line ? data?.cues[it.line - 1] : undefined);
  const where = (it: Item) => inPart(it, cueOf(it), part?.start);
  const title = progress?.title ?? '';
  const partTitle = part?.title ?? `Part ${Number(ep.slice(2))}`;

  const play = (it: Item) => {
    const at = Math.max(0, where(it).start - 1);
    const cur = playerStore.get().current;
    if (cur && cur.videoId === id && cur.ep === ep) return seekTo(at);
    playPart(id, ep, { title, partTitle }, { startAt: at });
  };

  const crumb = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {title || 'Movie'}
    </a>
  );
  if (error) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Sync · {partTitle}</h1>
        <ErrorBox message={error} />
        <div><Button icon="left" href={`#movie/${id}`}>Back to the movie</Button></div>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Sync · {partTitle}</h1>
        <p class="muted" role="status">Loading…</p>
      </>
    );
  }
  const rep = data.report;
  const titleOf = (flag: string) => all.find((it) => it.problems.some((p) => p.flag === flag))!.problems.find((p) => p.flag === flag)!.title;
  return (
    <>
      {crumb}
      <div class="view-head">
        <h1 data-heading tabIndex={-1}>Sync · {partTitle}</h1>
      </div>
      <p class="hint">
        {all.length === 0
          ? `No problems found in ${plural(rep.lines, 'line')}.`
          : `${plural(all.length, 'place')} to look at in ${plural(rep.lines, 'line')}, ${rep.severe} over a second off.`}
      </p>
      {/* From 1280 px: What to do and the filters in a sticky rail on the left, the places on the right (styles/movie.css). */}
      <div class="reportgrid">
      <aside class="reportrail" aria-label="What to do and filters">
      <NextSteps steps={steps} shown={shownSteps} action={(kind) =>
        kind === 'shorten' || kind === 'write' ? (part?.status === 'done' && <Button icon="sub" href={`#movie/${id}/lines/${ep}`}>Fix lines</Button>)
          : kind === 'remake' ? (part && (part.status === 'done' || part.status === 'failed') && <RedoPart videoId={id} ep={ep} partTitle={partTitle} />)
          : null} />
      {all.length > 0 && (
        <div class="linetoolbar">
          <FilterChips label="Problem" value={problem} onChange={setProblem}
            options={[{ value: 'all', label: 'All', count: pool.length }, ...chips.map(([flag, n]) => ({ value: flag, label: titleOf(flag), count: n }))]} />
          <Switch id="severe-only" checked={onlySevere} onChange={(on) => (setSevereOnly(on), setProblem('all'))} label={`Over a second only (${severeCount})`} />
        </div>
      )}
      </aside>
      <div class="reportlist">
      {shown.length === 0 ? (
        <p class="muted">Nothing matches. Turn off "Over a second only" to see the smaller ones.</p>
      ) : (
        <ol class="lines">
          {shown.map((it) => {
            const cue = cueOf(it);
            const at = where(it);
            return (
              <li key={it.key} class="linerow syncitem">
                <div>
                  <p class="syncwhen num">
                    <strong>{it.kind === 'line' ? `Line ${it.line}` : 'No line'}</strong> · {clock(at.start)}–{clock(at.end)}
                    {it.problems.map((p) => (
                      <Pill key={p.flag} tone={it.severe ? 'error' : 'warn'} icon="alert">{p.title}</Pill>
                    ))}
                  </p>
                  {it.problems.map((p) => (
                    <p key={p.flag} class="syncwhy">{p.why}</p>
                  ))}
                  {cue && (
                    <>
                      <p class="syncsrc">{cue.zh}</p>
                      <p class="synckm" lang="km">{cue.km}</p>
                    </>
                  )}
                </div>
                <div class="btn-row">
                  <Button icon="play" ariaLabel={`Play from ${clock(at.start)}`} onClick={() => play(it)}>Play</Button>
                  {it.line && part?.status === 'done' && <Button icon="sub" href={`#movie/${id}/lines/${ep}`}>Fix lines</Button>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      </div>
      </div>
      <div class="btn-row"><Button kind="ghost" icon="x" href={`#movie/${id}`}>Close</Button></div>
    </>
  );
}
