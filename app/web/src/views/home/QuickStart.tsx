import { useEffect, useMemo, useState } from 'preact/hooks';
import { parseLinks } from '../../logic/links.js';
import { spokenOf, withSpoken, type Spoken } from '../../logic/options.js';
import { siteNames } from '../../logic/sites.js';
import { dataStore } from '../../state/data.js';
import { draftStore, ensureDraftOptions, pickStartFrom, setLinks, setOptions, startFromChoices } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';
import { Segmented } from '../../ui/Segmented.js';
import { Select } from '../../ui/Select.js';
import { DOWNLOAD_ONLY_HINT, DownloadOnlyButton, DownloadOnlyStatus, useDownloadOnly } from '../shared/DownloadOnly.js';
import { SitesHelp } from '../shared/SitesHelp.js';
import { saveForLater } from './SavedLinks.js';

export function QuickStart() {
  const linksText = useStore(draftStore, (s) => s.linksText);
  const options = useStore(draftStore, (s) => s.options);
  const startFrom = useStore(draftStore, (s) => s.startFrom);
  const settings = useStore(dataStore, (s) => s.settings);
  useStore(dataStore, (s) => s.presets);
  const [other, setOther] = useState(false);
  useEffect(() => ensureDraftOptions(), [settings]);

  const lines = useMemo(() => parseLinks(linksText), [linksText]);
  const ok = lines.flatMap((l) => (l.status === 'ok' ? [l.text] : []));
  const bad = lines.find((l) => l.status === 'bad');
  const dl = useDownloadOnly(ok);
  const save = useAction(async () => {
    const msg = await saveForLater(ok);
    setLinks('');
    return msg;
  });

  const current = options ? spokenOf(options) : 'zh';
  const spoken: Spoken = other ? 'other' : current;
  const pickSpoken = (v: Spoken) => {
    setOther(v === 'other');
    if (options && v !== 'other' && v !== current) setOptions(withSpoken(options, v));
  };

  return (
    <section class="card quick" aria-labelledby="quick-h">
      <div class="quick-row">
        <h2 id="quick-h" class="mono-label quick-label">New movie</h2>
        <label class="quick-link">
          <Icon name="link" />
          <span class="sr">Video links</span>
          {/* One line here: several links go in separated by spaces and become one per line in New movie. */}
          <input
            type="text"
            autocomplete="off"
            spellcheck={false}
            placeholder={`Paste a link: ${siteNames()}`}
            value={linksText.split('\n').join(' ')}
            onInput={(e) => setLinks(e.currentTarget.value.split(/\s+/).join('\n'))}
          />
        </label>
        <div class="quick-group">
          <span class="mono-label" aria-hidden="true">Spoken</span>
          <Segmented name="quick-spoken" label="Language spoken in the video" value={options ? spoken : null} disabled={!options} onChange={pickSpoken} options={[{ value: 'en', label: 'English' }, { value: 'zh', label: 'Chinese' }, { value: 'other', label: 'Other' }]} />
        </div>
        <div class="quick-preset">
          <Select id="quick-start-from" ariaLabel="Start from" value={startFrom} disabled={!settings} onChange={(v) => { const from = pickStartFrom(v); if (from) toast(`Options set from “${from}”.`); }} options={startFromChoices(startFrom)} />
        </div>
        <DownloadOnlyButton dl={dl} />
        <Button kind="secondary" icon="bookmark" disabled={ok.length === 0} busy={save.busy} busyLabel="Saving…" onClick={() => void save.run()}>Save for later</Button>
        <Button kind="primary" href="#new">Set up <Icon name="arrow" /></Button>
      </div>
      <div class="quick-below">
        {bad && bad.status === 'bad' && (
          <p class="hint is-error"><Icon name="alert" /> Line {bad.line}: {bad.why[0]!.toUpperCase() + bad.why.slice(1)}. See “Which links work?” below.</p>
        )}
        {spoken === 'other' && <p class="hint">Pick the language and engine in New movie: Look & sound → Speech & translation.</p>}
        {/* one line per button, each named, so "No movie is made" reads as Download only's, not Set up's */}
        <p class="hint"><strong>Set up</strong> opens New movie with this link loading and the preset picked.<br /><strong>Download only</strong> {DOWNLOAD_ONLY_HINT.charAt(0).toLowerCase() + DOWNLOAD_ONLY_HINT.slice(1)}</p>
        <DownloadOnlyStatus dl={dl} />
        {save.error && <p class="hint is-error"><Icon name="alert" /> {save.error}</p>}
        <SitesHelp id="home" />
      </div>
    </section>
  );
}
