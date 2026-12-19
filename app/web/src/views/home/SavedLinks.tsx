import { useEffect } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { SavedLink } from '../../api/types.js';
import { plural, shortDate } from '../../logic/format.js';
import { setLinks } from '../../state/draft.js';
import { liveStore } from '../../state/live.js';
import { createStore, useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Pill } from '../../ui/Pill.js';

export const savedStore = createStore<{ links: SavedLink[] }>({ links: [] });
const reload = () => api.getSaved().then((links) => savedStore.set({ links }), () => {});

// Returns the toast: how many were saved, and each skipped link with why.
export async function saveForLater(links: string[]): Promise<string> {
  const before = savedStore.get().links.length;
  const r = await api.saveLinks(links);
  savedStore.set({ links: r.links });
  const added = r.links.length - before;
  const not = r.skipped.map((s) => `${s.link} (${s.why})`).join(', ');
  return [added > 0 && `Saved ${plural(added, 'link')} for later.`, not && `Not saved: ${not}.`].filter(Boolean).join(' ');
}

function Row({ link }: { link: SavedLink }) {
  const remove = useAction(async () => savedStore.set({ links: await api.unsaveLink(link.videoId) }));
  const setUp = () => {
    setLinks(link.url);
    location.hash = '#new';
  };
  return (
    <li class="queuerow">
      <div class="grow">
        <a class="title clamp" href={link.url} target="_blank" rel="noreferrer" title={link.url}>{link.url}</a>
        <p class="sub">{link.site} · saved {shortDate(link.savedAt)} {link.downloaded && <Pill tone="success" icon="check">Downloaded</Pill>}</p>
        {remove.error && <ErrorBox message={remove.error} />}
      </div>
      <Button kind="secondary" size="sm" icon="arrow" onClick={setUp}>Set up</Button>
      <Button kind="ghost" size="sm" icon="x" ariaLabel={`Remove ${link.url} from saved links`} busy={remove.busy} onClick={() => void remove.run()} />
    </li>
  );
}

export function SavedLinks() {
  const links = useStore(savedStore, (s) => s.links);
  const queueKey = useStore(liveStore, (s) => s.snap?.queue?.items.map((i) => `${i.videoId}:${i.status}`).join() ?? '');
  useEffect(() => void reload(), [queueKey]);
  if (links.length === 0) return null;
  return (
    <section class="card" aria-labelledby="saved-h">
      <header class="card-head">
        <h2 id="saved-h" class="section-title">Saved for later <Pill>{String(links.length)}</Pill></h2>
        <span class="hint">A link leaves once you start it</span>
      </header>
      <ul class="queuelist">
        {links.map((l) => <Row key={l.videoId} link={l} />)}
      </ul>
    </section>
  );
}
