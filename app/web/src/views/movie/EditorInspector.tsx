import { useState } from 'preact/hooks';
import type { Cue, LineStyle, TextOverlay } from '../../api/types.js';
import { fmtMs, isEdited, MAX_SPEED, pieceLength, type EditLine, type Grip, type Piece } from '../../logic/partEdit.js';
import { SPEEDS } from '../../state/prefs.js';
import { Select } from '../../ui/Select.js';
import { normalSpeed } from './SpeedPicker.js';
import { Button } from '../../ui/Button.js';
import { Field } from '../../ui/Field.js';
import { Pill } from '../../ui/Pill.js';
import { Segmented } from '../../ui/Segmented.js';
import { Switch } from '../../ui/Switch.js';
import type { Selection } from './EditorTimeline.js';

const POSITIONS = [{ value: 'movie', label: 'Movie default' }, { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }];
const LINE_SIZES = [{ value: 'movie', label: 'Movie default' }, { value: 'small', label: 'Small' }, { value: 'big', label: 'Big' }, { value: 'huge', label: 'Huge' }];
const LINE_COLOURS = [{ value: 'movie', label: 'Default' }, { value: 'yellow', label: 'Yellow' }, { value: 'red', label: 'Red' }, { value: 'cyan', label: 'Cyan' }, { value: 'green', label: 'Green' }];
const TEXT_SIZES = [{ value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'big', label: 'Big' }, { value: 'huge', label: 'Huge' }];
const TEXT_COLOURS = [{ value: 'white', label: 'White' }, { value: 'yellow', label: 'Yellow' }, { value: 'red', label: 'Red' }, { value: 'cyan', label: 'Cyan' }, { value: 'green', label: 'Green' }];

export interface InspectorActions {
  select: (s: Selection) => void;
  play: (from: number, to: number) => void;
  line: (i: number, patch: Partial<EditLine>) => void;
  moveLine: (i: number, grip: Grip, to: number) => void;
  sameLook: (a: number, b: number) => void;
  text: (id: number, patch: Partial<TextOverlay>, record: boolean) => void;
  moveText: (id: number, grip: Grip, to: number) => void;
  deleteSelected: () => void;
  restorePiece: () => void;
  speed: (speed: number) => void;
  partSpeed: (speed: number) => void;
  hideLine: (i: number) => void;
  captions: (on: boolean) => void;
}

function PieceSpeed({ speed, onSpeed, id = 'ce-speed', label = 'Speed', hint = 'Picture, voice and subtitles together; the voice keeps its pitch.' }: { speed: number; onSpeed: (speed: number) => void; id?: string; label?: string; hint?: string }) {
  const value = speed === 1 ? '1' : speed.toFixed(2);
  const listed = (SPEEDS as readonly string[]).includes(value);
  const [custom, setCustom] = useState(!listed);
  const [text, setText] = useState(listed ? '' : String(speed));
  const [error, setError] = useState('');
  return (
    <>
      <Field id={id} label={label} hint={hint}>
        <Select
          id={id}
          value={custom ? 'custom' : value}
          options={[...SPEEDS.map((x) => ({ value: x, label: `${Number(x)}×` })), { value: 'custom', label: 'Custom…' }]}
          onChange={(v) => {
            setError('');
            if (v === 'custom') {
              setText(String(speed));
              return setCustom(true);
            }
            setCustom(false);
            onSpeed(Number(v));
          }}
        />
      </Field>
      {custom && (
        <Field id={`${id}-custom`} label={`Custom ${label.toLowerCase()}`} error={error}>
          <input
            id={`${id}-custom`}
            type="number"
            min={0.5}
            max={MAX_SPEED}
            step={0.05}
            inputMode="decimal"
            value={text}
            aria-invalid={error ? 'true' : undefined}
            onInput={(e) => setText(e.currentTarget.value)}
            onChange={(e) => {
              const n = normalSpeed(e.currentTarget.value, MAX_SPEED);
              if (!n) return setError(`Pick a speed from 0.50 to ${MAX_SPEED.toFixed(2)}`);
              setError('');
              onSpeed(Number(n));
            }}
          />
        </Field>
      )}
    </>
  );
}

export function EditorInspector({ sel, captions, partSpeed, lines, orig, texts, piece, len, cutLen, editLen, now, act }: {
  sel: Selection;
  partSpeed: number;
  captions: boolean;
  lines: EditLine[];
  orig: Cue[];
  texts: TextOverlay[];
  piece: Piece | null;
  len: number;
  cutLen: number;
  editLen: number;
  now: number;
  act: InspectorActions;
}) {
  const [range, setRange] = useState({ a: '', b: '' });
  const times = (start: number, end: number, move: (grip: Grip, to: number) => void) => (
    <div class="pe-times">
      {(['start', 'end'] as const).map((k) => {
        const v = k === 'start' ? start : end;
        return (
          <div key={k} class="pe-time">
            <small>{k === 'start' ? 'Start' : 'End'}</small>
            <b class="num">{fmtMs(v)}</b>
            <Button kind="ghost" ariaLabel={`${k === 'start' ? 'Start' : 'End'} 0.1 s earlier`} onClick={() => move(k, v - 100)}>−0.1</Button>
            <Button kind="ghost" ariaLabel={`${k === 'start' ? 'Start' : 'End'} 0.1 s later`} onClick={() => move(k, v + 100)}>+0.1</Button>
            <Button onClick={() => move(k, now)}>At playhead</Button>
          </div>
        );
      })}
    </div>
  );

  if (sel?.kind === 'piece' && piece) {
    return (
      <div class="ce-inspector">
        <h2>{piece.deleted ? 'Deleted piece' : 'Video piece'}</h2>
        <dl class="ce-facts">
          <div><dt>Start</dt><dd class="num">{fmtMs(piece.start)}</dd></div>
          <div><dt>End</dt><dd class="num">{fmtMs(piece.end)}</dd></div>
          <div><dt>Length</dt><dd class="num">{fmtMs(piece.end - piece.start)}</dd></div>
          {piece.speed !== 1 && !piece.deleted && <div><dt>Plays for</dt><dd class="num">{fmtMs(pieceLength(piece))}</dd></div>}
        </dl>
        {!piece.deleted && <PieceSpeed key={piece.start} speed={piece.speed} onSpeed={act.speed} />}
        <p class="hint">{piece.deleted ? 'This piece is cut out: its picture, voice and subtitles are left out of the part. Restore it to keep it.' : 'Drag its yellow edges on the timeline to trim it, or Delete to cut it out with its voice and subtitles. Split (⌘/Ctrl + B) first to choose where a piece starts and ends.'}</p>
        <div class="card-actions">
          <Button icon="play" onClick={() => act.play(piece.start, piece.end)}>Play this piece</Button>
          {piece.deleted ? <Button kind="primary" icon="undo" onClick={act.restorePiece}>Restore</Button> : <Button kind="danger" icon="trash" onClick={act.deleteSelected}>Delete</Button>}
        </div>
      </div>
    );
  }

  const text = sel?.kind === 'text' ? texts.find((x) => x.id === sel.id) : undefined;
  if (text) {
    const set = (patch: Partial<TextOverlay>, record = true) => act.text(text.id, patch, record);
    return (
      <div class="ce-inspector">
        <h2>Text</h2>
        <Field id="ce-text" label="Text" hint="Press Enter for a new line (4 at most). Drag the text on the picture to move it.">
          <textarea id="ce-text" class="km" rows={3} maxLength={200} value={text.text} onInput={(e) => set({ text: e.currentTarget.value }, false)} onFocus={() => set({}, true)} />
        </Field>
        <Field id="ce-tsize" label="Size" group>
          <Segmented name="ce-tsize" label="Size" value={text.size} options={TEXT_SIZES as { value: TextOverlay['size']; label: string }[]} onChange={(v) => set({ size: v })} />
        </Field>
        <Field id="ce-tcolour" label="Colour" group>
          <Segmented name="ce-tcolour" label="Colour" value={text.colour} options={TEXT_COLOURS as { value: TextOverlay['colour']; label: string }[]} onChange={(v) => set({ colour: v })} />
        </Field>
        <Switch id="ce-tbox" label="Dark box behind the text" checked={text.box} onChange={(v) => set({ box: v })} />
        {times(text.start, text.end, (g, t) => act.moveText(text.id, g, t))}
        <div class="card-actions">
          <Button onClick={() => set({ x: 0.5 })}>Centre across</Button>
          <Button onClick={() => set({ y: 0.5 })}>Centre up and down</Button>
          <Button icon="play" onClick={() => act.play(text.start, text.end)}>Play</Button>
          <Button kind="danger" icon="trash" onClick={act.deleteSelected}>Delete text</Button>
        </div>
      </div>
    );
  }

  if (sel?.kind === 'line' && lines[sel.i]) {
    const i = sel.i;
    const l = lines[i]!;
    const o = orig[i]!;
    const lineNo = (v: string) => (/^\d+$/.test(v) ? Number(v) : NaN);
    const setLook = (k: keyof LineStyle, v: string) => act.line(i, { [k]: v === 'movie' ? undefined : v } as Partial<EditLine>);
    return (
      <div class="ce-inspector">
        <h2>Caption line {l.n}{l.hidden && <> <Pill>hidden</Pill></>}</h2>
        {o.zh && <p class="muted">{o.zh}</p>}
        {!captions && <p class="hint">Captions are off for this part: no line is burned.</p>}
        <Field id="pe-text" label="Text">
          <textarea id="pe-text" class="km" rows={2} value={l.km} onInput={(e) => act.line(i, { km: e.currentTarget.value })} />
        </Field>
        {times(l.start, l.end, (g, t) => act.moveLine(i, g, t))}
        <Field id="pe-pos" label="Place" group>
          <Segmented name="pe-pos" label="Place" value={l.position ?? 'movie'} options={POSITIONS} onChange={(v) => setLook('position', v)} />
        </Field>
        <Field id="pe-size" label="Size" group>
          <Segmented name="pe-size" label="Size" value={l.size ?? 'movie'} options={LINE_SIZES} onChange={(v) => setLook('size', v)} />
        </Field>
        <Field id="pe-colour" label="Colour" group>
          <Segmented name="pe-colour" label="Colour" value={l.colour ?? 'movie'} options={LINE_COLOURS} onChange={(v) => setLook('colour', v)} />
        </Field>
        <div class="card-actions">
          <Button icon="play" onClick={() => act.play(l.start, l.end)}>Play this line</Button>
          <Button icon={l.hidden ? 'eye' : 'ban'} title="Hidden: the text stays, but this caption is not burned (Delete)" onClick={() => act.hideLine(i)}>{l.hidden ? 'Show this caption' : 'Hide this caption'}</Button>
          <Button kind="ghost" icon="undo" disabled={!isEdited(l, o)} onClick={() => act.line(i, { start: o.start, end: o.end, km: o.km, position: undefined, size: undefined, colour: undefined, hidden: undefined })}>Reset this line</Button>
        </div>
        <div class="pe-range">
          <span>Same look for lines</span>
          <input aria-label="From line" inputMode="numeric" value={range.a} placeholder={String(l.n)} onInput={(e) => setRange({ ...range, a: e.currentTarget.value })} />
          <span>to</span>
          <input aria-label="To line" inputMode="numeric" value={range.b} placeholder={String(Math.min(lines.length, l.n + 5))} onInput={(e) => setRange({ ...range, b: e.currentTarget.value })} />
          <Button disabled={Number.isNaN(lineNo(range.a || String(l.n))) || Number.isNaN(lineNo(range.b))} onClick={() => act.sameLook(lineNo(range.a || String(l.n)), lineNo(range.b))}>Apply</Button>
        </div>
      </div>
    );
  }

  const edited = lines.filter((x, k) => isEdited(x, orig[k]!)).length;
  return (
    <div class="ce-inspector">
      <h2>This part</h2>
      <dl class="ce-facts">
        <div><dt>Length</dt><dd class="num">{fmtMs(len)}</dd></div>
        <div><dt>Cut out</dt><dd class="num">{fmtMs(len - cutLen)}</dd></div>
        <div><dt>After edits</dt><dd class="num">{fmtMs(editLen)}</dd></div>
        <div><dt>Captions edited</dt><dd class="num">{edited}</dd></div>
        <div><dt>Texts</dt><dd class="num">{texts.length}</dd></div>
      </dl>
      <PieceSpeed key={partSpeed} id="ce-part-speed" label="Part speed" hint="The whole part, on top of each piece's own speed. The preview plays at it." speed={partSpeed} onSpeed={act.partSpeed} />
      <p class="hint">Click a piece of video, a text or a caption on the timeline to change it. Split (⌘/Ctrl + B) cuts the video at the playhead; Delete removes the selected piece.</p>
      <h3>Captions</h3>
      <Switch id="ce-captions" label="Burn Khmer captions" hint="Off: the part has the Khmer voice and no captions." checked={captions} onChange={act.captions} />
      <ol class="pe-list">
        {lines.map((x, k) => (
          <li key={x.n}>
            <button type="button" class="pe-row" onClick={() => act.select({ kind: 'line', i: k })}>
              <span class="num">{x.n}</span>
              <span class="num muted">{fmtMs(x.start)}</span>
              <span class={`km${x.km.trim() && !x.hidden ? '' : ' muted'}`}>{x.km.trim() || '(empty line)'}</span>
              {x.hidden && <Pill>hidden</Pill>}
              {isEdited(x, orig[k]!) && <Pill tone="accent">edited</Pill>}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

