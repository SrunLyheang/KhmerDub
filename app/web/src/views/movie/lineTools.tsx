import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Cue } from '../../api/types.js';
import { shorterTarget, type FlagContext, type FlagInfo } from '../../logic/flagged.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';

export type Gender = 'auto' | 'male' | 'female';

export function GlossaryForm({ initialZh, initialKm, onClose, onAdded }: { initialZh: string; initialKm: string; onClose: () => void; onAdded: () => void }) {
  const [zh, setZh] = useState(initialZh);
  const [km, setKm] = useState(initialKm);
  const [note, setNote] = useState('');
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const add = useAction(async () => {
    const r = await api.addGlossary(zh, km);
    if (!r.added) return void setNote(`Already in the glossary: ${r.line}`);
    onAdded();
    onClose();
    return `Added to the glossary: ${r.line}. The next translations use it.`;
  });
  return (
    <div class="glossform">
      <Field id="g-zh" label="Chinese">
        <input id="g-zh" type="text" lang="zh" maxLength={100} value={zh} ref={first} onInput={(e) => setZh(e.currentTarget.value)} />
      </Field>
      <Field id="g-km" label="Khmer">
        <input id="g-km" type="text" lang="km" maxLength={100} value={km} onInput={(e) => setKm(e.currentTarget.value)} />
      </Field>
      <div class="btn-row">
        <Button icon="plus" busy={add.busy} busyLabel="Adding…" onClick={() => void add.run()}>Add</Button>
        <Button kind="ghost" icon="x" onClick={onClose}>Cancel</Button>
      </div>
      {note && <p class="hint" role="status">{note}</p>}
      <ErrorBox message={add.error} />
    </div>
  );
}

export function LineTools({ id, ep, cue, km, info, ctx, ta, zh, onText, gender, onGender, onGlossaryAdded, hint, compact }: {
  id: string;
  ep: string;
  cue: Cue;
  km: string;
  info: FlagInfo | null;
  ctx: FlagContext | undefined;
  ta: RefObject<HTMLTextAreaElement>;
  zh: RefObject<HTMLElement>;
  onText: (text: string) => void;
  gender: Gender | null;
  onGender: (n: number, g: Gender) => void;
  onGlossaryAdded: () => void;
  hint?: ComponentChildren;
  compact?: boolean;
}) {
  const size = compact ? 'sm' : undefined;
  const [engine, setEngine] = useState<'deepseek' | 'google'>('deepseek');
  const bad = info?.reason;
  // A rushed or too-long line is asked for again, shorter. DeepSeek can be told a length; Google cannot.
  const shorter = engine === 'deepseek' && (bad === 'Rushed' || bad === 'Too long') ? shorterTarget(cue, km, ctx) : null;
  const regen = useAction(async () => {
    const requestText = km;
    // Only a flagged line sends its reason; DeepSeek is told why the current text was rejected.
    const why = info ? `${info.reason}${info.detail ? `. ${info.detail}` : ''}` : undefined;
    const text = await api.retranslate(id, ep, cue.n, engine, shorter ?? undefined, why, requestText);
    if (ta.current?.value !== requestText) return;
    onText(text);
  });
  const [glossary, setGlossary] = useState<{ zh: string; km: string } | null>(null);
  return (
    <>
      <div class={`linetools${compact ? ' is-compact' : ''}`}>
        {gender && (
          <select aria-label={`Voice for line ${cue.n}`} title="Who speaks this line: a man or a woman. Auto leaves it to the movie's voice setting" value={gender} onChange={(e) => onGender(cue.n, e.currentTarget.value as Gender)}>
            <option value="auto">Voice: auto</option>
            <option value="male">Voice: man</option>
            <option value="female">Voice: woman</option>
          </select>
        )}
        <select aria-label={`Engine for line ${cue.n}`} value={engine} disabled={regen.busy} onChange={(e) => setEngine(e.currentTarget.value as 'deepseek' | 'google')}>
          <option value="deepseek">DeepSeek</option>
          <option value="google">Google</option>
        </select>
        <Button
          icon="sparkles"
          size={size}
          busy={regen.busy}
          busyLabel="Translating…"
          title={shorter ? `Translate this line again, shorter (about ${shorter} letters); it only fills the box, Save keeps it` : 'Translate this line again; it only fills the box, Save keeps it'}
          onClick={() => void regen.run()}
        >
          {shorter ? 'Regenerate shorter' : 'Regenerate'}
        </Button>
        <Button
          icon="bookmark"
          size={size}
          ariaExpanded={!!glossary}
          onClick={() => {
            const sel = window.getSelection();
            const zhSel = sel && zh.current?.contains(sel.anchorNode) ? String(sel).trim() : '';
            const t = ta.current;
            const kmSel = t ? t.value.slice(t.selectionStart, t.selectionEnd).trim() : '';
            setGlossary({ zh: zhSel || cue.zh, km: kmSel || km.trim() });
          }}
        >
          Add to glossary
        </Button>
      </div>
      {hint}
      <ErrorBox message={regen.error} />
      {glossary && <GlossaryForm initialZh={glossary.zh} initialKm={glossary.km} onClose={() => setGlossary(null)} onAdded={onGlossaryAdded} />}
    </>
  );
}
