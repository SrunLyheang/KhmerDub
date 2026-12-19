import { useMemo } from 'preact/hooks';
import { size } from '../../logic/format.js';
import { parseLinks } from '../../logic/links.js';
import { targetName } from '../../logic/options.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Switch } from '../../ui/Switch.js';
import { dataStore } from '../../state/data.js';
import { draftStore, setTestPart } from '../../state/draft.js';
import { liveStore } from '../../state/live.js';
import { useStore } from '../../state/store.js';
import { LOW_DISK } from '../../ui/DiskLine.js';
import { KeyStatus } from './KeyStatus.js';
import { ReuseList } from './ReuseList.js';

// New movie is one page. "03 How to run" (HowToRun) is the last section of the left column; "What will be made" with
// the key, disk, queue and start notes (WhatWillBeMade) sits in the sticky right column above Start.
function useStartData() {
  const d = useStore(draftStore, (s) => s);
  const settings = useStore(dataStore, (s) => s.settings);
  const disk = useStore(dataStore, (s) => s.disk);
  const snap = useStore(liveStore, (s) => s.snap);
  const links = useMemo(() => parseLinks(d.linksText), [d.linksText]);
  const ok = links.filter((l) => l.status === 'ok');
  const sources = ok.length + d.files.length;
  const onePart = d.files.length > 0 && ok.length === 0 && d.files.every((f) => f.mode === 'single');
  const titleOf = (id: string, site: string) => (d.loaded?.source.kind === 'link' && d.loaded.source.id === id ? d.loaded.title : `${site} video ${id}`);
  return { d, settings, disk, snap, ok, sources, onePart, titleOf };
}

export function WhatWillBeMade() {
  const { d, settings, disk, snap, ok, sources, titleOf } = useStartData();
  if (!settings || !d.options) return null;
  return (
    <>
      <Card id="what-card" title="What will be made">
        {d.rerunOf ? (
          <>
            <p>
              Render again: <strong>{d.rerunOf.title}</strong> → a new movie “{d.rerunOf.title} (2)”. This one stays in the Library: delete it yourself when you no longer need it.
            </p>
            <ReuseList videoId={d.rerunOf.videoId} options={d.options} />
          </>
        ) : sources === 0 ? (
          <p class="muted">Nothing yet. <a href="#new">Add a link or a file in step 1.</a></p>
        ) : (
          <ul class="whatlist">
            {ok.map((l) => (
              <li key={l.line}>{l.status === 'ok' ? titleOf(l.id, l.site) : ''}</li>
            ))}
            {d.files.map((f) => (
              <li key={f.id}>
                {f.file.name} <span class="muted">· {f.mode === 'single' ? 'one part' : 'cut into parts'}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <KeyStatus options={d.options} />
      {disk && disk.freeBytes < LOW_DISK && (
        <Callout tone="warn" actions={<Button icon="disk" href="#settings/disk">Free space</Button>}>
          Only {size(disk.freeBytes)} free on this disk: a long movie can need several GB.
        </Callout>
      )}
      {snap?.running && <Callout tone="info">A movie is being made: this one joins the queue.</Callout>}
      {d.startError && (
        <div class="stack">
          <ErrorBox message={d.startError.options ? d.startError.message : `${d.startError.source ? `${d.startError.source}: ` : ''}${d.startError.message}`} />
          {d.startError.options && <div><Button icon="sliders" href="#new/look">Fix in Look & sound</Button></div>}
        </div>
      )}
    </>
  );
}

export function HowToRun() {
  const { d, settings, onePart } = useStartData();
  if (!settings || !d.options) return <p class="muted" role="status">Loading…</p>;
  return (
    <>
      <Card id="run-card" title="How to run">
        {d.rerunOf ? (
          <p>Every part is made.</p>
        ) : d.options.episodes.onePart || onePart ? (
          <p>One part: the whole video is made in one go, so there is no Part 1 to check first.</p>
        ) : (
          <fieldset class="runmode">
            <legend class="sr">How to run</legend>
            <label class={`radiocard${d.testPart ? ' is-on' : ''}`}>
              <input type="radio" name="runmode" checked={d.testPart} onChange={() => setTestPart(true)} />
              <span>
                <strong>Render Part 1 first, then ask me</strong> <span class="recommended">Recommended</span>
                <span class="hint">Part 1 is made, then everything waits until you have watched it. You can change the settings before the rest is made. The parts stay cut.</span>
              </span>
            </label>
            <label class={`radiocard${!d.testPart ? ' is-on' : ''}`}>
              <input type="radio" name="runmode" checked={!d.testPart} onChange={() => setTestPart(false)} />
              <span>
                <strong>Render everything</strong>
                <span class="hint">All parts are made one after another.</span>
              </span>
            </label>
          </fieldset>
        )}
        <Switch
          id="review"
          checked={d.options.translation.review}
          label="Let me check the translation before the voice is made"
          hint={`Each part stops after translating so you can read and fix the ${targetName(d.options)} lines, then you approve it.`}
          onChange={(v) => {
            const o = structuredClone(d.options!);
            o.translation.review = v;
            draftStore.set({ options: o, startFrom: 'custom' });
          }}
        />
      </Card>
    </>
  );
}
