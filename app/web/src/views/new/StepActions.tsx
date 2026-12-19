import { useEffect, useMemo, useState } from 'preact/hooks';
import { parseLinks } from '../../logic/links.js';
import { startLabel, stepReason } from '../../logic/newFlow.js';
import { optionErrors } from '../../logic/options.js';
import { dataStore } from '../../state/data.js';
import { draftStore, queueLinks, setOptions, startAll } from '../../state/draft.js';
import { liveStore } from '../../state/live.js';
import { useStore } from '../../state/store.js';
import { Button } from '../../ui/Button.js';

export function StartBox() {
  const d = useStore(draftStore, (s) => s);
  const snap = useStore(liveStore, (s) => s.snap);
  const [reason, setReason] = useState('');
  const links = useMemo(() => parseLinks(d.linksText), [d.linksText]);
  const sources = links.filter((l) => l.status === 'ok').length + d.files.length;
  const errors = d.options ? optionErrors(d.options).length : 0;
  const queueBusy = !!snap && (snap.running || snap.queue.items.some((i) => i.status === 'waiting' || i.status === 'running' || i.status === 'interrupted'));
  const rerun = !!d.rerunOf;
  const why = stepReason('source', { rerun, bad: links.some((l) => l.status === 'bad'), sources, errors, queueBusy }) || stepReason('start', { rerun, bad: false, sources, errors, queueBusy });
  useEffect(() => void (!why && setReason('')), [why]);
  const canQueue = !rerun && !d.look && d.files.length === 0 && sources > 0;
  return (
    <div class="startbox">
      <Button kind="primary" size="big" icon="play" busy={!!d.starting} busyLabel={d.starting ?? 'Starting…'} softDisabled={!!why} onClick={() => (why ? setReason(why) : void startAll())}>
        {d.look ? 'Continue' : startLabel({ rerun, queueBusy, sources: rerun ? 1 : sources })}
      </Button>
      {canQueue && (
        <Button kind="secondary" size="big" icon="plus" disabled={!!d.starting} softDisabled={!!why} ariaLabel="Queue: download in the background, then stop for your strip and crop check" onClick={() => (why ? setReason(why) : void queueLinks())}>
          {sources === 1 ? 'Queue' : `Queue ${sources}`}
        </Button>
      )}
      {reason && why && <p class="field-error" role="alert">{why}</p>}
    </div>
  );
}

export function ResetDefaults() {
  const settings = useStore(dataStore, (s) => s.settings);
  return <Button kind="ghost" icon="undo" onClick={() => void (settings && setOptions(structuredClone(settings.defaults), 'defaults'))}>Reset to defaults</Button>;
}
