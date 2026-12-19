import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Options, ReusePlan, ReuseStage } from '../../api/types.js';

export const STAGE_NAME: Record<ReuseStage, string> = {
  split: 'Voice and music split',
  recognize: 'Listening (speech to text)',
  translate: 'Translation',
  dub: 'Khmer voice',
  burn: 'Subtitles and picture',
};

export function ReuseList({ videoId, options }: { videoId: string; options: Options }) {
  const [plan, setPlan] = useState<ReusePlan | null>(null);
  const key = JSON.stringify(options);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void api.reusePlan(videoId, options).then((p) => live && setPlan(p), () => live && setPlan(null)), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [videoId, key]);
  if (!plan) return null;
  const kept = plan.stages.filter((s) => s.reused);
  return (
    <div class="reuse" aria-live="polite">
      <p class="hint">
        {!plan.sameParts
          ? 'The parts are cut differently, so everything is made again.'
          : kept.length === 0
            ? 'Nothing from the first render can be kept with these settings.'
            : `Kept from the first render: ${kept.map((s) => STAGE_NAME[s.stage]).join(', ')}.`}
      </p>
      <ul class="whatlist">
        {plan.stages.map((s) => (
          <li key={s.stage}>
            {STAGE_NAME[s.stage]} <span class="muted">· {s.reused ? 'kept' : 'made again'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
