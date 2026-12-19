import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { ClipLength, ClipSet, Progress } from '../../api/types.js';
import { CLIP_COUNTS, CLIP_LENGTH_CHOICES, clipLabel, DEFAULT_CTA } from '../../logic/clips.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { Switch } from '../../ui/Switch.js';

export function ClipsCard({ progress }: { progress: Progress }) {
  const id = progress.videoId;
  const lang = progress.options.target?.language ?? 'km';
  const anyDone = progress.episodes.some((e) => e.status === 'done');
  const [count, setCount] = useState(1);
  const [length, setLength] = useState<ClipLength | 'hand'>('auto');
  const done = progress.episodes.filter((e) => e.status === 'done');
  const [ep, setEp] = useState('');
  const [seconds, setSeconds] = useState(60);
  const [hook, setHook] = useState(false);
  const [cta, setCta] = useState(DEFAULT_CTA[lang]);
  const [set, setSet] = useState<ClipSet | null>(null);
  useEffect(() => {
    api.getClips(id).then(setSet, () => setSet(null));
  }, [id]);
  const make = useAction(async () => {
    if (length === 'hand') {
      await api.handClip(id, ep || done[0]!.id, seconds, cta);
      location.hash = `#movie/${id}/clip/1`;
      return 'Clip made: slide it into place.';
    }
    const made = await api.makeClips(id, count, length, cta, hook);
    setSet(made);
    return `${made.clips.length} clip${made.clips.length === 1 ? '' : 's'} made.`;
  });

  return (
    <Card id="clips" title="Clips for TikTok and Facebook">
      <div class="clipscard">
        <p class="hint">
          DeepSeek reads the whole film and picks one scene that tells a small story: it starts where a new viewer learns who the
          characters are and what is at stake, builds the conflict, and ends on a cliffhanger. Your end line shows over its last seconds. The parts are not changed.
        </p>
        <form class="clips-form" onSubmit={(e) => { e.preventDefault(); void make.run(); }}>
          {length !== 'hand' && (
            <Field label="How many" id="clips-count">
              <select id="clips-count" value={count} onChange={(e) => setCount(Number(e.currentTarget.value))}>
                {CLIP_COUNTS.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
          )}
          <Field label="Length" id="clips-length">
            <select id="clips-length" value={length} onChange={(e) => setLength(e.currentTarget.value as ClipLength | 'hand')}>
              {CLIP_LENGTH_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          {length === 'hand' && (
            <>
              <Field label="Seconds" hint="10 or more. You slide it in the editor; the length stays." id="clips-seconds">
                <input id="clips-seconds" type="number" min={10} step={1} required value={seconds} onInput={(e) => setSeconds(e.currentTarget.valueAsNumber)} />
              </Field>
              <Field label="Part" id="clips-part">
                <select id="clips-part" value={ep || done[0]?.id} onChange={(e) => setEp(e.currentTarget.value)}>
                  {done.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </select>
              </Field>
            </>
          )}
          <Field label="End line" hint="Shown over the last 3 seconds. Empty: no end line." id="clips-cta" class="clips-cta">
            <input id="clips-cta" class={lang === 'km' ? 'km' : undefined} type="text" maxLength={80} value={cta} onInput={(e) => setCta(e.currentTarget.value)} />
          </Field>
          {length !== 'hand' && <Switch id="clips-hook" checked={hook} label="Curious line at the start" hint="DeepSeek writes one short line shown over the first 3 seconds. Off: the scene speaks for itself." onChange={setHook} />}
          <div class="btn-row">
            <Button kind="primary" type="submit" icon="scissors" busy={make.busy} busyLabel="Making clips…" disabled={!anyDone}>{length === 'hand' ? 'Make and open the editor' : 'Make clips'}</Button>
            {!anyDone && <span class="hint">Clips are cut from finished parts: finish a part first.</span>}
          </div>
        </form>
        <ErrorBox message={make.error} />

        {set && set.clips.length > 0 && (
          <ol class="clips-list">
            {set.clips.map((c) => {
              const src = `${api.fileUrl(id, c.ep, c.file)}?v=${encodeURIComponent(c.edited ?? set.made)}`;
              return (
                <li key={`${set.made}-${c.n}`} class="clip-item">
                  <video controls preload="metadata" src={src} aria-label={clipLabel(c, progress)} />
                  <div class="clip-text">
                    <h3>{clipLabel(c, progress)}</h3>
                    {c.hook && <p class={lang === 'km' ? 'km clip-hook' : 'clip-hook'}>{c.hook}</p>}
                    {c.reason && <p class="hint">{c.reason}</p>}
                    <div class="card-actions">
                      <Button kind="secondary" icon="scissors" href={`#movie/${id}/clip/${c.n}`}>Edit</Button>
                      <Button kind="ghost" icon="download" href={api.fileUrl(id, c.ep, c.file)} download={c.file}>Download</Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {make.busy && (
          <div class="busy-screen" role="alertdialog" aria-modal="true" aria-live="polite" aria-label="Making clips">
            <div class="busy-card">
              <span class="spin" aria-hidden="true" />
              <strong>Making clips…</strong>
              <p>{length === 'hand' ? 'The first cut is made, then the editor opens.' : 'DeepSeek is picking, then each clip is cut.'} This can take a few minutes. Keep this page open.</p>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
