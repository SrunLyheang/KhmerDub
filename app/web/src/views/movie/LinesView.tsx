import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Cue, Genders } from '../../api/types.js';
import { flagContext, flagInfo, flagged, flagSeverity, type FlagContext } from '../../logic/flagged.js';
import { clock, plural } from '../../logic/format.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { LineTools, type Gender } from './lineTools.js';
import { Icon } from '../../ui/Icon.js';
import { Pill } from '../../ui/Pill.js';
import { Switch } from '../../ui/Switch.js';
import { MY_VOICE } from '../../logic/options.js';
import { navigate } from '../../router.js';
import { refreshLibrary } from '../../state/data.js';
import { useMovieProgress } from '../../state/movie.js';
import { playPart, playerStore, reloadIfPlaying, seekTo } from '../../state/player.js';
import { prefs } from '../../state/prefs.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';

const squash = (t: string) => t.replace(/\s+/g, ' ').trim();

interface RowProps {
  id: string;
  ep: string;
  cue: Cue;
  initial: string;
  fix: boolean;
  onEdit: (n: number, text: string) => void;
  onPlay: (cue: Cue) => void;
  english: boolean;
  gender: Gender | null;
  onGender: (n: number, g: Gender) => void;
  ctx: FlagContext | undefined;
  onGlossaryAdded: () => void;
  onPrev?: () => void;
}

function LineRow({ id, ep, cue, initial, fix, onEdit, onPlay, english, gender, onGender, ctx, onGlossaryAdded, onPrev }: RowProps) {
  const [km, setKm] = useState(initial);
  const ta = useRef<HTMLTextAreaElement>(null);
  const info = flagInfo(cue, km, english, ctx);
  const bad = info?.reason;
  const zhRef = useRef<HTMLDivElement>(null);
  const setText = (text: string) => {
    setKm(text);
    onEdit(cue.n, text);
  };
  // A line the voice cannot say right (empty, Thai or Chinese letters, over 2x) is red, as in the editor.
  return (
    <li id={`line-${cue.n}`} class={`linerow${bad ? ' is-flagged' : ''}${info && flagSeverity(info) === 'red' ? ' is-red' : ''}`}>
      <div class="linemeta">
        <b class="num">{cue.n}</b>
        <span class="num muted">{clock(cue.start / 1000)}</span>
        {bad && <Pill tone="error" icon="alert">{bad}</Pill>}
        {onPrev && info && flagSeverity(info) === 'red' && <Button kind="ghost" icon="up" size="sm" onClick={onPrev}>Previous line</Button>}
        {fix && <Button icon="play" ariaLabel={`Play from ${clock(cue.start / 1000)}`} onClick={() => onPlay(cue)} />}
      </div>
      <div class="linezh" lang="zh" ref={zhRef}>{cue.zh || '—'}</div>
      <textarea
        ref={ta}
        class="linekm"
        lang="km"
        rows={2}
        value={km}
        aria-label={`Line ${cue.n} in Khmer`}
        onInput={(e) => setText(e.currentTarget.value)}
      />
      <LineTools id={id} ep={ep} cue={cue} km={km} info={info} ctx={ctx} ta={ta} zh={zhRef} onText={setText} gender={gender} onGender={onGender} onGlossaryAdded={onGlossaryAdded}
        hint={info?.detail && <p class="hint linehint">{info.detail}</p>} />
    </li>
  );
}

export function LinesView({ id, ep }: { id: string; ep: string }) {
  const { progress } = useMovieProgress(id);
  const part = progress?.episodes.find((e) => e.id === ep);
  const title = progress?.title ?? '';
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const kmRef = useRef<string[]>([]);
  const [genders, setGenders] = useState<Genders>({});
  const savedGenders = useRef('{}');
  const [gen, setGen] = useState(0);
  const [, tick] = useState(0);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [changedOnly, setChangedOnly] = useState(false);
  const opened = useRef<string[]>([]);
  const [find, setFind] = useState('');
  const [visible, setVisible] = useState<number[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [glossaryText, setGlossaryText] = useState('');
  const [glossaryLoaded, setGlossaryLoaded] = useState(false);
  const loadGlossary = () =>
    void api.getGlossary().then(
      (t) => {
        setGlossaryText(t);
        setGlossaryLoaded(true);
      },
      () => setGlossaryLoaded(true),
    );
  useEffect(() => loadGlossary(), []);
  const ctx = useMemo(() => (cues ? flagContext(cues, kmRef.current, glossaryText) : undefined), [cues, gen, glossaryText]);

  useEffect(() => {
    let alive = true;
    setCues(null);
    setLoadError('');
    api.getSrt(id, ep).then(
      ({ cues: list, genders: marks }) => {
        if (!alive) return;
        setGenders(marks);
        savedGenders.current = JSON.stringify(marks);
        let km = list.map((c) => c.km);
        opened.current = km.slice();
        const d = prefs.draft(id, ep);
        if (d && d.length === km.length && d.some((t, i) => t !== km[i])) {
          km = d;
          toast('Your unsaved lines for this part were restored.');
        }
        kmRef.current = km;
        setCues(list);
        setGen((g) => g + 1);
      },
      (e: Error) => alive && setLoadError(e.message),
    );
    return () => void (alive = false);
  }, [id, ep]);

  const fix = part?.status === 'done';
  const review = part?.status === 'review';
  const english = progress?.options.target?.language === 'en';
  // One voice too (the runner gives a marked line that gender's voice); not with no voice or the user's cloned voice
  // (OmniVoice cannot speak in an Edge voice).
  const pickGender = review && !!progress && !progress.options.voice.off && progress.options.voice.role !== MY_VOICE;
  const isBad = (c: Cue) => flagged(c, kmRef.current[c.n - 1] ?? '', english, ctx);
  const isChanged = (c: Cue) => (kmRef.current[c.n - 1] ?? '') !== (opened.current[c.n - 1] ?? '');

  // The order and the filter are worked out when the view opens and when a filter changes, never while typing: a line
  // does not jump away or vanish while it is being fixed.
  useEffect(() => {
    if (!cues) return;
    const q = find.trim().toLowerCase();
    const order = [...cues].sort((a, b) => (fix ? 0 : Number(isBad(b)) - Number(isBad(a))) || a.n - b.n);
    setVisible(order.filter((c) => (!flaggedOnly || isBad(c)) && (!changedOnly || isChanged(c)) && (!q || c.zh.toLowerCase().includes(q) || (kmRef.current[c.n - 1] ?? '').toLowerCase().includes(q))).map((c) => c.n));
    // IsBad reads the text through a ref on purpose. glossaryLoaded: the first read re-orders once; a glossary
    // changed later by Add to glossary re-flags rows but never moves them. eslint-disable-next-line
    // react-hooks/exhaustive-deps
  }, [cues, gen, flaggedOnly, changedOnly, find, fix, glossaryLoaded]);

  const dirty = () => !!cues && (cues.some((c, i) => kmRef.current[i] !== c.km) || JSON.stringify(genders) !== savedGenders.current);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!dirty()) return;
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  const onEdit = (n: number, text: string) => {
    kmRef.current[n - 1] = text;
    prefs.setDraft(id, ep, kmRef.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => tick((t) => t + 1), 300);
  };

  const [allowEmpty, setAllowEmpty] = useState(false);
  const save = async () => {
    await api.putSrt(id, ep, cues!.map((c, i) => ({ ...c, km: kmRef.current[i] ?? c.km })), pickGender ? genders : undefined, allowEmpty);
    savedGenders.current = JSON.stringify(genders);
    prefs.clearDraft(id, ep);
  };
  const back = () => navigate({ name: 'movie', id });
  const approve = useAction(async (all: boolean) => {
    await save();
    const r = await api.approve(id, all ? { all: true } : { ep });
    void refreshLibrary();
    back();
    return r.started ? 'Approved: making the voice now.' : 'Approved: added to the queue.';
  });
  const saveOnly = useAction(async () => {
    await save();
    return 'Saved. This part still waits for Approve.';
  });
  const reburn = useAction(async () => {
    const changed = cues!.filter((c, i) => squash(kmRef.current[i] ?? '') !== c.km).length;
    await save();
    const r = await api.reburn(id, ep);
    reloadIfPlaying(id, ep);
    void refreshLibrary();
    back();
    if (r.burned === false) return changed ? `Saved: ${plural(changed, 'line')} changed. Subtitles are not burned in, so the video stays as it is.` : 'Saved. Subtitles are not burned in, so the video stays as it is.';
    return changed ? `Fixed: ${plural(changed, 'line')} changed.` : 'Burned again.';
  });

  const onGender = (n: number, g: Gender) =>
    setGenders(({ [n]: _, ...rest }) => (g === 'auto' ? rest : { ...rest, [n]: g }));

  const play = (c: Cue) => {
    const cur = playerStore.get().current;
    if (cur && cur.videoId === id && cur.ep === ep) return seekTo(c.start / 1000);
    playPart(id, ep, { title, partTitle: part?.title ?? ep }, { startAt: c.start / 1000 });
  };

  const flaggedCount = cues ? cues.filter(isBad).length : 0;
  const changedCount = cues ? cues.filter(isChanged).length : 0;
  const goPrev = (n: number) => {
    setFlaggedOnly(false);
    setChangedOnly(false);
    setFind('');
    setTimeout(() => {
      const row = document.getElementById(`line-${n - 1}`);
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector('textarea')?.focus({ preventScroll: true });
    }, 0);
  };
  const partTitle = part?.title ?? `Part ${Number(ep.slice(2))}`;
  const crumb = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {title || 'Movie'}
    </a>
  );

  if (loadError) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Lines · {partTitle}</h1>
        <ErrorBox message={loadError} />
        <div><Button icon="left" href={`#movie/${id}`}>Back to the movie</Button></div>
      </>
    );
  }
  const mode = fix ? 'fix' : review ? 'review' : null;
  if (!cues || !progress || !mode) {
    return (
      <>
        {crumb}
        <h1 data-heading tabIndex={-1}>Lines · {partTitle}</h1>
        <p class="muted" role="status">Loading…</p>
      </>
    );
  }
  const reviewCount = progress.episodes.filter((e) => e.status === 'review').length;
  return (
    <>
      {crumb}
      <div class="view-head">
        <h1 data-heading tabIndex={-1}>{fix ? 'Fix lines' : 'Check translation'} · {partTitle}</h1>
      </div>
      <p class="hint">
        {fix
          ? 'Fixes what is written, not what is said: the voice stays as it is. Only the words can change; every line keeps its number and time.'
          : 'Only the words can change: every line keeps its number and time. Flagged lines come first: empty, Thai or Chinese letters, English left in, a glossary term not used, much shorter or longer than the original, so much text that the voice runs into the next line (Rushed), a question without a ?, or the same line twice in a row (Repeated line).'}
      </p>
      <div class="linetoolbar">
        <Switch id="flagged-only" checked={flaggedOnly} onChange={setFlaggedOnly} label={`Show flagged only (${flaggedCount})`} />
        <Switch id="changed-only" checked={changedOnly} onChange={setChangedOnly} label={`Show changed only (${changedCount})`} />
        <Field id="find-lines" label="Find in lines" class="grow">
          <input id="find-lines" type="search" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
        </Field>
      </div>
      {visible.length === 0 ? (
        <p class="muted">{flaggedOnly || changedOnly || find ? 'No line matches.' : 'This part has no lines.'}</p>
      ) : (
        <ol class="lines">
          {visible.map((n) => {
            const c = cues[n - 1]!;
            return <LineRow key={`${gen}-${n}`} id={id} ep={ep} cue={c} initial={kmRef.current[n - 1] ?? ''} fix={fix} onEdit={onEdit} onPlay={play} english={english}
              gender={pickGender ? genders[n] ?? 'auto' : null} onGender={onGender} ctx={ctx} onGlossaryAdded={loadGlossary} onPrev={n > 1 ? () => goPrev(n) : undefined} />;
          })}
        </ol>
      )}
      <div class="linesbar">
        <div class="btn-row">
          {fix ? (
            <Button kind="primary" icon="redo" busy={reburn.busy} busyLabel="Re-burning…" onClick={() => void reburn.run()}>Save and re-burn</Button>
          ) : (
            <>
              <Button kind="primary" icon="play" busy={approve.busy} busyLabel="Approving…" onClick={() => void approve.run(false)}>Approve and make the voice</Button>
              <Button icon="check" disabled={approve.busy} title="Saves this part, then approves every part of this movie that waits for a check, as it is on the server" onClick={() => void approve.run(true)}>{`Approve all parts (${reviewCount})`}</Button>
              <Button icon="check" busy={saveOnly.busy} busyLabel="Saving…" onClick={() => void saveOnly.run()}>Save</Button>
            </>
          )}
          <Button kind="ghost" icon="x" href={`#movie/${id}`}>Close</Button>
          <Switch id="allow-empty" checked={allowEmpty} onChange={setAllowEmpty} label="Allow empty lines" />
        </div>
        <ErrorBox message={approve.error || saveOnly.error || reburn.error} />
      </div>
    </>
  );
}
