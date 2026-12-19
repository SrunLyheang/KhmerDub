import { useEffect, useMemo, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { parseGlossary, removeTerm } from '../../logic/glossary.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { dataStore, loadGlossary } from '../../state/data.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';

export function GlossarySection() {
  const text = useStore(dataStore, (s) => s.glossary);
  const loadError = useStore(dataStore, (s) => s.glossaryError);
  const [filter, setFilter] = useState('');
  const [zh, setZh] = useState('');
  const [km, setKm] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => void loadGlossary(), []);
  const terms = useMemo(() => parseGlossary(text ?? ''), [text]);
  const shown = filter.trim() ? terms.filter((t) => t.zh.includes(filter.trim()) || t.km.includes(filter.trim())) : terms;
  const remove = useAction(async (t: string) => {
    dataStore.set({ glossary: await api.putGlossary(removeTerm(text ?? '', t)) });
    return `Removed ${t}.`;
  });
  const add = useAction(async () => {
    setNote('');
    const r = await api.addGlossary(zh, km);
    if (!r.added) return void setNote(`Already in the glossary: ${r.line}`);
    setZh('');
    setKm('');
    await loadGlossary();
    return `Added to the glossary: ${r.line}.`;
  });
  return (
    <Card id="settings-glossary" title="Glossary" tabbableHeading>
      <p class="hint">Names and words the AI translators always use. One Chinese term = one Khmer term.</p>
      {loadError ? (
        <ErrorBox message={loadError} />
      ) : text === null ? (
        <p class="muted" role="status">Loading…</p>
      ) : (
        <>
          {terms.length > 0 && (
            <Field id="gloss-find" label="Find">
              <input id="gloss-find" type="search" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
            </Field>
          )}
          {terms.length === 0 ? (
            <p class="muted">The glossary is empty.</p>
          ) : shown.length === 0 ? (
            <p class="muted">No term matches.</p>
          ) : (
            <ul class="termlist">
              {shown.map((t) => (
                <li key={t.line} class="term">
                  <span><span lang="zh">{t.zh}</span> → <span lang="km" class="km">{t.km}</span></span>
                  <Button icon="x" ariaLabel={`Remove ${t.zh}`} disabled={remove.busy} onClick={() => void remove.run(t.zh)} />
                </li>
              ))}
            </ul>
          )}
          <ErrorBox message={remove.error} />
          <form class="glossadd" onSubmit={(e) => { e.preventDefault(); void add.run(); }}>
            <Field id="gloss-zh" label="Chinese">
              <input id="gloss-zh" type="text" lang="zh" maxLength={100} value={zh} onInput={(e) => setZh(e.currentTarget.value)} />
            </Field>
            <Field id="gloss-km" label="Khmer">
              <input id="gloss-km" type="text" lang="km" maxLength={100} value={km} onInput={(e) => setKm(e.currentTarget.value)} />
            </Field>
            <Button type="submit" icon="plus" busy={add.busy} busyLabel="Adding…">Add</Button>
          </form>
          {note && <p class="hint" role="status">{note}</p>}
          <ErrorBox message={add.error} />
        </>
      )}
    </Card>
  );
}
