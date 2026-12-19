export interface SyncRow {
  line: number;
  start: number;
  end: number;
  flags: string[];
  detail: Record<string, number>;
}
export interface SyncReport {
  lines: number;
  counts: Record<string, number>;
  severe: number;
  flagged: SyncRow[];
  missingSpeech: { start: number; end: number }[];
  summary?: string;
}

export const SEVERE = 1;

export interface Explained {
  title: string;
  why: string;
  fix: string;
}

const s1 = (n: number) => `${Math.abs(n).toFixed(1)} s`;

export function explain(flag: string, value: number | undefined, span?: { start: number; end: number }): Explained {
  const v = value ?? 0;
  switch (flag) {
    case 'overflow':
      return { title: 'Khmer runs too long', why: `The Khmer voice is ${s1(v)} longer than this line's time, so it keeps talking after the character stops. The lines after it move only if a "Voice off its place" flag follows.`, fix: 'Shorten the Khmer: Fix lines, then Regenerate shorter.' };
    case 'longPause':
      return { title: 'Long silence inside one line', why: `${s1(v)} of silence in the middle: probably two speakers or two sentences in one line, so the voice starts too early or too late.`, fix: 'Make the part again: a new run cuts these lines at the pause.' };
    case 'lateStart':
      return { title: 'Line starts late', why: `The line starts ${s1(v)} after the speech begins, so the first words are missed or the voice is late.`, fix: 'Make the part again: a new run moves the start back.' };
    case 'earlyStart':
      return { title: 'Line starts early', why: `Nobody speaks for the first ${s1(v)} of this line, so the voice comes before the character.`, fix: 'Make the part again.' };
    case 'noSpeech':
      return { title: 'No speech under this line', why: 'The detector hears nobody here. It may be a caption, a song or a wrong cut.', fix: 'Play it. If nobody speaks, the line can be deleted before the voice is made.' };
    case 'drift':
      return { title: 'Voice off its place', why: `The voice starts ${s1(v)} ${v > 0 ? 'later' : 'earlier'} than the picture, because lines before it ran long.`, fix: 'Shorten the lines before it that run too long (Fix lines, then Regenerate shorter).' };
    case 'silentUnderSpeech':
      return { title: 'Voice clip is silent', why: 'Someone speaks here but the Khmer clip made for this line has no sound.', fix: 'Make the part again.' };
    case 'missingSpeech': {
      const d = span ? span.end - span.start : v;
      return { title: 'Speech with no line', why: `${s1(d)} of speech has no subtitle line, so the dub is silent there. It can be crying or "oh" with no words.`, fix: 'Play it. If words are said, add them in the translation check before the voice is made.' };
    }
    case 'missingClips':
      return { title: 'Voice clips missing', why: `${v === 1 ? '1 line has' : `${v} lines have`} no Khmer voice clip, so the dub is silent there.`, fix: 'Make the part again.' };
    case 'cliffhangerSkipped':
      return { title: 'Cliffhanger not made', why: 'The part ends where it was cut, without the cliffhanger ending.', fix: 'Fix what the note says, then use the cliffhanger button on the part.' };
    case 'oneGender':
      return { title: 'Nearly every line has one voice', why: 'Almost every line got the same voice. If men and women both speak in this part, some of them have the wrong voice: the voice check guesses from how high a voice is, and a high-voiced man counts as a woman.', fix: 'Play the part. If a character has the wrong voice, make the part again with the translation check on and set Voice: man or Voice: woman on those lines.' };
    case 'thai':
      return { title: 'Thai or Chinese letters in a Khmer line', why: 'The translator slipped Thai or Chinese letters into this line. The subtitle and the voice would read them wrong.', fix: 'Write the line in Khmer in Fix lines.' };
    case 'noKhmer':
      return { title: 'No Khmer letters in a Khmer line', why: 'The line has words but not one Khmer letter: an English or pinyin word left untranslated. The voice may refuse to read it, and the part then fails after the whole dub.', fix: 'Write the line in Khmer in Fix lines.' };
    case 'emptyLine':
      return { title: 'Khmer line is empty', why: 'The Chinese line has words but its Khmer line is empty, so nothing is shown or said.', fix: 'Write the line in Fix lines.' };
    default:
      return { title: flag, why: 'The audit flagged this line.', fix: '' };
  }
}

export interface Item {
  key: string;
  kind: 'line' | 'gap';
  line?: number;
  start: number;
  end: number;
  severe: boolean;
  problems: (Explained & { flag: string })[];
}

const isSevere = (detail: Record<string, number>) => Object.values(detail).some((v) => Math.abs(v) >= SEVERE);

export function items(rep: SyncReport): Item[] {
  const out: Item[] = rep.flagged.map((r) => ({
    key: `l${r.line}`,
    kind: 'line',
    line: r.line,
    start: r.start,
    end: r.end,
    severe: isSevere(r.detail),
    problems: r.flags.map((f) => ({ flag: f, ...explain(f, r.detail[f]) })),
  }));
  for (const g of rep.missingSpeech) {
    out.push({ key: `g${g.start}`, kind: 'gap', start: g.start, end: g.end, severe: g.end - g.start >= SEVERE, problems: [{ flag: 'missingSpeech', ...explain('missingSpeech', undefined, g) }] });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function tally(list: Item[]): [string, number][] {
  const n = new Map<string, number>();
  for (const it of list) for (const p of it.problems) n.set(p.flag, (n.get(p.flag) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}

export function inPart(it: Pick<Item, 'start' | 'end'>, cue: { start: number; end: number } | undefined, partStart = 0): { start: number; end: number } {
  if (cue) return { start: cue.start / 1000, end: cue.end / 1000 };
  return { start: Math.max(0, it.start - partStart), end: Math.max(0, it.end - partStart) };
}

export const auditWords = (note: string): string =>
  note
    .replace(/\s*\(see sync-report\.json\)/g, '')
    .replace(/\b1 sync flags in (\d+) lines/g, '1 place where the voice is off, in $1 lines')
    .replace(/\b(\d+) sync flags in (\d+) lines/g, '$1 places where the voice is off, in $2 lines');

export type StepKind = 'shorten' | 'write' | 'remake' | 'listen' | 'other';
const STEP_OF: Record<string, StepKind> = {
  overflow: 'shorten', drift: 'shorten',
  thai: 'write', emptyLine: 'write', noKhmer: 'write',
  longPause: 'remake', lateStart: 'remake', earlyStart: 'remake', silentUnderSpeech: 'remake', missingClips: 'remake',
  noSpeech: 'listen', missingSpeech: 'listen',
};
export const STEP_WORDS: Record<StepKind, { title: string; what: string }> = {
  shorten: { title: 'Shorten the Khmer', what: 'The voice runs past the speech. In Fix lines, use Regenerate shorter on these lines.' },
  write: { title: 'Write the Khmer line', what: 'The line is empty, has Thai or Chinese letters, or has no Khmer letters. Write it in Fix lines.' },
  remake: { title: 'Make the part again', what: 'A new run moves late starts back, cuts lines at long pauses and makes missing clips.' },
  listen: { title: 'Listen first', what: 'Play each one. If words are said, add the line; if nobody speaks, there is nothing to do.' },
  other: { title: 'Look at each one', what: 'Read the note on the row.' },
};
const STEP_ORDER: StepKind[] = ['shorten', 'write', 'remake', 'listen', 'other'];
export const stepOf = (flag: string): StepKind => STEP_OF[flag] ?? 'other';

export interface Step {
  kind: StepKind;
  places: number;
}

export function nextSteps(places: string[][]): Step[] {
  const n = new Map<StepKind, number>();
  for (const flags of places) for (const k of new Set(flags.map(stepOf))) n.set(k, (n.get(k) ?? 0) + 1);
  return STEP_ORDER.filter((k) => n.has(k)).map((kind) => ({ kind, places: n.get(kind)! }));
}
