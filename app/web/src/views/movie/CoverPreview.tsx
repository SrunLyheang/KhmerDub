import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { useAction } from '../../state/useAction.js';

type Apps = Awaited<ReturnType<typeof api.previewCovers>>;
const APPS = [{ id: 'facebook', name: 'Facebook' }, { id: 'tiktok', name: 'TikTok' }, { id: 'youtube', name: 'YouTube' }] as const;

export function CoverPreview({ videoId, ep, refresh }: { videoId: string; ep: string; refresh: number }) {
  const [apps, setApps] = useState<Apps | null>(null);
  const load = useAction(async () => setApps(await api.previewCovers(videoId, ep)));
  useEffect(() => void load.run(), [videoId, ep, refresh]);
  return (
    <section class="coverprev-wrap" aria-labelledby="cover-preview">
      <h3 id="cover-preview">What each app gets</h3>
      <ErrorBox message={load.error} />
      {!apps ? (
        load.busy && <p class="muted" role="status">Making the pictures…</p>
      ) : (
        <ul class="coverprev">
          {APPS.map((a) => {
            const { url, note } = apps[a.id];
            return (
              <li key={a.id}>
                <strong>{a.name}</strong>
                {url ? <img src={url} alt={`${a.name} cover`} /> : <p class="coverprev-none hint">{note}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
