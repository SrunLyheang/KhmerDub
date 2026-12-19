import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Options } from '../../api/types.js';
import { dataStore } from '../../state/data.js';
import { draftStore, retryLoad, setOptions } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { Button } from '../../ui/Button.js';
import { PreviewPanel } from './PreviewPanel.js';
import { StartBox } from './StepActions.js';
import { LinkLoading, SourcePicture, StepSource, useServerLoad } from './StepSource.js';
import { StepLook } from './StepLook.js';
import { HowToRun, WhatWillBeMade } from './StepStart.js';
import { useStripFinder } from './useStripFinder.js';

function Section({ id, n, title, tools, children }: { id: string; n: string; title: string; tools?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="newsec" id={`new-${id}`} aria-labelledby={`new-${id}-h`}>
      <header class="newsec-head">
        <h2 id={`new-${id}-h`} tabIndex={-1}><span class="mono newsec-n">{n}</span> {title}</h2>
        {tools}
      </header>
      {children}
    </section>
  );
}

export function NewPage() {
  const settings = useStore(dataStore, (s) => s.settings);
  const options = useStore(draftStore, (s) => s.options);
  const rerun = useStore(draftStore, (s) => !!s.rerunOf);
  const loaded = useStore(draftStore, (s) => !!s.loaded);
  const busy = useStore(draftStore, (s) => s.loadState.phase !== 'idle');
  const source = (
    <Section id="source" n="01" title="Source">
      {/* The video loading (and its Cancel) while it loads; once loaded, it is the preview on the right. */}
      {!rerun && !loaded && busy && <SourcePicture />}
      <StepSource />
    </Section>
  );
  if (!settings || !options) {
    return (
      <div class="newpage">
        <div class="newmain">
          {source}
          <p class="muted" role="status">Loading…</p>
        </div>
      </div>
    );
  }
  return <NewReady options={options} source={source} />;
}

function NewReady({ options, source }: { options: Options; source: ComponentChildren }) {
  const loaded = useStore(draftStore, (s) => s.loaded);
  const rerunOf = useStore(draftStore, (s) => s.rerunOf);
  const loadState = useStore(draftStore, (s) => s.loadState);
  const linksText = useStore(draftStore, (s) => s.linksText);
  const files = useStore(draftStore, (s) => s.files);
  const movie = rerunOf ?? (loaded ? { videoId: loaded.videoId, title: loaded.title, durationSec: loaded.durationSec } : null);
  const finder = useStripFinder(movie, options, (o) => setOptions(o), !rerunOf && !!loaded);
  const [original, setOriginal] = useState(0);
  const waiting =
    loadState.phase === 'uploading' ? 'Loading your video…'
    : loadState.phase === 'error' ? `The video did not load: ${loadState.message}`
    : null;
  // A link on the page that is not loading (e.g. its queue row was removed): show any download the server is running,
  // else a button to load it, so the page never sits silent.
  const stalled = !rerunOf && !loaded && loadState.phase === 'idle' && !!linksText.trim();
  const server = useServerLoad(stalled);
  const loading =
    loadState.phase === 'loading' ? <LinkLoading inPreview label={loadState.label} id={loadState.id} progress={loadState.progress ?? null} />
    : stalled && server ? <LinkLoading inPreview label={server.title ?? server.videoId} id={server.videoId} progress={server} />
    : null;
  const empty = waiting ?? (
    stalled ? (
      <>
        Your link is not loading. <Button kind="primary" size="sm" icon="download" onClick={retryLoad}>Load video</Button>
      </>
    ) : (
      <>
        {files.length ? 'Your video loads in step 1; it appears here when it is ready.' : 'Add a video in step 1 to preview it here.'} <a href="#new">Go to step 1</a>
      </>
    )
  );
  return (
    <div class="newpage">
      <div class="newmain">
        {source}
        <Section id="look" n="02" title="Look & sound">
          <StepLook finder={finder} movie={movie} onShowOriginal={() => setOriginal((n) => n + 1)} />
        </Section>
        <Section id="start" n="03" title="How to run">
          <HowToRun />
        </Section>
      </div>
      <aside class="newside" aria-label="Preview and start">
        <PreviewPanel titled movie={movie} options={options} onChange={(o) => setOptions(o)} finder={movie ? finder : null} empty={empty} loading={loading} showOriginal={original} />
        <WhatWillBeMade />
        <StartBox />
      </aside>
    </div>
  );
}
