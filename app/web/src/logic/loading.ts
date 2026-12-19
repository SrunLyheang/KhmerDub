// What the New movie loading card says while a video link downloads. Pure, no DOM.
import type { LoadProgress, LoadStage } from '../api/types.js';
import { about, mb } from './format.js';

export const LOAD_STEPS: { stage: LoadStage; label: string }[] = [
  { stage: 'info', label: 'Getting the video details' },
  { stage: 'video', label: 'Downloading the picture' },
  { stage: 'audio', label: 'Downloading the sound' },
  { stage: 'merging', label: 'Joining picture and sound' },
  { stage: 'checking', label: 'Checking the video' },
];

export type StepState = 'done' | 'current' | 'later';
export function stepStates(stage: LoadStage): StepState[] {
  const at = LOAD_STEPS.findIndex((s) => s.stage === stage);
  return LOAD_STEPS.map((_, i) => (i < at ? 'done' : i === at ? 'current' : 'later'));
}

export function fraction(p: Pick<LoadProgress, 'downloaded' | 'total'>): number | null {
  if (p.downloaded === undefined || !p.total) return null;
  return Math.min(1, p.downloaded / p.total);
}

const seconds = (s: number): string => (s < 60 ? `${Math.max(1, Math.round(s))} s left` : `${about(s)} left`);

export function progressLine(p: LoadProgress): string {
  const bits: string[] = [];
  if (p.downloaded !== undefined) bits.push(p.total ? `${mb(p.downloaded)} of ${mb(p.total)}` : mb(p.downloaded));
  if (p.speed) bits.push(`${mb(p.speed)}/s`);
  if (p.eta !== undefined && p.eta > 0) bits.push(seconds(p.eta));
  return bits.join(' · ');
}
