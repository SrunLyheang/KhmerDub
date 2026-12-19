import { useEffect, useMemo, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { clock, mb } from '../../logic/format.js';
import { parseLinks, urlFor } from '../../logic/links.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { Poster } from '../../ui/Poster.js';
import { Segmented } from '../../ui/Segmented.js';
import { languageLabel } from '../../logic/catalog.js';
import { fraction, LOAD_STEPS, stepStates } from '../../logic/loading.js';
import type { HistoryJob, LoadProgress } from '../../api/types.js';
import { spokenOf, spokenTranslatorNote, targetName, targetOf, withSpoken, type Spoken } from '../../logic/options.js';
import { jobPosted } from '../../logic/posted.js';
import { musicMissing } from '../../logic/loadErrors.js';
import { MusicMissing } from './MusicMissing.js';
import { dataStore } from '../../state/data.js';
import { Pill } from '../../ui/Pill.js';
import { PostedBar } from '../../ui/PostedBar.js';
import { addFiles, cancelLoad, draftStore, removeFile, retryLoad, setLinks, setMode, setOptions, type FileRow } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { DownloadOnly, LoadBar } from '../shared/DownloadOnly.js';
import { SitesHelp } from '../shared/SitesHelp.js';

function FileItem({ row }: { row: FileRow }) {
  const locked = row.state !== 'ready';
  const loaded = useStore(draftStore, (s) => s.loaded);
  const previewing = loaded?.source.kind === 'file' && loaded.source.rowId === row.id;
  return (
    <li class={`filerow${previewing ? ' is-previewing' : ''}`}>
      <div class="filerow-top">
        <span class="filerow-name">{row.file.name}</span>
        {previewing && <Pill tone="accent">Previewing</Pill>}
        <span class="num muted">{mb(row.file.size)}</span>
        {row.state !== 'uploading' && <Button icon="x" ariaLabel={`Remove ${row.file.name}`} onClick={() => removeFile(row.id)} />}
      </div>
      <Segmented name={`mode-${row.id}`} label={`How to make ${row.file.name}`} value={row.mode} disabled={locked} onChange={(m) => setMode(row.id, m)} options={[{ value: 'cut', label: 'Cut into parts' }, { value: 'single', label: 'Keep as one' }]} />
      {row.state === 'uploading' && (
        <div class="filerow-progress">
          <progress class="progressbar" max={1} value={row.total ? row.loaded / row.total : 0} aria-label={`Uploading ${row.file.name}`} />
          <span class="num muted">{row.total ? `${Math.floor((100 * row.loaded) / row.total)}% · ${mb(row.loaded)} of ${mb(row.total)}` : ''}</span>
        </div>
      )}
      {row.note && row.state !== 'uploading' && (musicMissing(row.note) !== null ? <MusicMissing file={musicMissing(row.note)!} /> : <p class={`hint${row.state === 'error' ? ' is-error' : ''}`}>{row.note}</p>)}
    </li>
  );
}

function SpokenCard() {
  const options = useStore(draftStore, (s) => s.options);
  const [other, setOther] = useState(false);
  if (!options) return null;
  const current = spokenOf(options);
  const value: Spoken = other ? 'other' : current;
  const pick = (v: Spoken) => {
    setOther(v === 'other');
    if (v !== 'other' && v !== current) setOptions(withSpoken(options, v));
  };
  return (
    <Card id="spoken-card" title="What language do they speak?">
      <Segmented name="spoken" label="Language spoken in the video" value={value} onChange={pick} options={[{ value: 'en', label: 'English' }, { value: 'zh', label: 'Chinese' }, { value: 'other', label: 'Other' }]} />
      <p class="hint">
        {value === 'en' && (targetOf(options) === 'en' ? 'English speech needs the Khmer target: pick Khmer under Look & sound → Language of the episodes, or another spoken language.' : `English speech is heard with Whisper (large-v3-turbo), then translated to ${targetName(options)}.`)}
        {value === 'zh' && `Chinese speech is heard with FunASR, then translated to ${targetName(options)}.`}
        {value === 'zh' && spokenTranslatorNote(options) && ` ${spokenTranslatorNote(options)}`}
        {value === 'other' && (
          <>
            Now: {languageLabel(options.recognition.sourceLanguage)}. Pick the language and engine in <a href="#new/look">Look & sound → Speech & translation</a>.
          </>
        )}
      </p>
    </Card>
  );
}

function LinkOk({ site, id, previewing, job }: { site: string; id: string; previewing: boolean; job: HistoryJob | undefined }) {
  return (
    <>
      <Icon name="check" />
      <span class="linkcheck-text">
        <span>
          {site} video <span class="num">{site === 'YouTube' ? id : id.slice(id.indexOf('-') + 1)}</span>
          {previewing && <> <Pill tone="accent">Previewing</Pill></>}
          {job && <> <a href={`#movie/${job.videoId}`}>In your library</a></>}
        </span>
        {job && <PostedBar count={jobPosted(job)} compact />}
      </span>
    </>
  );
}

export function LinkLoading({ label, id, progress, inPreview = false, hint }: { label: string; id?: string | undefined; progress: LoadProgress | null; inPreview?: boolean; hint?: string }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSecs((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const [thumbOk, setThumbOk] = useState(!!id && !!urlFor(id)?.startsWith('https://www.youtube.com/'));
  const stage = progress?.stage ?? 'info';
  const states = stepStates(stage);
  const f = progress ? fraction(progress) : null;
  const current = LOAD_STEPS.find((s) => s.stage === stage)!;
  const downloading = stage === 'video' || stage === 'audio';
  return (
    <div class="linkload">
      <div class="linkload-thumb" aria-hidden="true">
        {id && thumbOk ? <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" onError={() => setThumbOk(false)} /> : <Icon name="film" size={24} />}
      </div>
      <div class="linkload-body">
        <p class="linkload-title">{progress?.title ?? label}</p>
        <p class="linkload-now">
          <span role="status"><span class="spin" aria-hidden="true" /> {current.label}…</span>
          <span class="num muted linkload-clock" role="timer">{clock(secs)}</span>
        </p>
        {downloading && progress && <LoadBar progress={progress} />}
        <ol class="linkload-steps" aria-label="Loading steps">
          {LOAD_STEPS.map((s, i) => (
            <li key={s.stage} class={`is-${states[i]}`}>
              {states[i] === 'done' ? <Icon name="check" /> : <span class="dotmark" aria-hidden="true" />}
              <span>{s.label}</span>
              <span class="sr">{states[i] === 'done' ? ' (done)' : states[i] === 'current' ? ' (now)' : ''}</span>
            </li>
          ))}
        </ol>
        <p class="hint">{hint ?? (inPreview ? 'A long movie takes a few minutes. The picture appears here when it is ready.' : 'A long movie takes a few minutes. You can go on to Look & sound meanwhile.')}</p>
        <div><Button kind="ghost" icon="x" onClick={() => void cancelLoad()}>Cancel loading</Button></div>
      </div>
    </div>
  );
}

function LoadCard({ hasSource }: { hasSource: boolean }) {
  const loadState = useStore(draftStore, (s) => s.loadState);
  const loaded = useStore(draftStore, (s) => s.loaded);
  const job = useStore(dataStore, (s) => (loaded?.existing ? s.history.find((j) => j.videoId === loaded.videoId) : undefined));
  let body;
  if (loaded) {
    body = (
      <div class="loadrow is-loaded">
        <Poster videoId={loaded.videoId} title={loaded.title} size="row" />
        <div class="stack">
          <p>
            <Pill tone="accent">Previewing</Pill> <strong>{loaded.title}</strong> · <span class="num">{clock(loaded.durationSec)}</span>
          </p>
          {job && <PostedBar count={jobPosted(job)} />}
          {loaded.existing && (
            <p class="hint">
              This video already has a job. Start shows that movie with its own settings. <a href={`#movie/${loaded.videoId}`}>Open movie</a>
            </p>
          )}
        </div>
      </div>
    );
  } else if (loadState.phase === 'loading') {
    body = <LinkLoading label={loadState.label} id={loadState.id} progress={loadState.progress ?? null} />;
  } else if (loadState.phase === 'uploading') {
    body = (
      <div class="stack" role="status">
        <p>Loading “{loadState.label}”…</p>
        <progress class="progressbar" max={1} value={loadState.total ? loadState.loaded / loadState.total : 0} aria-label="Upload progress" />
        <span class="num muted">{loadState.total ? `${Math.floor((100 * loadState.loaded) / loadState.total)}% · ${mb(loadState.loaded)} of ${mb(loadState.total)}` : ''}</span>
      </div>
    );
  } else if (loadState.phase === 'error') {
    body = (
      <div class="stack">
        {musicMissing(loadState.message) !== null ? (
          <MusicMissing file={musicMissing(loadState.message)!} />
        ) : (
          <>
            <ErrorBox message={loadState.message} />
            <div class="btn-row">
              <Button icon="redo" onClick={retryLoad}>Try again</Button>
              {/another video/i.test(loadState.message) && <Button kind="ghost" icon="x" onClick={() => void cancelLoad().then(retryLoad)}>Cancel the other video</Button>}
            </div>
          </>
        )}
      </div>
    );
  } else {
    body = <p class="hint">{hasSource ? 'Getting ready to load the first video…' : 'Paste a link or add a file: the first video loads here so you can see your subtitles on it.'}</p>;
  }
  return (
    <Card id="load-card" title="Preview video">
      {body}
    </Card>
  );
}

export function SourcePicture() {
  const d = useStore(draftStore, (s) => s);
  const lines = useMemo(() => parseLinks(d.linksText), [d.linksText]);
  const count = lines.filter((l) => l.status === 'ok').length + d.files.length;
  return <LoadCard hasSource={count > 0} />;
}

export function StepSource() {
  const d = useStore(draftStore, (s) => s);
  const history = useStore(dataStore, (s) => s.history);
  const [over, setOver] = useState(false);
  const lines = useMemo(() => parseLinks(d.linksText), [d.linksText]);

  if (d.rerunOf) {
    return (
      <Card title="Source">
        <p>
          Source: <strong>{d.rerunOf.title}</strong> (this movie)
        </p>
        <p class="hint">Render again makes a new movie from this one. This one stays as it is.</p>
      </Card>
    );
  }
  return (
    <>
      <div class="sourcegrid">
        <Card id="links-card" title="Video links">
          <label class="sr" for="links">Video links, one per line</label>
          <textarea id="links" rows={7} placeholder={'https://www.youtube.com/watch?v=…\nhttps://www.bilibili.com/video/BV…'} spellcheck={false} value={d.linksText} aria-describedby="links-hint" onInput={(e) => setLinks(e.currentTarget.value)} />
          <p class="hint" id="links-hint">YouTube, Bilibili (bilibili.com or bilibili.tv), Douyin, Xigua, TikTok, Youku, iQiyi or Weibo. One per line. Several links become several movies, made one after another.</p>
          {lines.length > 0 && (
            <ul class="linkcheck" aria-label="Link check">
              {lines.map((l) => (
                <li key={l.line} class={l.status === 'bad' ? 'is-bad' : l.status === 'dup' ? 'is-dup' : `is-ok${d.loaded?.source.kind === 'link' && d.loaded.source.id === l.id ? ' is-previewing' : ''}`}>
                  {l.status === 'ok' && <LinkOk site={l.site} id={l.id} previewing={d.loaded?.source.kind === 'link' && d.loaded.source.id === l.id} job={history.find((j) => j.videoId === l.id)} />}
                  {l.status === 'bad' && (<><Icon name="alert" /> <span>Line {l.line}: {l.why[0]!.toUpperCase() + l.why.slice(1)}. See “Which sites work?” below.</span></>)}
                  {l.status === 'dup' && <span>Same video as line {l.of}: added once</span>}
                </li>
              ))}
            </ul>
          )}
          {lines.some((l) => l.status === 'ok') && <DownloadOnly links={lines.flatMap((l) => (l.status === 'ok' ? [l.text] : []))} />}
          <SitesHelp id="new" />
        </Card>
        <Card id="files-card" title="Video files">
          <label
            class={`dropzone${over ? ' is-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer?.files) addFiles(e.dataTransfer.files); }}
          >
            <Icon name="upload" size={24} />
            <span>Drop videos here or <b>choose files</b></span>
            <input class="sr" type="file" accept="video/*" multiple onChange={(e) => { if (e.currentTarget.files) addFiles(e.currentTarget.files); e.currentTarget.value = ''; }} />
          </label>
          {d.files.length > 0 && (
            <ul class="filerows">
              {d.files.map((f) => (
                <FileItem key={f.id} row={f} />
              ))}
            </ul>
          )}
        </Card>
      </div>
      <SpokenCard />
    </>
  );
}

export function useServerLoad(on: boolean): LoadProgress | null {
  const [p, setP] = useState<LoadProgress | null>(null);
  useEffect(() => {
    if (!on) return setP(null);
    const tick = () => void api.loadProgress().then(setP, () => undefined);
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, [on]);
  return p;
}
