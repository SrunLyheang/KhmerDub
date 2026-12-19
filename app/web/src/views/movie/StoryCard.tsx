import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { MovieTitles, Platform } from '../../api/types.js';
import { captionsProblem } from '../../logic/schedule.js';
import { PlatformTexts } from '../shared/PlatformTexts.js';
import { applySchedule, loadSchedule, scheduleStore } from '../../state/schedule.js';
import { useAction } from '../../state/useAction.js';
import { useStore } from '../../state/store.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';

function TitleBox({ videoId, kind, titles }: { videoId: string; kind: 'facebook' | 'youtube'; titles: MovieTitles | null }) {
  const yt = kind === 'youtube';
  const [editing, setEditing] = useState(false);
  const [en, setEn] = useState('');
  const [km, setKm] = useState('');
  const save = useAction(async () => {
    applySchedule(await api.putTitles(videoId, yt ? { yt: km.trim() } : { en: en.trim(), km: km.trim() }));
    setEditing(false);
    return 'Title saved. The post texts use it.';
  });
  const rewrite = useAction(async () => {
    applySchedule(await api.writeTitles(videoId, kind));
    return `DeepSeek wrote a new ${yt ? 'YouTube' : 'Facebook'} title.`;
  });
  const restore = useAction(async (old: { en: string; km: string; yt?: string }) => {
    applySchedule(await api.putTitles(videoId, yt ? { yt: old.yt ?? '' } : { en: old.en, km: old.km }));
    return 'Earlier title put back.';
  });
  const key = (t: { en: string; km: string; yt?: string }) => (yt ? t.yt ?? '' : `${t.km}\n${t.en}`);
  const earlier = (titles?.history ?? []).filter((t, i, all) => key(t) && key(t) !== (titles ? key(titles) : '') && all.findIndex((u) => key(u) === key(t)) === i);
  const options = (yt ? (titles?.options?.youtube ?? []).map((t) => ({ en: titles?.en ?? '', km: titles?.km ?? '', yt: t })) : (titles?.options?.facebook ?? []).map((t) => ({ ...t, yt: titles?.yt })))
    .filter((t) => key(t) !== (titles ? key(titles) : ''));
  const shown = yt ? titles?.yt : titles?.km;
  const open = () => { setEn(titles?.en ?? ''); setKm((yt ? titles?.yt : titles?.km) ?? ''); setEditing(true); };
  return (
    <section class="story-post story-titlebox">
      <header>
        <h3>{yt ? 'YouTube title' : 'Facebook title'}</h3>
        {!editing && (
          <>
            <Button kind="ghost" icon="sparkles" busy={rewrite.busy} busyLabel="Writing…" disabled={yt && !titles} onClick={() => void rewrite.run()}>{shown ? 'Write again' : 'Write'}</Button>
            <Button kind="ghost" disabled={yt && !titles} onClick={open}>Edit</Button>
          </>
        )}
      </header>
      {editing ? (
        <form class="sch-form" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
          {!yt && (
            <Field label="English (optional)" id="story-title-en">
              <input id="story-title-en" type="text" maxLength={90} value={en} onInput={(e) => setEn(e.currentTarget.value)} />
            </Field>
          )}
          <Field label={yt ? 'Khmer, longer: tells a piece of the story (empty = the Facebook title)' : 'Khmer'} id={`story-title-${kind}`}>
            <input id={`story-title-${kind}`} class="km" type="text" maxLength={90} value={km} onInput={(e) => setKm(e.currentTarget.value)} />
          </Field>
          <div class="btn-row">
            <Button kind="primary" type="submit" icon="check" busy={save.busy} busyLabel="Saving…" disabled={!yt && !km.trim()}>Save</Button>
            <Button kind="ghost" icon="x" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
          <ErrorBox message={save.error} />
        </form>
      ) : shown ? (
        <div class="story-titletext">
          <p class="story-km km">{shown}</p>
          {!yt && titles?.en && <p class="story-en">{titles.en}</p>}
        </div>
      ) : (
        <p class="hint">
          {yt
            ? titles ? 'No YouTube title yet: YouTube uses the Facebook title. Press Write for a longer one that tells more of the story.' : 'Write the Facebook title first.'
            : 'No title yet. Press Write for DeepSeek\'s, or Edit to write it yourself.'}
        </p>
      )}
      {!editing && options.length > 0 && (
        <details class="story-earlier" open>
          <summary>Other options ({options.length})</summary>
          <ul>
            {options.map((t) => (
              <li key={key(t)}>
                <div>
                  <p class="km">{yt ? t.yt : t.km}</p>
                  {!yt && <p class="story-en">{t.en}</p>}
                </div>
                <Button kind="ghost" icon="check" busy={restore.busy} busyLabel="Putting…" onClick={() => void restore.run(t)}>Use this</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!editing && earlier.length > 0 && (
        <details class="story-earlier">
          <summary>Earlier titles ({earlier.length})</summary>
          <ul>
            {earlier.map((t) => (
              <li key={key(t)}>
                <div>
                  <p class="km">{yt ? t.yt : t.km}</p>
                  {!yt && <p class="story-en">{t.en}</p>}
                  <p class="hint">{t.by === 'deepseek' ? 'DeepSeek' : 'You'} · {new Date(t.at).toLocaleString()}</p>
                </div>
                <Button kind="ghost" icon="check" busy={restore.busy} busyLabel="Putting back…" onClick={() => void restore.run(t)}>Use this</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <ErrorBox message={rewrite.error || restore.error} />
    </section>
  );
}

function OriginalTitle({ videoId, loaded }: { videoId: string; loaded: string }) {
  const [saved, setSaved] = useState(loaded);
  const [text, setText] = useState(loaded);
  useEffect(() => { setSaved(loaded); setText(loaded); }, [loaded]);
  const save = useAction(async () => {
    const t = await api.putOriginalTitle(videoId, text);
    setSaved(t);
    setText(t);
    return t ? 'Saved. DeepSeek reads it next time it writes the titles or the story.' : 'Original title removed.';
  });
  return (
    <section class="story-original">
      <form class="sch-form" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <Field label="Original title (paste the one you found, any language)" id="story-original-title">
          <input id="story-original-title" type="text" maxLength={200} value={text} placeholder="e.g. 重生之我是首富" onInput={(e) => setText(e.currentTarget.value)} />
        </Field>
        <div class="btn-row">
          <Button kind="ghost" type="submit" icon="check" busy={save.busy} busyLabel="Saving…" disabled={text.trim() === saved}>Save</Button>
        </div>
        <ErrorBox message={save.error} />
      </form>
    </section>
  );
}

export function StoryCard({ videoId, ep, refresh }: { videoId: string; ep: string; refresh: number }) {
  const titles = useStore(scheduleStore, (s) => s.data?.titles[videoId] ?? null);
  const [story, setStory] = useState<string | null | undefined>(undefined);
  const [original, setOriginal] = useState('');
  const [loadError, setLoadError] = useState('');
  const [texts, setTexts] = useState<Partial<Record<Platform, string>>>({});
  const [built, setBuilt] = useState<Partial<Record<Platform, string>>>({});
  useEffect(() => { setStory(undefined); setOriginal(''); }, [videoId]);
  useEffect(() => {
    void loadSchedule();
    let alive = true;
    setLoadError('');
    api.getCover(videoId).then(
      (c) => { if (alive) { setStory(c.story); setOriginal(c.originalTitle); } },
      (e: Error) => { if (alive) setLoadError(`Couldn't load the saved story: ${e.message}`); },
    );
    return () => void (alive = false);
  }, [videoId, refresh]);
  const hasTitles = !!titles;
  useEffect(() => {
    if (!hasTitles) return void (setTexts({}), setBuilt({}));
    api.renderCaption(videoId, ep).then((c) => { setTexts(c.captions); setBuilt(c.captions); }, () => { setTexts({}); setBuilt({}); });
  }, [videoId, ep, hasTitles, titles?.en, titles?.km, titles?.yt]);
  const platforms = Object.keys(built) as Platform[];
  const dirty = platforms.some((p) => (texts[p] ?? '') !== (built[p] ?? ''));
  const problem = captionsProblem(texts, platforms);
  const saveTexts = useAction(async () => {
    const c = await api.savePartTexts(videoId, ep, texts);
    setTexts(c.captions);
    setBuilt(c.captions);
    return 'Post texts saved. Post now and Schedule use them.';
  });
  const resetTexts = useAction(async () => {
    const c = await api.savePartTexts(videoId, ep, {});
    setTexts(c.captions);
    setBuilt(c.captions);
    return 'Post texts built from the title again.';
  });
  const onInput = (p: Platform, text: string) => setTexts((t) => ({ ...t, [p]: text }));
  const tell = useAction(async () => {
    const p = await api.writeGeminiPrompt(videoId, !!story, 'anime', true);
    setStory(p.story ?? null);
    return 'DeepSeek wrote the story.';
  });

  return (
    <Card id="story" title="Story and post text">
      <div class="storycard">
        <OriginalTitle videoId={videoId} loaded={original} />
        <div class="story-grid">
          <TitleBox videoId={videoId} kind="facebook" titles={titles} />
          <TitleBox videoId={videoId} kind="youtube" titles={titles} />
        </div>

        <section class="story-summary">
          <header class="story-summary-head">
            <h3>Story</h3>
            <Button kind="ghost" icon="sparkles" busy={tell.busy} busyLabel="Writing…" disabled={story === undefined} onClick={() => void tell.run()}>{story ? 'Write again' : 'Write story'}</Button>
          </header>
          {story ? <p>{story}</p> : story === null ? <p class="hint">No story yet. Press Write story for DeepSeek's summary of the film.</p> : !loadError && <p class="hint" role="status">Loading…</p>}
          <ErrorBox message={loadError || tell.error} />
        </section>

        <section class="story-posts">
          <h3>Post text, part 1</h3>
          <p class="hint">Edit and save: Post now and Schedule start from these texts. A new title builds them again.</p>
          {platforms.length ? (
            <form class="sch-form" onSubmit={(e) => { e.preventDefault(); void saveTexts.run(); }}>
              <PlatformTexts id={`story-text-${videoId}-${ep}`} videoId={videoId} ep={ep} platforms={platforms} texts={texts} busy={saveTexts.busy || resetTexts.busy} onInput={onInput} />
              <div class="btn-row">
                <Button kind="primary" type="submit" icon="check" busy={saveTexts.busy} busyLabel="Saving…" disabled={!dirty || !!problem}>Save texts</Button>
                {dirty && <Button kind="ghost" icon="x" onClick={() => setTexts(built)}>Undo changes</Button>}
                <Button kind="ghost" icon="redo" busy={resetTexts.busy} busyLabel="Rebuilding…" onClick={() => void resetTexts.run()}>Build from the title again</Button>
              </div>
              {dirty && problem && <p class="hint">{problem}</p>}
              <ErrorBox message={saveTexts.error || resetTexts.error} />
            </form>
          ) : (
            <p class="hint">Post texts appear once the movie has a title.</p>
          )}
        </section>
      </div>
    </Card>
  );
}
