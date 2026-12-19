import type { Platform } from '../../api/types.js';
import * as api from '../../api/client.js';
import { CAPTION_MAX, PLATFORM_NAMES, textProblem } from '../../logic/schedule.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';

const NOTE: Partial<Record<Platform, string>> = {
  facebook: 'the first line is also the video title',
};

const FULL = '[FULL] ';

const splitYoutube = (text: string) => {
  const i = text.indexOf('\n');
  return i < 0 ? { title: text, description: '' } : { title: text.slice(0, i), description: text.slice(i + 1) };
};

export function FullTitleCheck({ platforms, texts, onInput, busy }: { platforms: Platform[]; texts: Partial<Record<Platform, string>>; onInput: (platform: Platform, text: string) => void; busy?: boolean }) {
  const titled = platforms.filter((p) => p !== 'tiktok');
  if (!titled.length) return null;
  const full = titled.some((p) => (texts[p] ?? '').startsWith(FULL));
  const stored = (Object.keys(texts) as Platform[]).filter((p) => p !== 'tiktok' && !titled.includes(p));
  const setFull = (on: boolean) => [...titled, ...stored].forEach((p) => {
    const t = (texts[p] ?? '').replace(/^\[FULL\] /, '');
    onInput(p, on ? FULL + t : t);
  });
  return (
    <label class="sch-check">
      <input type="checkbox" checked={full} disabled={busy} onChange={(e) => setFull(e.currentTarget.checked)} />
      <span>Add [FULL] to the title <span class="hint">usually only for a movie of 12 minutes or longer</span></span>
    </label>
  );
}

export function PlatformTexts({ id, videoId, ep, platforms, texts, onInput, busy }: { id: string; videoId: string; ep: string; platforms: Platform[]; texts: Partial<Record<Platform, string>>; onInput: (platform: Platform, text: string) => void; busy?: boolean }) {
  const describe = useAction(async () => {
    const { title } = splitYoutube(texts.youtube ?? '');
    onInput('youtube', `${title}\n${(await api.writeYoutubeDescription(videoId, ep)).description}`);
    return 'Description written.';
  });
  if (!platforms.length) return <p class="hint">Tick a platform to see its post text.</p>;
  return (
    <>
      {platforms.map((p) => {
        const text = texts[p] ?? '';
        const problem = text.trim() ? textProblem(text, p) : '';
        if (p === 'youtube') {
          const { title, description } = splitYoutube(text);
          const set = (t: string, d: string) => onInput('youtube', `${t.replace(/\n/g, ' ')}\n${d}`);
          return (
            <div key={p} class="ptext-yt">
              <Field label="YouTube title" id={`${id}-yt-title`} error={problem || undefined} hint={<span class="num">{title.trim().length} / 100</span>}>
                <input id={`${id}-yt-title`} class="km" type="text" maxLength={100} value={title} disabled={busy || describe.busy} onInput={(e) => set(e.currentTarget.value, description)} />
              </Field>
              <Field label="YouTube description" id={`${id}-yt-desc`} hint={<span class="num">{description.trim().length.toLocaleString('en')} / {CAPTION_MAX.youtube.toLocaleString('en')}</span>}>
                <textarea id={`${id}-yt-desc`} class="km" value={description} placeholder={describe.busy ? 'Writing the description…' : undefined} disabled={busy || describe.busy} onInput={(e) => set(title, e.currentTarget.value)} rows={6} />
              </Field>
              <div class="btn-row">
                <Button icon="sparkles" busy={describe.busy} busyLabel="Writing…" onClick={() => void describe.run()}>Write description with DeepSeek</Button>
              </div>
              <ErrorBox message={describe.error} />
            </div>
          );
        }
        return (
          <Field key={p} label={`${PLATFORM_NAMES[p]} text`} jargon={NOTE[p]} id={`${id}-${p}`} error={problem || undefined} hint={<span class="num">{text.trim().length.toLocaleString('en')} / {CAPTION_MAX[p].toLocaleString('en')}</span>}>
            <textarea id={`${id}-${p}`} class="km" value={text} placeholder={busy ? 'Writing the text…' : undefined} disabled={busy} onInput={(e) => onInput(p, e.currentTarget.value)} rows={p === 'tiktok' ? 4 : 6} />
          </Field>
        );
      })}
    </>
  );
}
