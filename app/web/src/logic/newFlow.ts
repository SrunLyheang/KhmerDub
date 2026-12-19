// New movie: the words and rules the steps rail and the step buttons share. Pure, so the tests can reach them.
import type { NewStep } from './route.js';

export interface FlowFacts {
  rerun: boolean;
  bad: boolean;
  sources: number;
  errors: number;
  queueBusy: boolean;
}

// Why the step's main button is disabled, or '' when it is not. Step 2 shows it at once; steps 1 and 3 after a click.
export function stepReason(step: NewStep, f: FlowFacts): string {
  if (step === 'source') return f.rerun ? '' : f.bad ? 'Fix or remove the lines marked red.' : f.sources === 0 ? 'Paste a video link or choose a video file first.' : '';
  if (step === 'look') return f.errors > 0 ? 'Fix the settings marked above first.' : '';
  if (f.rerun) return f.errors > 0 ? 'Fix the settings marked in Look & sound first.' : '';
  return f.bad ? 'Fix or remove the lines marked red in step 1.' : f.sources === 0 ? 'Paste a video link or choose a video file first.' : f.errors > 0 ? 'Fix the settings marked in Look & sound first.' : '';
}

export function startLabel(f: { rerun: boolean; queueBusy: boolean; sources: number }): string {
  if (f.rerun) return 'Render again';
  const n = f.sources;
  return f.queueBusy ? (n <= 1 ? 'Add to queue' : `Add ${n} to the queue`) : n <= 1 ? 'Start' : `Start ${n} movies`;
}
