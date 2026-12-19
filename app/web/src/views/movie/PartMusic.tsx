import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { MusicPlan } from '../../api/types.js';
import { clock } from '../../logic/format.js';
import { trackName } from '../../logic/musicGroups.js';

export function PartMusic({ videoId, ep }: { videoId: string; ep: string }) {
  const [plan, setPlan] = useState<MusicPlan | null>(null);
  useEffect(() => {
    api.getMusicPlan(videoId, ep).then(setPlan, () => setPlan(null));
  }, [videoId, ep]);
  if (!plan) return null;
  return (
    <details class="partmusic">
      <summary class="hint">Music: {plan.sections.length} {plan.sections.length === 1 ? 'scene' : 'scenes'}</summary>
      <ul>
        {plan.sections.map((s) => (
          <li key={s.start} class="hint num">
            {clock(s.start)} {s.mood}: {trackName(s.file)}
            {s.wanted && ` (no ${s.wanted} track)`}
          </li>
        ))}
      </ul>
    </details>
  );
}
