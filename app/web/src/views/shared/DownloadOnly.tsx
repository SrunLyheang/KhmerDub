import { useEffect, useState } from 'preact/hooks';
import { grab, grabProgress } from '../../api/client.js';
import type { LoadProgress } from '../../api/types.js';
import { fraction, LOAD_STEPS, progressLine } from '../../logic/loading.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';

export function useDownloadOnly(links: string[]) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => grabProgress().then(setProgress, () => undefined), 1000);
    return () => {
      clearInterval(t);
      setProgress(null);
    };
  }, [busy]);
  const go = async () => {
    setBusy(true);
    setSaved([]);
    setError(null);
    const failed: string[] = [];
    for (const l of links) {
      try {
        const { path } = await grab(l);
        setSaved((s) => [...s, path]);
      } catch (e) {
        const why = (e as Error).message;
        failed.push(links.length > 1 ? `${l}: ${why}` : why);
      }
    }
    if (failed.length) setError(failed.join(' · '));
    setBusy(false);
  };
  return { links, busy, saved, error, progress, go };
}
export type DownloadOnlyState = ReturnType<typeof useDownloadOnly>;

export const DownloadOnlyButton = ({ dl }: { dl: DownloadOnlyState }) => (
  <Button icon="download" busy={dl.busy} busyLabel="Downloading…" disabled={!dl.links.length} onClick={() => void dl.go()}>Download only</Button>
);

export const DOWNLOAD_ONLY_HINT = 'Saves the original video (best quality, with its sound) to Downloads, one folder per video. No movie is made.';

export function LoadBar({ progress }: { progress: LoadProgress }) {
  const f = fraction(progress);
  const label = LOAD_STEPS.find((s) => s.stage === progress.stage)!.label;
  return (
    <div class="linkload-bar">
      {f === null ? <progress class="progressbar" aria-label={label} /> : <progress class="progressbar" max={1} value={f} aria-label={label} />}
      <span class="num muted">{[f === null ? '' : `${Math.floor(f * 100)}%`, progressLine(progress)].filter(Boolean).join(' · ')}</span>
    </div>
  );
}

export function DownloadOnlyStatus({ dl }: { dl: DownloadOnlyState }) {
  const { links, busy, saved, error, progress } = dl;
  const step = progress && LOAD_STEPS.find((s) => s.stage === progress.stage)!.label;
  return (
    <>
      {saved.map((p) => <p key={p} class="hint"><Icon name="check" /> Saved {p}</p>)}
      {busy && progress && (
        <div class="stack" role="status">
          <p>
            {links.length > 1 && <span class="num muted">{saved.length + 1} of {links.length} · </span>}
            {progress.title && <strong>{progress.title}</strong>} {step}…
          </p>
          {(progress.stage === 'video' || progress.stage === 'audio') && <LoadBar progress={progress} />}
        </div>
      )}
      {error && <ErrorBox message={error} />}
    </>
  );
}

export function DownloadOnly({ links }: { links: string[] }) {
  const dl = useDownloadOnly(links);
  return (
    <div class="stack">
      <div class="btn-row">
        <DownloadOnlyButton dl={dl} />
      </div>
      <p class="hint">{DOWNLOAD_ONLY_HINT}</p>
      <DownloadOnlyStatus dl={dl} />
    </div>
  );
}
