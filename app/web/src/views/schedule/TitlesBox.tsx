import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { MovieTitles } from '../../api/types.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { applySchedule } from '../../state/schedule.js';
import { useAction } from '../../state/useAction.js';

export function TitlesBox({ videoId, titles }: { videoId: string; titles: MovieTitles | null }) {
  const [editing, setEditing] = useState(false);
  const [en, setEn] = useState(titles?.en ?? '');
  const [km, setKm] = useState(titles?.km ?? '');
  const [yt, setYt] = useState(titles?.yt ?? '');
  const save = useAction(async () => {
    applySchedule(await api.putTitles(videoId, { en, km, yt }));
    setEditing(false);
    return 'Titles saved.';
  });
  return (
    <div class="sch-titles">
      <span class="label">Movie titles</span>
      {editing ? (
        <form class="sch-form" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
          <Field label="English (optional)" id="sch-title-en">
            <input id="sch-title-en" type="text" maxLength={90} value={en} onInput={(e) => setEn(e.currentTarget.value)} />
          </Field>
          <Field label="Khmer" id="sch-title-km">
            <input id="sch-title-km" class="km" type="text" maxLength={90} value={km} onInput={(e) => setKm(e.currentTarget.value)} />
          </Field>
          <Field label="YouTube (longer, tells more of the story; empty = the Khmer one)" id="sch-title-yt">
            <input id="sch-title-yt" class="km" type="text" maxLength={90} value={yt} onInput={(e) => setYt(e.currentTarget.value)} />
          </Field>
          <div class="btn-row">
            <Button kind="primary" type="submit" icon="check" busy={save.busy} busyLabel="Saving…">Save titles</Button>
            <Button kind="ghost" icon="x" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <>
          {titles ? (
            <p class="sch-titles-text">
              <span>{titles.en}</span>
              <span class="km">{titles.km}</span>
              {titles.yt && <span class="km">YouTube: {titles.yt}</span>}
              <span class="hint">{titles.by === 'deepseek' ? 'Written by DeepSeek' : 'Edited by you'}</span>
            </p>
          ) : (
            <p class="hint">No titles yet: press "Write titles with DeepSeek" above, or write them with Edit.</p>
          )}
          <div class="btn-row">
            <Button kind="ghost" onClick={() => { setEn(titles?.en ?? ''); setKm(titles?.km ?? ''); setYt(titles?.yt ?? ''); setEditing(true); }}>Edit</Button>
          </div>
        </>
      )}
      <ErrorBox message={save.error} />
    </div>
  );
}
