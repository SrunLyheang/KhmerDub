import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { GeminiPrompt } from '../../api/types.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { SiteCover } from './SiteCover.js';
import { useAction } from '../../state/useAction.js';

const GEMINI_URL = 'https://gemini.google.com/app';

export function GeminiPromptBox({ videoId, initial, savedStory, onWritten }: { videoId: string; initial: GeminiPrompt | null; savedStory: string | null; onWritten?: () => void }) {
  const [p, setP] = useState(initial);
  const [style, setStyle] = useState<'anime' | 'real'>(initial?.style ?? 'anime');
  const [copied, setCopied] = useState<boolean | null>(null);
  const isStory = p?.kind === 'story';
  const write = useAction(async (retell: boolean, pick: 'anime' | 'real' = style) => {
    setP(await api.writeGeminiPrompt(videoId, retell, pick));
    onWritten?.();
    setCopied(null);
  });
  const back = useAction(async () => {
    setP(await api.useDefaultPrompt(videoId));
    setCopied(null);
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p!.prompt);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div class="gemini">
      <div class="gemini-head">
        <strong>Picture for the cover</strong>
        <span class="hint">{isStory ? "DeepSeek's story prompt: Gemini makes a new cover picture from the story." : "Download the video's own cover, give it to Gemini with this prompt (it redesigns it into Khmer), save the picture, then upload it here."}</span>
      </div>
      {isStory && (p?.story ?? savedStory) && (
        <>
          <strong>The story</strong>
          <p class="hint">{p?.story ?? savedStory}</p>
          <span class="hint">Saved: DeepSeek is not asked again unless you press Retell the story.</span>
        </>
      )}
      {p && (
        <>
          <textarea class="gemini-prompt" readOnly rows={10} value={p.prompt} aria-label="Prompt for Gemini" onFocus={(e) => e.currentTarget.select()} />
          {isStory && <span class="hint">Shape {p.aspect}{p.headline ? ` · title: ${p.headline}` : ''}{p.hook ? ` · hook: ${p.hook}` : ''}</span>}
        </>
      )}
      {isStory && (
        <label class="hint">
          Style{' '}
          <select value={style} aria-label="Picture style" onChange={(e) => { setStyle(e.currentTarget.value as 'anime' | 'real'); void write.run(false, e.currentTarget.value as 'anime' | 'real'); }}>
            <option value="anime">Anime</option>
            <option value="real">Real life</option>
          </select>
          {' '}· landscape 16:9 only
        </label>
      )}
      <SiteCover videoId={videoId} hint="The video's own cover, from YouTube or Bilibili. Download it and add it in Gemini with the prompt." />
      <div class="btn-row">
        {p && <Button kind={copied === true ? 'secondary' : 'primary'} icon={copied ? 'check' : 'bookmark'} onClick={() => void copy()}>{copied === true ? 'Copied' : copied === false ? "Couldn't copy: select it" : 'Copy prompt'}</Button>}
        {p && <Button icon="link" href={GEMINI_URL} target="_blank">Open Gemini</Button>}
        <Button kind="ghost" icon="sparkles" busy={write.busy} busyLabel="Writing…" onClick={() => void write.run(isStory)}>{isStory ? 'Retell the story' : savedStory ? 'Use the story prompt (DeepSeek)' : 'Write a story prompt with DeepSeek'}</Button>
        {isStory && <Button kind="ghost" busy={back.busy} busyLabel="Switching…" onClick={() => void back.run()}>Use the thumbnail prompt</Button>}
      </div>
      <ErrorBox message={write.error || back.error} />
    </div>
  );
}
