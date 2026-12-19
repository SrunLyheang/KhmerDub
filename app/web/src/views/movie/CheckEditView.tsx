import { memo } from 'preact/compat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Cue, Genders, Options, PartSound } from '../../api/types.js';
import { flagContext, flagInfo, flagSeverity, RED_REASONS, type FlagContext, type FlagInfo, type FlagReason } from '../../logic/flagged.js';
import { clock } from '../../logic/format.js';
import { clampView, fitView, followView, fmtMs, zoomView, type View } from '../../logic/partEdit.js';
import { effective, loopMarks, trimSound } from '../../logic/partSound.js';
import { trackName } from '../../logic/musicGroups.js';
import { MY_VOICE } from '../../logic/options.js';
import { navigate } from '../../router.js';
import { refreshLibrary } from '../../state/data.js';
import { useMovieProgress } from '../../state/movie.js';
import { prefs } from '../../state/prefs.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Switch } from '../../ui/Switch.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { FilterChips } from '../../ui/FilterChips.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { PartDots } from '../home/PartDots.js';
import { CheckSound } from './CheckSound.js';
import { CheckTimeline, lineAtTime, type CheckLine, type Sound } from './CheckTimeline.js';
import { useCheckSoundPreview, type Lane } from './useCheckSoundPreview.js';
import { useCheckWaves } from './useCheckWaves.js';
import { EditorPreview } from './EditorPreview.js';
import { LineTools, type Gender } from './lineTools.js';

type Snapshot = { kms: string[]; genders: Genders };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable]');

export function CheckEditView({ id, ep }: { id: string; ep: string }) {
  const { progress } = useMovieProgress(id);
  const part = progress?.episodes.find((e) => e.id === ep);
  const partTitle = part?.title ?? `Part ${Number(ep.slice(2))}`;
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [kms, setKms] = useState<string[]>([]);
  const loaded = useRef<string[]>([]);
  const opened = useRef<string[]>([]);
  const [genders, setGenders] = useState<Genders>({});
  const savedGenders = useRef('{}');
  const [past, setPast] = useState<Snapshot[]>([]);
  const [glossaryText, setGlossaryText] = useState('');
  const loadGlossary = () => void api.getGlossary().then(setGlossaryText, () => {});
  useEffect(() => loadGlossary(), []);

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
        opened.current = km;
        const d = prefs.draft(id, ep);
        if (d && d.length === km.length && d.some((t, i) => t !== km[i])) {
          km = d;
          toast('Your unsaved lines for this part were restored.');
        }
        loaded.current = km;
        setKms(km);
        setCues(list);
      },
      (e: Error) => alive && setLoadError(e.message),
    );
    return () => void (alive = false);
  }, [id, ep]);

  const english = progress?.options.target?.language === 'en';
  const review = part?.status === 'review';
  // One voice too (the runner gives a marked line that gender's voice); not with no voice or the user's cloned voice
  // (OmniVoice cannot speak in an Edge voice).
  const pickGender = review && !!progress && !progress.options.voice.off && progress.options.voice.role !== MY_VOICE;
  const ctx = useMemo(() => (cues ? flagContext(cues, loaded.current, glossaryText) : undefined), [cues, glossaryText]);
  const flagCache = useRef<{ cues: Cue[] | null; kms: string[]; ctx: FlagContext | undefined; english: boolean; infos: (FlagInfo | null)[] }>({ cues: null, kms: [], ctx: undefined, english: false, infos: [] });
  const infos: (FlagInfo | null)[] = useMemo(() => {
    if (!cues) return [];
    const c = flagCache.current;
    const same = c.cues === cues && c.ctx === ctx && c.english === english && c.kms.length === kms.length;
    const out = cues.map((q, i) => (same && c.kms[i] === kms[i] ? c.infos[i]! : flagInfo(q, kms[i] ?? '', english, ctx)));
    flagCache.current = { cues, kms, ctx, english, infos: out };
    return out;
  }, [cues, kms, english, ctx]);

  const vid = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState({ w: 16, h: 9 });
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [lenMs, setLenMs] = useState(0);
  const len = lenMs || (part ? Math.round((part.end - part.start) * 1000) : 1000);
  const [view, setView] = useState<View>(fitView(1000));
  useEffect(() => setView(fitView(len)), [len]);
  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      setNow(v.currentTime * 1000);
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const meta = () => {
      if (v.videoWidth) setSize({ w: v.videoWidth, h: v.videoHeight });
      if (Number.isFinite(v.duration)) setLenMs(Math.round(v.duration * 1000));
    };
    const play = () => {
      setPlaying(true);
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      setPlaying(false);
      cancelAnimationFrame(raf);
      tick();
    };
    v.addEventListener('loadedmetadata', meta);
    v.addEventListener('play', play);
    v.addEventListener('pause', stop);
    v.addEventListener('seeked', tick);
    meta();
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('loadedmetadata', meta);
      v.removeEventListener('play', play);
      v.removeEventListener('pause', stop);
      v.removeEventListener('seeked', tick);
    };
  }, [cues !== null, !!progress, review]);
  useEffect(() => {
    if (playing) setView((v) => followView(v, now, len));
  }, [now, playing, len]);
  const seek = (ms: number) => {
    const t = Math.min(Math.max(0, ms), len);
    if (vid.current) vid.current.currentTime = t / 1000;
    setNow(t);
    setView((v) => followView(v, t, len));
  };
  const toggle = () => {
    const v = vid.current;
    if (v) v.paused ? void v.play().catch(() => {}) : v.pause();
  };
  const zoom = (factor: number) => setView((v) => zoomView(v, factor, now, len));
  // A trackpad pinch anywhere on the editor zooms the timeline, never the page: Chrome and Firefox send it as a wheel
  // event with ctrlKey, Safari as gesture events. Over the tracks it zooms around the pointer, elsewhere the
  // playhead.
  const editor = useRef<HTMLDivElement>(null);
  const pinch = useRef({ now, len });
  pinch.current = { now, len };
  useEffect(() => {
    const el = editor.current;
    if (!el) return;
    const at = (clientX: number, target: EventTarget | null) => {
      const ruler = el.querySelector<HTMLElement>('.ck-timeline .ce-ruler');
      const r = ruler?.getBoundingClientRect();
      if (!r || !(target instanceof Node) || !el.querySelector('.ck-timeline')!.contains(target)) return null;
      return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    };
    const apply = (factor: number, clientX: number, target: EventTarget | null) =>
      setView((v) => {
        const f = at(clientX, target);
        return zoomView(v, factor, f === null ? pinch.current.now : v.from + f * (v.to - v.from), pinch.current.len);
      });
    const wheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      apply(Math.exp(Math.max(-0.5, Math.min(0.5, ev.deltaY * 0.01))), ev.clientX, ev.target);
    };
    let last = 1;
    const start = (ev: Event) => {
      ev.preventDefault();
      last = 1;
    };
    const change = (ev: Event) => {
      ev.preventDefault();
      const g = ev as Event & { scale: number; clientX: number };
      if (g.scale > 0) apply(last / g.scale, g.clientX, ev.target);
      last = g.scale;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', start);
    el.addEventListener('gesturechange', change);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', start);
      el.removeEventListener('gesturechange', change);
    };
  }, [cues !== null, !!progress, review]);

  const [sel, setSel] = useState(0);
  const [find, setFind] = useState('');
  const [show, setShow] = useState<'all' | 'red' | 'amber' | 'changed'>('all');
  const changed = (i: number) => (kms[i] ?? '') !== (opened.current[i] ?? '');
  const [reason, setReason] = useState<FlagReason | ''>('');
  const matches = (i: number) => {
    const f = infos[i];
    if (reason) return f?.reason === reason;
    if (show === 'all') return true;
    if (show === 'changed') return changed(i);
    return !!f && flagSeverity(f) === show;
  };
  const filtering = show !== 'all' || reason !== '';
  const jumpWord = reason ? reason.toLowerCase() : show === 'red' ? 'red' : show === 'amber' ? 'to look at' : show === 'changed' ? 'changed' : 'flagged';
  const [lang, setLang] = useState<'km' | 'zh'>('km');
  const waves = useCheckWaves(id, ep);
  const [muted, setMuted] = useState<Record<Lane, boolean>>({ zh: true, bg: false, mu: false });
  const onMute = useCallback((t: Lane) => setMuted((m) => ({ ...m, [t]: !m[t] })), []);
  const separated = !!progress?.options.audio.separateVocals;
  const [tab, setTab] = useState<'lines' | 'sound'>('lines');
  const [movieAudio, setMovieAudio] = useState<Options['audio'] | null>(null);
  const savedSound = useRef<PartSound | null>(null);
  const [draftSound, setDraftSound] = useState<PartSound | null>(null);
  const [soundError, setSoundError] = useState('');
  const [trackSec, setTrackSec] = useState(0);
  // The Sound tab can be changed only once this has arrived, so an edit never starts from the movie's settings.
  useEffect(() => {
    if (!review) return;
    api.getPartSound(id, ep).then((r) => {
      savedSound.current = r.part;
      setDraftSound(r.part);
      setMovieAudio(r.movie);
    }, (e: Error) => setSoundError(e.message));
  }, [id, ep, review]);
  const movieSound = movieAudio ?? progress?.options.audio ?? null;
  const eff = movieSound ? effective(movieSound, draftSound) : { background: 1, music: null, loop: true };
  const mine = movieSound ? trimSound(movieSound, draftSound) : null;
  const soundDirty = () => !!movieSound && JSON.stringify(mine) !== JSON.stringify(trimSound(movieSound, savedSound.current));
  const at = cues ? cues.findIndex((c) => now >= c.start && now < c.end) : -1;
  const select = (i: number) => {
    if (!cues || i < 0 || i >= cues.length) return;
    setSel(i);
    seek(cues[i]!.start + 1);
  };
  // While the video plays, the selected line follows it (row, line panel, table scroll). Not while typing in a box,
  // so a line being edited never jumps away under the cursor.
  useEffect(() => {
    const typing = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement;
    if (playing && at >= 0 && !typing) setSel(at);
  }, [at, playing]);
  const nextFlag = (dir: 1 | -1) => {
    if (!cues) return;
    for (let k = 1; k <= cues.length; k++) {
      const i = (sel + dir * k + cues.length) % cues.length;
      if (filtering ? matches(i) : infos[i]) return select(i);
    }
    toast(`No ${jumpWord} lines in this part.`);
  };
  const latest = useRef({ select, seek });
  latest.current = { select, seek };
  const onSelect = useCallback((i: number) => latest.current.select(i), []);
  const onSeek = useCallback((ms: number) => latest.current.seek(ms), []);
  const rowsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = rowsRef.current;
    const row = box?.querySelector<HTMLElement>('tr.is-sel');
    if (!box || !row) return;
    const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const top = row.offsetTop - head;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
  }, [sel]);
  const q = find.trim().toLowerCase();
  const visible = useMemo(() => (cues ? cues.map((_, i) => i).filter((i) => matches(i) && (!q || cues[i]!.zh.toLowerCase().includes(q) || (kms[i] ?? '').toLowerCase().includes(q))) : []), [cues, kms, infos, show, reason, q]);
  const lines: CheckLine[] = useMemo(() => (cues ? cues.map((c, i) => ({ i, start: c.start, end: c.end, km: kms[i] ?? '', tone: infos[i] ? flagSeverity(infos[i]!) : null, voice: pickGender ? (genders[c.n] ?? 'auto') : null })) : []), [cues, kms, infos, genders, pickGender]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const speaking = useCallback((ms: number) => lineAtTime(linesRef.current, ms) >= 0, []);
  useCheckSoundPreview(vid, { bg: waves.bg ? api.checkAudioUrl(id, ep, 'bg') : null, zh: waves.zh ? api.checkAudioUrl(id, ep, 'zh') : null }, eff, muted, speaking, cues !== null && !!progress && review);
  const musicFile = eff.music && 'file' in eff.music ? eff.music.file : null;
  useEffect(() => {
    setTrackSec(0);
    if (!musicFile) return;
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => setTrackSec(a.duration);
    a.src = `/api/music/file?name=${encodeURIComponent(musicFile)}`;
    return () => void (a.onloadedmetadata = null);
  }, [musicFile]);
  const sound = useMemo<Sound>(() => ({
    separated, waves, muted, onMute,
    background: { level: eff.background, mine: mine?.backgroundVolume !== undefined },
    music: !eff.music ? { kind: 'none' }
      : 'auto' in eff.music ? { kind: 'auto', level: eff.music.volume, mine: !!mine?.music }
      : { kind: 'file', name: trackName(musicFile!), level: eff.music.volume, mine: !!mine?.music || mine?.loop === false, marks: loopMarks(trackSec, len / 1000, eff.loop) },
  }), [separated, waves, muted, onMute, eff.background, eff.music?.volume, musicFile, eff.loop, JSON.stringify(mine), trackSec, len]);
  const flaggedCount = infos.filter(Boolean).length;
  const redCount = infos.filter((f) => f && flagSeverity(f) === 'red').length;
  const changedCount = kms.filter((_, i) => changed(i)).length;
  const reasonCounts = useMemo(() => {
    const n = new Map<FlagReason, number>();
    for (const f of infos) if (f) n.set(f.reason, (n.get(f.reason) ?? 0) + 1);
    return [...n].sort(([a], [b]) => Number(RED_REASONS.has(b)) - Number(RED_REASONS.has(a)) || a.localeCompare(b));
  }, [infos]);

  const snapshot = () => setPast((p) => [...p.slice(-49), { kms, genders }]);
  const setText = (i: number, text: string) => {
    setKms((list) => {
      const next = list.slice();
      next[i] = text;
      prefs.setDraft(id, ep, next);
      return next;
    });
  };
  const onGender = (n: number, g: Gender) => {
    snapshot();
    setGenders(({ [n]: _, ...rest }) => (g === 'auto' ? rest : { ...rest, [n]: g }));
  };
  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return toast('Nothing to undo.');
    setPast(past.slice(0, -1));
    setKms(last.kms);
    setGenders(last.genders);
    prefs.setDraft(id, ep, last.kms);
  };

  const dirty = () => !!cues && (cues.some((c, i) => kms[i] !== c.km) || JSON.stringify(genders) !== savedGenders.current || soundDirty());
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });
  const [allowEmpty, setAllowEmpty] = useState(false);
  const save = async () => {
    if (soundDirty()) {
      const sent = draftSound;
      const r = await api.putPartSound(id, ep, mine);
      savedSound.current = r.part;
      setDraftSound((d) => (d === sent ? r.part : d));
    }
    await api.putSrt(id, ep, cues!.map((c, i) => ({ ...c, km: kms[i] ?? c.km })), pickGender ? genders : undefined, allowEmpty);
    savedGenders.current = JSON.stringify(genders);
    setCues(cues!.map((c, i) => ({ ...c, km: kms[i] ?? c.km })));
    prefs.clearDraft(id, ep);
  };
  const approve = useAction(async (all: boolean) => {
    await save();
    const r = await api.approve(id, all ? { all: true } : { ep });
    void refreshLibrary();
    navigate({ name: 'movie', id });
    return r.started ? 'Approved: making the voice now.' : 'Approved: added to the queue.';
  });
  const saveOnly = useAction(async () => {
    await save();
    return 'Saved. This part still waits for Approve.';
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !isTyping(e.target)) {
        e.preventDefault();
        return undo();
      }
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (e.shiftKey) nextFlag(dir);
        else {
          const k = visible.indexOf(sel);
          const next = k >= 0 ? visible[k + dir] : dir === 1 ? visible.find((i) => i > sel) : [...visible].reverse().find((i) => i < sel);
          if (next !== undefined) select(next);
        }
      } else if (e.key === '=' || e.key === '+') zoom(1 / 1.6);
      else if (e.key === '-') zoom(1.6);
      else if (e.key === '0') setView(fitView(len));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (loadError) return <>{back}<h1 data-heading tabIndex={-1}>Check translation · {partTitle}</h1><ErrorBox message={loadError} /></>;
  if (!cues || !progress || !part) return <>{back}<h1 data-heading tabIndex={-1}>Check translation · {partTitle}</h1><p class="muted" role="status">Loading…</p></>;
  if (!review) {
    return (
      <>
        {back}
        <h1 data-heading tabIndex={-1}>Check translation · {partTitle}</h1>
        <EmptyState
          text={part.status === 'done' ? 'This part is made. Fix its lines in the quick list, or open the part editor.' : 'This part is not waiting for a translation check.'}
          action={
            <div class="btn-row">
              {part.status === 'done' && <Button kind="primary" icon="film" href={`#movie/${id}/edit/${ep}`}>Open the part editor</Button>}
              {part.status === 'done' && <Button icon="list" href={`#movie/${id}/lines/${ep}`}>Fix lines</Button>}
              <Button icon="left" href={`#movie/${id}`}>Back to the movie</Button>
            </div>
          }
        />
      </>
    );
  }

  const cue = cues[sel]!;
  const info = infos[sel] ?? null;
  const shownLine = at >= 0 ? { ...cues[at]!, km: lang === 'km' ? kms[at] ?? '' : cues[at]!.zh } : null;
  const reviewCount = progress.episodes.filter((e) => e.status === 'review').length;
  const secs = Math.max(0.1, (cue.end - cue.start) / 1000);

  return (
    <div class="ce ck" ref={editor}>
      <header class="ce-top">
        {back}
        <h1 data-heading tabIndex={-1}>Check translation · {partTitle}</h1>
        <PartDots videoId={id} episodes={progress.episodes} />
        <div class="ce-top-actions">
          <Button kind="ghost" icon="undo" ariaLabel="Undo" title="Undo (⌘/Ctrl + Z)" disabled={!past.length} onClick={undo} />
          <Button icon="list" href={`#movie/${id}/lines/${ep}`} title="The same lines as one list">Quick list</Button>
          <Switch id="allow-empty" checked={allowEmpty} onChange={setAllowEmpty} label="Allow empty lines" />
          <Button icon="check" busy={saveOnly.busy} busyLabel="Saving…" onClick={() => void saveOnly.run()}>Save</Button>
          {reviewCount > 1 && (
            <Button icon="check" disabled={approve.busy} title="Saves this part, then approves every part of this movie that waits for a check, as it is on the server" onClick={() => void approve.run(true)}>{`Approve all parts (${reviewCount})`}</Button>
          )}
          <Button kind="primary" icon="play" busy={approve.busy} busyLabel="Approving…" onClick={() => void approve.run(false)}>Approve and make the voice</Button>
        </div>
      </header>
      <ErrorBox message={approve.error || saveOnly.error} />

      <div class="ce-main ck-main">
        <section class="ce-view ck-view" aria-label="Preview">
          <EditorPreview
            src={api.fileUrl(id, ep, 'part-source.mp4')}
            vid={vid}
            size={size}
            subs={progress.options.subtitles}
            line={shownLine}
            texts={[]}
            selectedText={null}
            onPickText={() => {}}
            onPlaceText={() => {}}
            marked={lang === 'km'}
          />
          <div class="ck-lang" role="group" aria-label="Line shown on the picture">
            <button type="button" aria-pressed={lang === 'km'} onClick={() => setLang('km')}>Khmer</button>
            <button type="button" aria-pressed={lang === 'zh'} onClick={() => setLang('zh')} lang="zh">中文</button>
          </div>
        </section>

        <aside class={`ce-side ck-side${tab === 'sound' ? ' is-sound' : ''}`} aria-label={tab === 'sound' ? 'Sound' : 'Lines'}>
          <div class="ck-tabs" role="tablist" aria-label="Panel">
            <button type="button" role="tab" id="ck-tab-lines" aria-selected={tab === 'lines'} onClick={() => setTab('lines')}>Lines{redCount > 0 && <span class="ck-tabn">{redCount}</span>}</button>
            <button type="button" role="tab" id="ck-tab-sound" aria-selected={tab === 'sound'} onClick={() => setTab('sound')}>Sound{mine && <span class="ck-tabn is-accent" title="Changed for this part">•</span>}</button>
          </div>
          {tab === 'sound' ? (
            <div class="ck-soundpane" role="tabpanel" aria-labelledby="ck-tab-sound">
              {!movieAudio ? (soundError ? <ErrorBox message={`This part's sound did not load: ${soundError}`} /> : <p class="muted" role="status">Loading…</p>) : <CheckSound
                movie={movieAudio}
                draft={draftSound}
                partTitle={partTitle}
                partSec={len / 1000}
                voiceOff={!!progress.options.voice.off}
                zhKept={!!waves.zh}
                hearZh={!muted.zh}
                trackSec={trackSec}
                onHearZh={(on) => setMuted((m) => ({ ...m, zh: !on }))}
                onChange={setDraftSound}
              />}
            </div>
          ) : <>
          <div class="ck-filters">
            <FilterChips
              label="Show lines"
              value={reason ? 'all' : show}
              onChange={(v) => {
                setShow(v);
                setReason('');
              }}
              options={[
                { value: 'all', label: 'All', count: cues.length },
                { value: 'red', label: 'Red', count: redCount, tone: redCount ? 'error' : undefined },
                { value: 'amber', label: 'To look at', count: flaggedCount - redCount, tone: flaggedCount - redCount ? 'warn' : undefined },
                { value: 'changed', label: 'Changed', count: changedCount },
              ]}
            />
            <select aria-label="Show one problem" value={reason} onChange={(e) => setReason(e.currentTarget.value as FlagReason | '')}>
              <option value="">Any problem</option>
              {reasonCounts.map(([r, n]) => <option key={r} value={r}>{`${r} (${n})`}</option>)}
            </select>
            <input type="search" class="ck-find" aria-label="Find in lines" placeholder="Find in Chinese or Khmer" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
          </div>
          <div class="ck-rows" ref={rowsRef}>
            {visible.length === 0 ? (
              <p class="muted">{filtering || q ? 'No line matches.' : 'This part has no lines.'}</p>
            ) : (
              <LineTable cues={cues} kms={kms} infos={infos} visible={visible} sel={sel} at={at} onSelect={onSelect} />
            )}
          </div>
          <CheckDetail
            key={sel}
            onPrev={sel > 0 ? () => select(sel - 1) : undefined}
            id={id}
            ep={ep}
            cue={cue}
            km={kms[sel] ?? ''}
            info={info}
            secs={secs}
            ctx={ctx}
            gender={pickGender ? genders[cue.n] ?? 'auto' : null}
            onBeforeEdit={snapshot}
            onText={(t) => setText(sel, t)}
            onGender={onGender}
            onGlossaryAdded={loadGlossary}
          />
          </>}
        </aside>
      </div>

      <div class="ce-tools" role="toolbar" aria-label="Playback and view">
        <Button icon={playing ? 'stop' : 'play'} ariaLabel={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" onClick={toggle} />
        <span class="ce-time num">{fmtMs(now)} / {fmtMs(len)}</span>
        <span class="ce-tools-gap" />
        <Button kind="ghost" icon="up" title={`Previous ${jumpWord} line (Shift + ↑)`} onClick={() => nextFlag(-1)}>{`Previous ${jumpWord}`}</Button>
        <Button kind="ghost" icon="down" title={`Next ${jumpWord} line (Shift + ↓)`} onClick={() => nextFlag(1)}>{`Next ${jumpWord}`}</Button>
        <span class="ce-tools-sep" aria-hidden="true" />
        <span class="muted ck-pinch">Pinch the trackpad to zoom</span>
        <Button kind="ghost" ariaLabel="Zoom out" title="Zoom out (−)" onClick={() => zoom(1.6)}>−</Button>
        <Button kind="ghost" title="Show the whole part (0)" onClick={() => setView(fitView(len))}>Fit</Button>
        <Button kind="ghost" ariaLabel="Zoom in" title="Zoom in (+)" onClick={() => zoom(1 / 1.6)}>+</Button>
      </div>

      <CheckTimeline view={clampView(view, len)} len={len} now={now} lines={lines} sel={sel} partName={partTitle} sound={sound} onView={setView} onSeek={onSeek} onSelect={onSelect} />
    </div>
  );
}

// The selected line: its Chinese, its Khmer, why it is flagged, and the same tools as a row of the quick list.
function CheckDetail({ id, ep, cue, km, info, secs, ctx, gender, onBeforeEdit, onText, onGender, onGlossaryAdded, onPrev }: {
  onPrev?: () => void;
  id: string;
  ep: string;
  cue: Cue;
  km: string;
  info: FlagInfo | null;
  secs: number;
  ctx: Parameters<typeof LineTools>[0]['ctx'];
  gender: Gender | null;
  onBeforeEdit: () => void;
  onText: (t: string) => void;
  onGender: (n: number, g: Gender) => void;
  onGlossaryAdded: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const zh = useRef<HTMLDivElement>(null);
  const edited = useRef(false);
  const t = info ? flagSeverity(info) : null;
  return (
    <div class="ck-detail">
      <div class="ck-detail-head">
        <span class="mono-label">Line {cue.n} · {fmtMs(cue.start)} → {fmtMs(cue.end)}</span>
        <span class="num muted">{secs.toFixed(1)} s</span>
      </div>
      <div class="linezh" lang="zh" ref={zh}>{cue.zh || '—'}</div>
      <textarea
        ref={ta}
        class="linekm"
        lang="km"
        rows={2}
        value={km}
        aria-label={`Line ${cue.n} in Khmer`}
        onFocus={() => (edited.current = false)}
        onInput={(e) => {
          if (!edited.current) onBeforeEdit();
          edited.current = true;
          onText(e.currentTarget.value);
        }}
      />
      <p class={`ck-flag${t ? ` is-${t}` : ' is-ok'}`} role="status">
        {info ? <><b>{info.reason}.</b> {info.detail}</> : 'No problem found in this line.'}
      </p>
      {t === 'red' && onPrev && <Button kind="ghost" icon="up" size="sm" onClick={onPrev}>Previous line</Button>}
      <LineTools compact id={id} ep={ep} cue={cue} km={km} info={info} ctx={ctx} ta={ta} zh={zh} onText={(text) => { onBeforeEdit(); onText(text); }} gender={gender} onGender={onGender} onGlossaryAdded={onGlossaryAdded} />
    </div>
  );
}

const LineTable = memo(function LineTable({ cues, kms, infos, visible, sel, at, onSelect }: {
  cues: Cue[];
  kms: string[];
  infos: (FlagInfo | null)[];
  visible: number[];
  sel: number;
  at: number;
  onSelect: (i: number) => void;
}) {
  return (
    <table>
      <thead><tr><th>#</th><th>Start</th><th>Chinese</th><th>Khmer</th></tr></thead>
      <tbody>
        {visible.map((i) => (
          <LineRowItem key={i} i={i} start={cues[i]!.start} zh={cues[i]!.zh} km={kms[i] ?? ''} info={infos[i] ?? null} selected={i === sel} now={i === at} onSelect={onSelect} />
        ))}
      </tbody>
    </table>
  );
});

const LineRowItem = memo(function LineRowItem({ i, start, zh, km, info, selected, now, onSelect }: {
  i: number;
  start: number;
  zh: string;
  km: string;
  info: FlagInfo | null;
  selected: boolean;
  now: boolean;
  onSelect: (i: number) => void;
}) {
  const t = info ? flagSeverity(info) : null;
  return (
    <tr class={`${selected ? 'is-sel' : ''}${now ? ' is-now' : ''}${t ? ` is-${t}` : ''}`} onClick={() => onSelect(i)}>
      <td class="num">{i + 1}</td>
      <td class="num muted">{clock(start / 1000)}</td>
      <td class="ck-zh" lang="zh" title={zh}>{zh}</td>
      <td class="ck-km" lang="km"><span class="ck-clamp">{t && <span class={`ck-dot is-${t}`} title={info!.reason} />}{km || <i class="muted">empty</i>}</span></td>
    </tr>
  );
});
