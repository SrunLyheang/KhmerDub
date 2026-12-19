import { useState } from 'preact/hooks';
import { clock, plural, shortDate, size } from '../../logic/format.js';
import type { ReuseStage } from '../../api/types.js';
import { STAGE_NAME } from '../new/ReuseList.js';
import { movieStatus, activeParts } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { Disclosure } from '../../ui/Disclosure.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { Icon } from '../../ui/Icon.js';
import { Poster } from '../../ui/Poster.js';
import { TitleEn } from '../../ui/TitleEn.js';
import { Skeleton } from '../../ui/Skeleton.js';
import { StatusPill } from '../../ui/Pill.js';
import { summaryRows } from '../../logic/options.js';
import { dataStore } from '../../state/data.js';
import { liveStore } from '../../state/live.js';
import { useMovieProgress, useQueueRow } from '../../state/movie.js';
import { useStore } from '../../state/store.js';
import { useInbox } from '../../state/useInbox.js';
import { MovieBanner } from './MovieBanner.js';
import { MovieToolbar } from './MovieToolbar.js';
import { PartsTable } from './PartsTable.js';
import { SpeedPicker } from './SpeedPicker.js';
import { CoverSection } from './CoverSection.js';
import { StoryCard } from './StoryCard.js';
import { ClipsCard } from './ClipsCard.js';

export function MovieView({ id }: { id: string }) {
  const { progress, ready } = useMovieProgress(id);
  const job = useStore(dataStore, (s) => s.history.find((j) => j.videoId === id));
  const historyReady = useStore(dataStore, (s) => s.historyReady);
  const disk = useStore(dataStore, (s) => s.disk);
  const presets = useStore(dataStore, (s) => s.settings?.presets);
  const snap = useStore(liveStore, (s) => s.snap);
  const row = useQueueRow(id);
  const inbox = useInbox();
  const [storyTick, setStoryTick] = useState(0);

  const back = (
    <a class="crumb" href="#library">
      <Icon name="left" /> Library
    </a>
  );
  if (!ready || !historyReady) {
    return (
      <>
        {back}
        <h1 data-heading tabIndex={-1}>Movie</h1>
        <Skeleton rows={3} />
      </>
    );
  }
  if (!progress || progress.loaded) {
    return (
      <>
        {back}
        <h1 data-heading tabIndex={-1}>Movie not found</h1>
        <EmptyState text="This movie is not in the Library (it may have been deleted)." action={<Button kind="primary" icon="left" href="#library">Back to Library</Button>} />
      </>
    );
  }

  const eps = activeParts(progress.episodes);
  const used = disk?.perMovie[id];
  const hist = job ?? { videoId: id, title: progress.title, url: progress.url, createdAt: progress.createdAt, durationSec: progress.durationSec, episodes: progress.episodes.map((e) => ({ id: e.id, title: e.title, status: e.status, speeds: [] })) };
  const runningThis = !!snap?.running && snap.videoId === id;
  const busyWhy = runningThis || !!row;
  return (
    <>
      {back}
      <header class="moviehead">
        <Poster videoId={id} title={progress.title} size="hero" />
        <div class="stack">
          <h1 data-heading tabIndex={-1}>{progress.title}</h1>
          <TitleEn text={progress.title} />
          <div><Button size="sm" icon="link" href={`https://translate.google.com/?sl=auto&tl=km&op=translate&text=${encodeURIComponent(progress.title)}`} target="_blank">Translate title</Button></div>
          <p class="meta num">
            <span>{plural(eps.length, 'part')}{eps.length < progress.episodes.length ? ` · ${progress.episodes.length - eps.length} skipped` : ''}</span>
            <span>{clock(progress.durationSec)}</span>
            {used && <span>{size(used.bytes)}</span>}
            <span>added {shortDate(progress.createdAt)}</span>
          </p>
          {progress.reuse && (
            <p class="hint">
              Kept from “{progress.reuse.from}”: {progress.reuse.stages.map((s) => STAGE_NAME[s as ReuseStage] ?? s).join(', ')}.
            </p>
          )}
          <div><StatusPill status={movieStatus(hist, snap, inbox)} /></div>
        </div>
      </header>
      {/* From 1280 px two columns: the state, the parts and the cover on the left, the rest in a rail. Below that one column in the
          old order (styles/movie.css: the wrappers are display: contents, `order` keeps speed above the parts). */}
      <div class="moviegrid">
        <div class="moviemain">
          <div class="mv-banner"><MovieBanner progress={progress} job={job} snap={snap} row={row} /></div>
          <div class="mv-parts"><PartsTable progress={progress} job={job} anythingRuns={!!snap?.running} thisRuns={!!snap?.running && snap.videoId === progress.videoId} /></div>
          {eps[0] && <div class="mv-story"><StoryCard videoId={id} ep={eps[0].id} refresh={storyTick} /></div>}
          <div class="mv-clips"><ClipsCard progress={progress} /></div>
          <div class="mv-cover"><CoverSection videoId={id} onStory={() => setStoryTick((n) => n + 1)} /></div>
        </div>
        <aside class="movierail" aria-label="Movie">
          <div class="mv-speed"><SpeedPicker /></div>
          <div class="mv-tools"><MovieToolbar progress={progress} job={job} disk={disk} busyWhy={busyWhy} runningThis={runningThis} queued={!!row} /></div>
          <section class="card mv-made">
            <Disclosure id="madewith" label="Made with" summary={summaryRows(progress.options, { presets })[0]?.text}>
              <dl class="madewith">
                {summaryRows(progress.options, { presets }).map((r) => (
                  <div key={r.key}>
                    <dt>{r.label}</dt>
                    <dd>{r.text}</dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          </section>
        </aside>
      </div>
    </>
  );
}
