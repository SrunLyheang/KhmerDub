import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Options } from '../../api/types.js';
import { SECTION_NAMES, afterDubOnly, changedSections, optionErrors, targetName } from '../../logic/options.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { navigate } from '../../router.js';
import { dataStore, refreshLibrary } from '../../state/data.js';
import { liveStore } from '../../state/live.js';
import { useMovieProgress } from '../../state/movie.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { LookWorkspace } from '../new/LookWorkspace.js';
import { Switch } from '../../ui/Switch.js';

export function MovieSettingsView({ id }: { id: string }) {
  const { progress, ready } = useMovieProgress(id);
  const settings = useStore(dataStore, (s) => s.settings);
  const models = useStore(dataStore, (s) => s.models);
  const running = useStore(liveStore, (s) => !!s.snap?.running && s.snap.videoId === id);
  const [local, setLocal] = useState<{ id: string; options: Options } | null>(null);
  const [ask, setAsk] = useState<string[] | null>(null);

  useEffect(() => {
    if (progress && (!local || local.id !== id)) setLocal({ id, options: structuredClone(progress.options) });
    // Only a different movie starts a new copy eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress?.videoId, id]);

  const firstStatus = progress?.episodes.find((e) => e.status !== 'cancelled')?.status;
  const unfinished = firstStatus === 'pending' || firstStatus === 'running' || firstStatus === 'failed';
  const cont = useAction(async (redo?: boolean) => {
    const o = { ...local!.options, episodes: progress!.options.episodes } as Options; // The parts are cut: the length cannot change
    const r = await api.testPartContinue(id, { options: o, ...(redo === undefined ? {} : { redoPart1: redo }) });
    void refreshLibrary();
    navigate({ name: 'home' });
    if (unfinished) toast(r.started ? 'Making Part 1; it stops for your check when it is done.' : 'Added to the queue: Part 1 is made after the current movie.');
    else toast(r.redo ? 'Part 1 is made again first, then the rest.' : r.started ? 'Continuing with the rest.' : 'Added to the queue: the rest runs after the current movie.');
  });

  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (!ready || !settings) return (<>{back}<h1 data-heading tabIndex={-1}>Settings</h1><p class="muted" role="status">Loading…</p></>);
  if (!progress || progress.testPart !== 'waiting' || running) {
    return (
      <>
        {back}
        <h1 data-heading tabIndex={-1}>Settings</h1>
        <EmptyState text="This movie is not waiting for a Part 1 check." action={<Button icon="left" href={`#movie/${id}`}>Back to the movie</Button>} />
      </>
    );
  }
  if (!local || local.id !== id) return (<>{back}<h1 data-heading tabIndex={-1}>Settings for {progress.title}</h1></>);

  const options = local.options;
  const first = progress.episodes.find((e) => e.status !== 'cancelled');
  const sections = changedSections(progress.options, { ...options, episodes: progress.options.episodes });
  const errors = optionErrors({ ...options, episodes: progress.options.episodes });
  const burnOnly = afterDubOnly(progress.options, { ...options, episodes: progress.options.episodes });
  return (
    <>
      {back}
      <div class="view-head">
        <h1 data-heading tabIndex={-1}>Settings for {progress.title}</h1>
      </div>
      <p class="hint">{unfinished ? 'Part 1 was not finished, so it is made again from its cut.' : 'Change what Part 1 showed was wrong, then Continue. The parts are already cut.'}</p>
      <LookWorkspace
        options={options}
        onChange={(o) => { setLocal({ id, options: o }); setAsk(null); }}
        movie={{ videoId: id, title: progress.title, durationSec: progress.durationSec }}
        empty="Loading the picture…"
        autoOnLoad={false}
        models={models}
        presets={settings.presets}
        lengthLock="cut"
      />
      <section class="card" aria-label="Translation check">
        <Switch
          id="review"
          checked={options.translation.review}
          label="Let me check the translation before the voice is made"
          hint={`Each part stops after translating so you can read and fix the ${targetName(options)} lines, then you approve it.`}
          onChange={(v) => { const o = structuredClone(options); o.translation.review = v; setLocal({ id, options: o }); setAsk(null); }}
        />
      </section>
      <div class="stepfoot">
        {ask ? (
          <section class="ask" role="group" aria-labelledby="ask-h">
            <h2 id="ask-h">Render Part 1 again with the new settings?</h2>
            <ul>{ask.map((k) => <li key={k}>{SECTION_NAMES[k] ?? k} changed</li>)}</ul>
            <p class="hint">{burnOnly ? 'Only the subtitles or the loudness changed: Part 1 is burned again in seconds.' : 'Part 1 is made again from its cut; the old work is kept aside.'}</p>
            {first?.reviewed && !burnOnly && <Callout tone="warn">Your edits to the Part 1 translation will be redone from scratch.</Callout>}
            <div class="btn-row">
              <Button kind="primary" icon="redo" busy={cont.busy} busyLabel="Continuing…" onClick={() => void cont.run(true)}>Yes, redo Part 1</Button>
              <Button icon="check" disabled={cont.busy} onClick={() => void cont.run(false)}>No, keep Part 1 as it is</Button>
              <Button kind="ghost" icon="left" disabled={cont.busy} onClick={() => setAsk(null)}>Back</Button>
            </div>
          </section>
        ) : (
          <div class="btn-row">
            <Button kind="primary" icon="arrow" busy={cont.busy} busyLabel="Continuing…" softDisabled={errors.length > 0} onClick={() => (errors.length > 0 ? undefined : sections.length === 0 || unfinished ? void cont.run() : setAsk(sections))}>{unfinished ? 'Make Part 1 with these settings' : 'Continue'}</Button>
            <Button kind="ghost" icon="x" href={`#movie/${id}`}>Cancel</Button>
          </div>
        )}
        {errors.length > 0 && <p class="field-error" role="alert">Fix the settings marked above first.</p>}
        <ErrorBox message={cont.error} />
      </div>
    </>
  );
}
