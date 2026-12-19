import { useEffect, useRef, useState } from 'preact/hooks';
import type { VoiceState } from '../../api/types.js';
import { fetchVoice, saveVoice, voiceAudioUrl } from '../../api/client.js';
import { uploadVoice } from '../../api/upload.js';
import { cutError, saveBlocker, savedLine } from '../../logic/voice.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { Field } from '../../ui/Field.js';
import { Switch } from '../../ui/Switch.js';

export function YourVoice() {
  const [state, setState] = useState<VoiceState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'upload' | 'save' | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [words, setWords] = useState('');
  const [mine, setMine] = useState(false);
  const [v, setV] = useState(() => Date.now());
  const pick = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchVoice().then((s) => { setState(s); setWords(s.pending?.guess ?? ''); }, (e: Error) => setError(e.message));
  }, []);

  const cutProblem = cutError(from, to);
  const upload = async (file: File | undefined) => {
    if (!file || cutProblem) return;
    setBusy('upload');
    setError(null);
    try {
      const pending = await uploadVoice(file, { from, to });
      setState((s) => ({ saved: s?.saved ?? null, pending }));
      setWords(pending.guess);
      setMine(false);
      setV(Date.now());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      setState(await saveVoice(words));
      setWords('');
      setMine(false);
      setV(Date.now());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saved = state?.saved ?? null;
  const pending = state?.pending ?? null;
  const blocker = saveBlocker(pending, words, mine);
  return (
    <div class="your-voice">
      <Field group id="my-voice-saved" label="Your voice" hint={saved ? <span class="km">{saved.words}</span> : undefined}>
        {!state && !error && <p class="hint">Loading…</p>}
        {state && !saved && <Callout tone="warn">No clip saved yet: upload one below, or the movie cannot start with this voice.</Callout>}
        {saved && (
          <div class="your-voice-play">
            <audio controls preload="none" src={voiceAudioUrl('saved', v)} />
            <span class="hint">{savedLine(saved)}</span>
          </div>
        )}
      </Field>

      <Field group id="my-voice-upload" label={saved ? 'Replace it' : 'Upload a clip'} hint="A voice memo, .mp3, .wav or a video: only its sound is kept. One speaker, a quiet room, no music. 5-10 s of speech is best (3-15 s allowed); the silent ends are trimmed. From/To pick a piece of a longer recording; empty = the whole file.">
        <div class="your-voice-cut">
          <Field id="my-voice-from" label="From (s)">
            <input id="my-voice-from" type="number" min={0} step={0.1} inputMode="decimal" placeholder="start" value={from} onInput={(e) => setFrom(e.currentTarget.value)} />
          </Field>
          <Field id="my-voice-to" label="To (s)">
            <input id="my-voice-to" type="number" min={0} step={0.1} inputMode="decimal" placeholder="end" value={to} onInput={(e) => setTo(e.currentTarget.value)} />
          </Field>
          <Button icon="upload" busy={busy === 'upload'} busyLabel="Converting, guessing the words…" disabled={busy !== null || cutProblem !== null} onClick={() => pick.current?.click()}>Choose a file…</Button>
        </div>
        {cutProblem && <p class="field-error" role="alert">{cutProblem}</p>}
        <input ref={pick} type="file" accept="audio/*,video/*" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(f); }} />
      </Field>

      {pending && (
        <div class="your-voice-pending">
          <Field group id="my-voice-new" label="The new clip">
            <div class="your-voice-play">
              <audio controls preload="none" src={voiceAudioUrl('pending', v)} />
              <span class="hint">{pending.seconds.toFixed(1)} s · not saved yet</span>
            </div>
          </Field>
          {pending.note && <Callout tone="warn">{pending.note}</Callout>}
          <Field id="my-voice-words" label="Its words" hint="Khmer guesses are often wrong: listen and check every word. Wrong words make the clone worse.">
            <textarea id="my-voice-words" class="km" rows={3} value={words} placeholder="Exactly what is said in the clip" aria-describedby="my-voice-words-hint" onInput={(e) => setWords(e.currentTarget.value)} />
          </Field>
          <Switch id="my-voice-mine" checked={mine} stateWord={false} label="This is my own voice" onChange={setMine} />
          <div class="btn-row">
            <Button kind="primary" icon="check" busy={busy === 'save'} busyLabel="Saving…" disabled={busy !== null || blocker !== null} onClick={() => void save()}>Save this clip</Button>
            {blocker && <span class="hint">{blocker}</span>}
          </div>
        </div>
      )}
      {error && <Callout tone="error">{error}</Callout>}
    </div>
  );
}
