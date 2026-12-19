import type { ComponentChildren } from 'preact';
import { plural } from '../../logic/format.js';
import { STEP_WORDS, type Step, type StepKind } from '../../logic/syncReport.js';

export function NextSteps({ steps, shown, action }: { steps: Step[]; shown?: Step[]; action: (kind: StepKind) => ComponentChildren }) {
  const count = (s: Step) => {
    const n = shown ? (shown.find((x) => x.kind === s.kind)?.places ?? 0) : s.places;
    return n === s.places ? plural(s.places, 'place') : `${n} of ${plural(s.places, 'place')}`;
  };
  if (steps.length === 0) return null;
  return (
    <section class="box nextsteps" aria-labelledby="nextsteps-h">
      <h2 id="nextsteps-h">What to do</h2>
      <ol>
        {steps.map((s) => (
          <li key={s.kind}>
            <div>
              <strong>{STEP_WORDS[s.kind].title}</strong> <span class="muted num">· {count(s)}</span>
              <p class="hint">{STEP_WORDS[s.kind].what}</p>
            </div>
            <div class="btn-row">{action(s.kind)}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
