import { useEffect, useRef, useState } from 'preact/hooks';
import type { Progress } from '../../api/types.js';
import { copyKey, downloadChoice, inBackground, speedWord } from '../../state/download.js';
import { toast } from '../../state/toast.js';
import { playerStore } from '../../state/player.js';
import { prefs, SPEEDS, type DownloadFile } from '../../state/prefs.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { Segmented } from '../../ui/Segmented.js';
import { Select } from '../../ui/Select.js';
import { normalSpeed } from './SpeedPicker.js';

const FILES: { value: DownloadFile; label: string }[] = [
  { value: 'video', label: 'Video (mp4)' },
  { value: 'voice', label: 'Voice only (m4a)' },
  { value: 'srt', label: 'Subtitles (srt)' },
];

export function DownloadDialog({ id, ep, part, progress, dirty, exportFirst, onClose }: { id: string; ep: string; part: string; progress: Progress | null; dirty: boolean; exportFirst: () => Promise<unknown>; onClose: () => void }) {
  const card = useRef<HTMLDialogElement>(null);
  const global = useStore(playerStore, (s) => s.speed);
  const hasMusic = !!progress?.options.audio.music;
  const [file, setFile] = useState<DownloadFile>(prefs.downloadFile);
  const [music, setMusic] = useState(prefs.downloadMusic);
  const [speed, setSpeed] = useState(global);
  const [custom, setCustom] = useState(!(SPEEDS as readonly string[]).includes(global));
  const [text, setText] = useState(String(Number(global)));
  const [speedError, setSpeedError] = useState('');
  const [phase, setPhase] = useState<'export' | 'making' | 'downloading'>('making');
  const withMusic = music && hasMusic;
  const sec = progress?.episodes.find((e) => e.id === ep);
  const slow = file === 'video' && speed !== '1';

  const go = useAction(async () => {
    if (dirty) {
      setPhase('export');
      await exportFirst();
    }
    setPhase('making');
    const get = () => downloadChoice(id, ep, { file, speed, music: withMusic }, () => setPhase('downloading'));
    if (slow) {
      const job = { key: copyKey(id, ep, speed, withMusic), videoId: id, ep, partTitle: part, partSec: sec ? sec.end - sec.start : 0, speed, ...(withMusic ? {} : { kind: 'no-music' }) };
      onClose();
      void inBackground(job, get).then(() => toast(`Download started: ${part}.`), () => {});
      return;
    }
    await get();
    onClose();
    return `Download started: ${part}.`;
  });

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const dlg = card.current;
    dlg?.showModal();
    dlg?.querySelector<HTMLElement>('input, select')?.focus();
    return () => {
      dlg?.close(); // While it is open the page behind is inert and cannot take focus
      back?.focus();
    };
  }, []);

  const pace = speed === '1' ? 'normal speed' : speedWord(speed);
  const what =
    file === 'srt' ? `The subtitles, timed for ${pace}.`
    : file === 'voice' ? `The Khmer voice alone, at ${pace}.`
    : withMusic ? `The finished part with music, at ${pace}.`
    : `The finished part with only the Khmer voice, no music, at ${pace}.`;

  return (
    <dialog class="ce-dl" ref={card} aria-labelledby="dl-title" onCancel={(e) => { e.preventDefault(); if (!go.busy) onClose(); }}>
        <h2 id="dl-title">Download {part}</h2>
        <Field id="dl-file" label="File" group>
          <Segmented name="dl-file" label="File" value={file} options={FILES} onChange={(v) => { setFile(v); prefs.setDownloadFile(v); }} />
        </Field>
        <div class="ce-dl-speed">
          <Field id="dl-speed" label="Speed">
            <Select
              id="dl-speed"
              value={custom ? 'custom' : speed}
              options={[...SPEEDS.map((s) => ({ value: s, label: `${Number(s)}×` })), { value: 'custom', label: 'Custom…' }]}
              onChange={(v) => {
                setSpeedError('');
                if (v === 'custom') return setCustom(true);
                setCustom(false);
                setSpeed(v);
              }}
            />
          </Field>
          {custom && (
            <Field id="dl-speed-custom" label="Custom speed" error={speedError}>
              <input
                id="dl-speed-custom"
                type="number"
                min={0.5}
                max={2}
                step={0.05}
                inputMode="decimal"
                value={text}
                aria-invalid={speedError ? 'true' : undefined}
                onInput={(e) => {
                  const t = e.currentTarget.value;
                  setText(t);
                  const n = normalSpeed(t);
                  if (n) {
                    setSpeedError('');
                    setSpeed(n);
                  } else setSpeedError('Pick a speed from 0.50 to 2.00');
                }}
              />
            </Field>
          )}
        </div>
        {file === 'video' && (
          <Field id="dl-sound" label="Sound" group hint={hasMusic ? undefined : 'This part was made without music.'}>
            <Segmented
              name="dl-sound"
              label="Sound"
              value={withMusic ? 'with' : 'without'}
              options={[{ value: 'with', label: 'With music', disabled: !hasMusic }, { value: 'without', label: 'No music' }]}
              onChange={(v) => { setMusic(v === 'with'); prefs.setDownloadMusic(v === 'with'); }}
            />
          </Field>
        )}

        <p class="ce-dl-what">{what}</p>
        <p class="muted">{slow ? 'Made the first time (a few minutes), then kept: the next download is instant.' : 'Ready in seconds.'}</p>
        {dirty && <Callout tone="warn" title="Your changes are not exported yet">Downloads are made from the exported part, so your changes are exported first.</Callout>}
        <ErrorBox message={go.error} />
        <div class="card-actions">
          <Button disabled={go.busy} onClick={onClose}>Cancel</Button>
          <Button kind="primary" icon="download" busy={go.busy} busyLabel={phase === 'export' ? 'Exporting…' : phase === 'making' ? 'Making…' : 'Downloading…'} disabled={!!speedError} onClick={() => void go.run()}>
            {dirty ? 'Export, then download' : 'Download'}
          </Button>
        </div>
    </dialog>
  );
}
