import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Cue, Cut, EditMusic, PartEditData, Progress, Speed, TextOverlay } from '../../api/types.js';
import {
  afterEdits, change, clampView, deletePiece, deleteSide, editPoints, editsOf, fitView, fmtMs, followView, lengthAfter, lineAt, moveLine, moveText, newText, nextPoint, pieces as piecesOf, prevPoint, redo,
  MAX_SPEED, MIN_SPEED, restorePiece, sameLook, setSpeed, trimPiece, snapTo, speedAt, lengthAfterEdits, splitAt, startHistory, textChanged, textCues, textsAt, undo, withEdits, zoomView, skipCut, type EditLine, type Grip, type History, type Piece, type View,
} from '../../logic/partEdit.js';
import { useMovieProgress } from '../../state/movie.js';
import { prefs } from '../../state/prefs.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Callout } from '../../ui/Callout.js';
import { EmptyState } from '../../ui/EmptyState.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { EditorInspector, type InspectorActions } from './EditorInspector.js';
import { DownloadDialog } from './DownloadDialog.js';
import { EditorKeys } from './EditorKeys.js';
import { EditorMusic, musicLabel } from './EditorMusic.js';
import { EditorPreview } from './EditorPreview.js';
import { EditorTimeline, type Selection } from './EditorTimeline.js';
import { useSoundPreview } from './useSoundPreview.js';

export function PartEditView({ id, ep }: { id: string; ep: string }) {
  const { progress } = useMovieProgress(id);
  const [data, setData] = useState<PartEditData | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getPartEdit(id, ep).then(setData, (e: Error) => {
      setData(null);
      setError(e.message);
    });
  }, [id, ep]);
  const part = progress?.episodes.find((e) => e.id === ep)?.title ?? ep;
  const back = (
    <a class="crumb" href={`#movie/${id}`}>
      <Icon name="left" /> {progress?.title ?? 'Movie'}
    </a>
  );
  if (data === undefined) return <>{back}<h1 data-heading tabIndex={-1}>Edit {part}</h1><p class="muted" role="status">Loading…</p></>;
  if (data === null) {
    return <>{back}<h1 data-heading tabIndex={-1}>Edit {part}</h1><EmptyState text={error || 'This part cannot be edited.'} action={<Button kind="primary" icon="left" href={`#movie/${id}`}>Back to the movie</Button>} /></>;
  }
  return <Editor id={id} ep={ep} part={part} data={data} progress={progress} />;
}

interface Doc {
  lines: EditLine[];
  splits: number[];
  cuts: Cut[];
  texts: TextOverlay[];
  speeds: Speed[];
  captions: boolean;
  music: EditMusic | null;
  partSpeed: number;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
const FRAME_MS = 40;
// A piece's speed times the part's must stay 0.5 to 4; was 2), as the server checks.
const outOfRange = (speeds: Speed[], part: number) => speeds.some((x) => x.speed * part < MIN_SPEED || x.speed * part > MAX_SPEED);
const fits = (d: unknown, lines: number): d is Doc => {
  const o = d as Partial<Doc>;
  return !!o && Array.isArray(o.lines) && o.lines.length === lines && Array.isArray(o.splits) && Array.isArray(o.cuts) && Array.isArray(o.texts) && (o.speeds === undefined || Array.isArray(o.speeds));
};
const withSpeeds = (d: Doc): Doc => ({ ...d, speeds: d.speeds ?? [], captions: d.captions ?? true, music: d.music ?? null, partSpeed: d.partSpeed ?? 1 });

function Editor({ id, ep, part, data, progress }: { id: string; ep: string; part: string; data: PartEditData; progress: Progress | null }) {
  const len = Math.round(data.durationSec * 1000);
  const [orig, setOrig] = useState<Cue[]>(data.lines);
  const first = (): Doc => ({ lines: withEdits(data.lines, data.edit?.lines ?? null), splits: data.edit?.splits ?? [], cuts: data.edit?.cuts ?? [], texts: data.edit?.texts ?? [], speeds: data.edit?.speeds ?? [], captions: data.edit?.captions ?? true, music: data.edit?.music ?? null, partSpeed: data.edit?.partSpeed ?? 1 });
  const [base, setBase] = useState<Doc>(first);
  const [hist, setHist] = useState<History<Doc>>(() => startHistory(base));
  const doc = hist.now;
  const docRef = useRef(doc);
  docRef.current = doc;
  const [sel, setSel] = useState<Selection>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<View>(() => clampView({ from: 0, to: 30_000 }, len));
  const [snap, setSnap] = useState(prefs.snap);
  const [keysOpen, setKeysOpen] = useState(false);
  const [dlOpen, setDlOpen] = useState(false);
  const [size, setSize] = useState({ w: 9, h: 16 });
  const [stamp, setStamp] = useState(String(Date.now()));
  const [kept, setKept] = useState(() => {
    const d = prefs.editorDraft(id, ep);
    return d && fits(d.doc, data.lines.length) && JSON.stringify(withSpeeds(d.doc)) !== JSON.stringify(base) ? { at: d.at, doc: withSpeeds(d.doc) } : null;
  });
  const vid = useRef<HTMLVideoElement>(null);
  const sound = useSoundPreview(
    vid,
    api.fileUrl(id, ep, 'voice-only.m4a'),
    doc.music,
    (t) => afterEdits(t, doc.cuts, doc.speeds) / doc.partSpeed,
    (t) => doc.lines.some((l) => l.km.trim() !== '' && l.start <= t && t < l.end),
  );
  const stopAt = useRef<number | null>(null);

  const edit = (fn: (d: Doc) => Doc, record = true) => setHist((h) => change(h, fn(h.now), record));
  const dirty = useMemo(() => JSON.stringify(doc) !== JSON.stringify(base), [doc, base]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    if (kept) return;
    const t = setTimeout(() => prefs.setEditorDraft(id, ep, dirty ? doc : null), 500);
    return () => clearTimeout(t);
  }, [doc, dirty, kept]);

  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      let t = Math.round(v.currentTime * 1000);
      const jump = skipCut(t, docRef.current.cuts);
      if (jump !== null && !v.paused) {
        if (jump >= len) v.pause();
        else v.currentTime = jump / 1000;
        t = jump;
      }
      const rate = Math.round(speedAt(t, docRef.current.speeds) * docRef.current.partSpeed * 100) / 100;
      if (v.playbackRate !== rate) v.playbackRate = rate;
      if (stopAt.current !== null && t >= stopAt.current) {
        v.pause();
        stopAt.current = null;
      }
      setNow(t);
      if (!v.paused) {
        setView((w) => followView(w, t, len));
        raf = requestAnimationFrame(tick);
      }
    };
    const onPlay = () => {
      setPlaying(true);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(raf);
      tick();
    };
    const meta = () => v.videoWidth && setSize({ w: v.videoWidth, h: v.videoHeight });
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', tick);
    v.addEventListener('loadedmetadata', meta);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', tick);
      v.removeEventListener('loadedmetadata', meta);
    };
  }, [len]);

  // Seeking from the keys or the inspector brings the playhead into view; scrubbing on the timeline is already in it.
  const seek = (ms: number, reveal = true) => {
    const t = Math.min(Math.max(0, Math.round(ms)), len);
    if (vid.current) vid.current.currentTime = t / 1000;
    setNow(t);
    if (reveal) setView((w) => (t < w.from || t > w.to ? clampView({ from: t - (w.to - w.from) / 4, to: t + ((w.to - w.from) * 3) / 4 }, len) : w));
  };
  const toggle = () => {
    const v = vid.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };
  const play = (from: number, to: number) => {
    seek(from);
    stopAt.current = to;
    void vid.current?.play();
  };

  const pieces = useMemo(() => piecesOf(doc.splits, doc.cuts, len, doc.speeds), [doc.splits, doc.cuts, len, doc.speeds]);
  const piece = sel?.kind === 'piece' ? pieces.find((p) => p.start === sel.start) ?? null : null;
  const points = (skip: Selection) => [
    now,
    ...pieces.flatMap((p) => [p.start, p.end]),
    ...doc.lines.flatMap((l, j) => (skip?.kind === 'line' && skip.i === j ? [] : [l.start, l.end])),
    ...doc.texts.flatMap((x) => (skip?.kind === 'text' && skip.id === x.id ? [] : [x.start, x.end])),
  ];
  const snapped = (grip: Grip, to: number, dur: number, tol: number, skip: Selection) => {
    if (!snap || tol <= 0) return to;
    const pts = points(skip);
    if (grip !== 'both') return snapTo(to, pts, tol);
    const s = snapTo(to, pts, tol);
    const e = snapTo(to + dur, pts, tol) - dur;
    return Math.abs(s - to) <= Math.abs(e - to) && s !== to ? s : e !== to ? e : s;
  };
  const moveL = (i: number, grip: Grip, to: number, record = true, tol = 0) => {
    const l = doc.lines[i]!;
    const t = snapped(grip, to, l.end - l.start, tol, { kind: 'line', i });
    edit((d) => ({ ...d, lines: d.lines.map((x, j) => (j === i ? { ...x, ...moveLine(d.lines, orig, i, grip, t, len) } : x)) }), record);
  };
  const moveT = (tid: number, grip: Grip, to: number, record = true, tol = 0) => {
    const x = doc.texts.find((y) => y.id === tid);
    if (!x) return;
    const t = snapped(grip, to, x.end - x.start, tol, { kind: 'text', id: tid });
    edit((d) => ({ ...d, texts: d.texts.map((y) => (y.id === tid ? { ...y, ...moveText(y, grip, t, len) } : y)) }), record);
  };

  // A clip's edge dragged. Every move starts again from the cuts as the drag began, so the piece never trims against
  // its own moving edge; snapping uses the edges as they were then.
  const trimFrom = useRef<{ cuts: Cut[]; all: Piece[]; p: Piece; recorded: boolean } | null>(null);
  const trim = (p: Piece, edge: 'start' | 'end', to: number, first: boolean, tol: number) => {
    if (first || !trimFrom.current) trimFrom.current = { cuts: doc.cuts, all: pieces, p, recorded: false };
    const from = trimFrom.current;
    const at = edge === 'end' ? from.p.end : from.p.start;
    const pts = [now, ...from.all.flatMap((x) => [x.start, x.end]), ...doc.lines.flatMap((l) => [l.start, l.end]), ...doc.texts.flatMap((x) => [x.start, x.end])].filter((x) => x !== at);
    const r = trimPiece(from.cuts, from.all, from.p, edge, snap && tol > 0 ? snapTo(to, pts, tol) : to, len);
    if (!r) return;
    edit((d) => ({ ...d, cuts: r.cuts }), !from.recorded);
    from.recorded = true;
    setSel({ kind: 'piece', start: r.start });
  };
  const split = () => {
    const next = splitAt(doc.splits, doc.cuts, now, len, doc.speeds);
    if (!next) return toast('Too close to a cut that is already there: move the playhead a little.');
    edit((d) => ({ ...d, splits: next }));
    const p = piecesOf(next, doc.cuts, len, doc.speeds).find((x) => x.start <= now && now < x.end);
    if (p) setSel({ kind: 'piece', start: p.start });
  };
  // A caption line is hidden (or shown again), never removed: its text stays in the subtitle file.
  const hideLine = (i: number) => edit((d) => ({ ...d, lines: d.lines.map((l, j) => (j !== i ? l : l.hidden ? { ...l, hidden: undefined } : { ...l, hidden: true as const })) }));
  const setCaptions = (on: boolean) => edit((d) => ({ ...d, captions: on }));
  const madeMusic = data?.madeMusic !== undefined ? data.madeMusic ?? undefined : progress?.options.audio.music;
  const setMusic = (m: EditMusic | null) => edit((d) => ({ ...d, music: m }));
  const deleteSelected = () => {
    if (sel?.kind === 'music') setMusic({ file: null, volume: doc.music?.volume ?? madeMusic?.volume ?? 0.15 });
    else if (sel?.kind === 'line') hideLine(sel.i);
    else if (sel?.kind === 'text') {
      edit((d) => ({ ...d, texts: d.texts.filter((x) => x.id !== sel.id) }));
      setSel(null);
    } else if (piece && !piece.deleted) {
      const cuts = deletePiece(doc.cuts, piece, len);
      if (!cuts) return toast('At least one second of the part must stay.');
      edit((d) => ({ ...d, cuts }));
    }
  };
  const side = (which: 'left' | 'right') => {
    const r = deleteSide(doc.splits, doc.cuts, now, len, which);
    if (!r) return toast(which === 'left' ? 'Nothing to delete before the playhead in this piece.' : 'Nothing to delete after the playhead in this piece.');
    edit((d) => ({ ...d, ...r }));
    setSel(null);
  };
  const restore = () => piece?.deleted && edit((d) => ({ ...d, cuts: restorePiece(d.cuts, piece) }));
  const pieceSpeed = (speed: number) => {
    if (!piece || piece.deleted) return;
    const speeds = setSpeed(doc.speeds, piece, speed);
    if (!speeds) return toast(`Pick a speed from ${MIN_SPEED.toFixed(2)} to ${MAX_SPEED.toFixed(2)}.`);
    if (outOfRange(speeds, doc.partSpeed)) return toast(`With the part at ${doc.partSpeed}×, this piece would play outside ${MIN_SPEED}× to ${MAX_SPEED}×.`);
    if (lengthAfterEdits(len, doc.cuts, speeds) / doc.partSpeed < 1000) return toast('At least one second of the part must stay.');
    edit((d) => ({ ...d, speeds }));
  };
  const partSpeed = (p: number) => {
    if (outOfRange(doc.speeds, p)) return toast(`A piece is already sped up or slowed down: at ${p}× it would play outside ${MIN_SPEED}× to ${MAX_SPEED}×.`);
    if (lengthAfterEdits(len, doc.cuts, doc.speeds) / p < 1000) return toast('At least one second of the part must stay.');
    edit((d) => ({ ...d, partSpeed: p }));
  };
  const focusText = (s: Selection) => {
    setSel(s);
    setTimeout(() => {
      const box = document.getElementById(s?.kind === 'text' ? 'ce-text' : 'pe-text') as HTMLTextAreaElement | null;
      box?.focus();
      box?.select();
    }, 0);
  };
  const addText = () => {
    const x = newText(doc.texts, now, len);
    if (!x) return toast('50 texts is the most a part can have.');
    edit((d) => ({ ...d, texts: [...d.texts, x] }));
    focusText({ kind: 'text', id: x.id });
  };
  const zoom = (factor: number) => setView((w) => zoomView(w, factor, Math.min(Math.max(now, w.from), w.to), len));
  const setSnapOn = (on: boolean) => {
    setSnap(on);
    prefs.setSnap(on);
  };

  // CapCut desktop's keys. A block with focus handles its own ← → (it marks the event), so they are not doubled here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || e.defaultPrevented || keysOpen || dlOpen) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') setHist((h) => (e.shiftKey ? redo(h) : undo(h)));
      else if (mod && k === 'y') setHist(redo);
      else if (mod && k === 'b') split();
      else if (mod || e.altKey) return;
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) toggle();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') seek(now + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1000 : FRAME_MS));
      else if (e.key === 'ArrowUp') seek(prevPoint(now, editPoints(pieces, doc.lines, doc.texts)));
      else if (e.key === 'ArrowDown') seek(nextPoint(now, editPoints(pieces, doc.lines, doc.texts), len));
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(len);
      else if (k === 'q') side('left');
      else if (k === 'w') side('right');
      else if (e.key === '?') setKeysOpen(true);
      else if (e.key === 'Escape') setSel(null);
      else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
      else if ((e.key === '[' || e.key === ']') && sel?.kind === 'line') moveL(sel.i, e.key === '[' ? 'start' : 'end', now);
      else if ((e.key === '[' || e.key === ']') && sel?.kind === 'text') moveT(sel.id, e.key === '[' ? 'start' : 'end', now);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const doExport = async () => {
    if (textChanged(doc.lines, base.lines)) await api.putSrt(id, ep, textCues(doc.lines, orig));
    const r = await api.putPartEdit(id, ep, { lines: editsOf(doc.lines, orig), splits: doc.splits, cuts: doc.cuts, texts: doc.texts, speeds: doc.speeds, captions: doc.captions, music: doc.music, partSpeed: doc.partSpeed });
    const done = r.burn ? await api.reburn(id, ep) : null;
    setOrig(textCues(doc.lines, orig));
    setBase(doc);
    prefs.setEditorDraft(id, ep, null);
    setStamp(String(Date.now()));
    if (done?.soundOnly) return `${part} exported: only the sound was made again (the picture had not changed).`;
    return r.burn ? `${part} exported: the finished part has your changes.` : `${part} saved. This movie does not burn subtitles, so nothing was burned.`;
  };
  const exportPart = useAction(doExport);

  const act: InspectorActions = {
    select: (s) => {
      setSel(s);
      if (s?.kind === 'line') seek(doc.lines[s.i]!.start);
    },
    play,
    line: (i, patch) => edit((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })),
    moveLine: (i, g, t) => moveL(i, g, t),
    sameLook: (a, b) => sel?.kind === 'line' && edit((d) => ({ ...d, lines: sameLook(d.lines, d.lines[sel.i]!, a, b) })),
    text: (tid, patch, record) => edit((d) => ({ ...d, texts: d.texts.map((x) => (x.id === tid ? { ...x, ...patch } : x)) }), record),
    moveText: (tid, g, t) => moveT(tid, g, t),
    deleteSelected,
    restorePiece: restore,
    speed: pieceSpeed,
    partSpeed,
    hideLine,
    captions: setCaptions,
  };

  const on = lineAt(doc.lines, now);
  const cutLen = lengthAfter(len, doc.cuts);
  const editLen = Math.round(lengthAfterEdits(len, doc.cuts, doc.speeds) / doc.partSpeed);
  const leave = (e: MouseEvent) => {
    if (dirty && !confirm('This part has changes you have not exported. They stay in this browser, so you can come back to them. Leave?')) e.preventDefault();
  };
  const canDelete = sel?.kind === 'text' || sel?.kind === 'line' || sel?.kind === 'music' || (piece !== null && !piece.deleted);

  return (
    <div class="ce">
      <header class="ce-top">
        <a class="crumb" href={`#movie/${id}`} onClick={leave}>
          <Icon name="left" /> {progress?.title ?? 'Movie'}
        </a>
        <h1 data-heading tabIndex={-1}>Edit {part}</h1>
        <div class="ce-top-actions">
          <a class="btn ghost" href={api.fileUrl(id, ep, `${ep}.mp4`) + `?v=${encodeURIComponent(stamp)}`} target="_blank" rel="noopener" title="The part as last exported, in a new tab">
            <Icon name="film" /> Finished part
          </a>
          <Button kind="ghost" icon="undo" ariaLabel="Undo" title="Undo (⌘/Ctrl + Z)" disabled={!hist.past.length} onClick={() => setHist(undo)} />
          <Button kind="ghost" icon="redo" ariaLabel="Redo" title="Redo (⇧ ⌘/Ctrl + Z)" disabled={!hist.future.length} onClick={() => setHist(redo)} />
          <Button kind="ghost" ariaLabel="Keyboard keys" title="Keyboard keys (?)" onClick={() => setKeysOpen(true)}>?</Button>
          <Button icon="download" title="Choose the file, speed and sound, then download" onClick={() => setDlOpen(true)}>Download…</Button>
          <Button kind="primary" icon="upload" busy={exportPart.busy} busyLabel="Exporting…" disabled={!dirty} title="Burn the part again with your changes" onClick={() => void exportPart.run()}>{data.burn ? 'Export' : 'Save'}</Button>
        </div>
      </header>
      {kept && (
        <Callout
          tone="warn"
          title="You have changes that were not exported"
          actions={
            <>
              <Button kind="primary" onClick={() => { setHist((h) => change(h, withSpeeds(kept.doc as Doc), true)); setKept(null); }}>Restore</Button>
              <Button onClick={() => { prefs.setEditorDraft(id, ep, null); setKept(null); }}>Discard</Button>
            </>
          }
        >
          Kept in this browser on {new Date(kept.at).toLocaleString()}.
        </Callout>
      )}
      {data.stale && <Callout tone="warn" title="Earlier edits are not used">This part was made again after they were saved, so its lines are numbered differently. Start again from the new lines.</Callout>}
      {!data.burn && <Callout tone="info">This movie does not burn subtitles into the video. Save keeps your changes for a later render with burned subtitles.</Callout>}
      <ErrorBox message={exportPart.error} />

      <div class="ce-main">
        <section class="ce-view" aria-label="Preview">
          <EditorPreview
            src={api.fileUrl(id, ep, data.preview)}
            vid={vid}
            size={size}
            subs={progress?.options.subtitles}
            line={on >= 0 && doc.captions ? doc.lines[on]! : null}
            texts={textsAt(doc.texts, now)}
            selectedText={sel?.kind === 'text' ? sel.id : null}
            onPickText={(tid) => setSel({ kind: 'text', id: tid })}
            onPlaceText={(tid, x, y, firstMove) => act.text(tid, { x, y }, firstMove)}
          />
        </section>
        <aside class="ce-side" aria-label="Settings">
          {sel?.kind === 'music' ? <EditorMusic music={doc.music} made={madeMusic} noVoice={sound.failed} onChange={setMusic} /> : <EditorInspector sel={sel} captions={doc.captions} partSpeed={doc.partSpeed} lines={doc.lines} orig={orig} texts={doc.texts} piece={piece} len={len} cutLen={cutLen} editLen={editLen} now={now} act={act} />}
        </aside>
      </div>

      <div class="ce-tools" role="toolbar" aria-label="Editing tools">
        <Button icon={playing ? 'stop' : 'play'} ariaLabel={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" onClick={toggle} />
        <span class="ce-time num">
          {fmtMs(now)} / {fmtMs(len)}
          {editLen !== len && <span class="muted"> → {fmtMs(editLen)} after edits</span>}
        </span>
        <span class="ce-tools-gap" />
        <Button icon="scissors" title="Split the video at the playhead (⌘/Ctrl + B)" onClick={split}>Split</Button>
        <Button title="Delete from the start of this piece to the playhead (Q)" onClick={() => side('left')}>Delete left</Button>
        <Button title="Delete from the playhead to the end of this piece (W)" onClick={() => side('right')}>Delete right</Button>
        {piece?.deleted ? (
          <Button icon="undo" title="Keep this piece again" onClick={restore}>Restore</Button>
        ) : (
          <Button icon="trash" title="Delete the selected piece, text or music, or hide the selected caption (Delete)" disabled={!canDelete} onClick={deleteSelected}>Delete</Button>
        )}
        <Button icon="plus" title="Add a text at the playhead" onClick={addText}>Add text</Button>
        <span class="ce-tools-sep" aria-hidden="true" />
        <Button kind="ghost" ariaLabel="Zoom out" title="Zoom out (⌘/Ctrl + wheel)" onClick={() => zoom(1.6)}>−</Button>
        <Button kind="ghost" title="Show the whole part" onClick={() => setView(fitView(len))}>Fit</Button>
        <Button kind="ghost" ariaLabel="Zoom in" title="Zoom in (⌘/Ctrl + wheel)" onClick={() => zoom(1 / 1.6)}>+</Button>
        <button type="button" class={`btn ${snap ? 'secondary is-on' : 'ghost'}`} aria-pressed={snap} title="Snap blocks to the playhead and to edges (hold Alt while dragging to skip once)" onClick={() => setSnapOn(!snap)}>
          Snap {snap ? 'on' : 'off'}
        </button>
      </div>

      <EditorTimeline
        view={view}
        len={len}
        now={now}
        pieces={pieces}
        clipName={progress?.title ? `${progress.title} — ${part}` : part}
        lines={doc.lines}
        orig={orig}
        texts={doc.texts}
        sel={sel}
        captions={doc.captions}
        onCaptions={setCaptions}
        music={{ label: musicLabel(doc.music, madeMusic), off: doc.music ? !doc.music.file : !madeMusic }}
        frames={{ url: api.partStripUrl(id, ep, 'frames'), count: data.strip.count, stepMs: data.strip.step * 1000 }}
        wave={api.partStripUrl(id, ep, 'wave')}
        onView={setView}
        onSeek={(t) => {
          seek(t, false);
          setSel(null);
        }}
        onSelect={(s) => setSel(s)}
        onOpen={focusText}
        onMoveLine={(i, g, t, firstMove, tol) => moveL(i, g, t, firstMove, tol)}
        onMoveText={(tid, g, t, firstMove, tol) => moveT(tid, g, t, firstMove, tol)}
        onTrim={trim}
      />

      {keysOpen && <EditorKeys onClose={() => setKeysOpen(false)} />}
      {dlOpen && <DownloadDialog id={id} ep={ep} part={part} progress={progress} dirty={dirty && data.burn} exportFirst={doExport} onClose={() => setDlOpen(false)} />}
      {exportPart.busy && (
        <div class="busy-screen" role="alertdialog" aria-modal="true" aria-live="polite" aria-label="Exporting the part">
          <div class="busy-card">
            <span class="spin" aria-hidden="true" />
            <strong>Exporting {part}…</strong>
            <p>The part is burned again with your cuts, captions and texts. Keep this page open.</p>
          </div>
        </div>
      )}
    </div>
  );
}
