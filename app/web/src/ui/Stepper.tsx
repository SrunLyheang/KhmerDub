import { STEPS } from '../logic/status.js';
import { Icon } from './Icon.js';

export function Stepper({ current }: { current: number }) {
  return (
    <ol class="stepper" role="progressbar" aria-label="Stage" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={current + 1} aria-valuetext={`${STEPS[current]![0]}, step ${current + 1} of ${STEPS.length}`}>
      {STEPS.map(([name], i) => (
        <li key={name} class={`step${i < current ? ' done' : i === current ? ' cur' : ''}`}>
          <i class="bar" />
          <span>
            {i < current && <Icon name="check" size={14} />}
            {name}
          </span>
        </li>
      ))}
    </ol>
  );
}
