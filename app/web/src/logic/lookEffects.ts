import type { Options } from '../api/types.js';
import { engineLabel, languageLabel, shortLabel, translatorLabel } from './catalog.js';
import { VOICE_CHOICES, targetName, targetOf, zoomFactor } from './options.js';
import { STEPS } from './status.js';
import { LOOK_TILES, lookOf } from './templates.js';

export type LookGroup = 'target' | 'subtitles' | 'bars' | 'hide' | 'voice' | 'sound' | 'length' | 'speech';

export const GROUP_STEPS: Record<LookGroup, readonly number[]> = {
  target: [2, 3, 5],
  subtitles: [5],
  bars: [5],
  hide: [5],
  voice: [3],
  sound: [3, 4, 5],
  length: [0],
  speech: [1, 2],
};

export const stepTag = (g: LookGroup): string => GROUP_STEPS[g].map((i) => STEPS[i]![0]).join(' · ');

const pct = (n: number) => Math.round(n * 100);
const COVER_NAME = { solid: 'solid bar', frosted: 'frosted bar', frostedSoft: 'soft frosted bar' } as const;
const CORNER = { 'top-left': 'top left', 'top-right': 'top right', 'bottom-left': 'bottom left', 'bottom-right': 'bottom right' } as const;

export function splitLength(label: string): { name: string; range: string } {
  const m = /^(.*?)\s+((?:up to )?\d+(?:–\d+)? min)$/.exec(label);
  return m ? { name: m[1]!, range: m[2]! } : { name: label, range: '' };
}

export function effectOf(group: LookGroup, o: Options): string {
  const T = targetName(o);
  const sub = o.subtitles;
  const onStrip = sub.hide === 'blur' || sub.hide === 'cover';
  const strip = `${pct(sub.band.top)}–${pct(sub.band.top + sub.band.height)} %`;
  switch (group) {
    case 'target':
      return `Translate writes ${T}, the voice speaks ${T}, and the subtitles are in ${T}.`;
    case 'subtitles': {
      if (!sub.burn) return `No ${T} text is added. The video has the ${T} voice only.`;
      const where = onStrip ? 'on the hidden strip' : sub.position === 'top' ? 'at the top' : 'at the bottom';
      const extras = [
        sub.balanced && 'rows are kept even',
        sub.hold && 'fast lines stay on screen longer',
        sub.crop && 'bigger lines for the wide picture',
        sub.raised && !onStrip && sub.position === 'bottom' && 'bottom lines sit above the TikTok caption area',
        sub.logo && `your logo is in the ${CORNER[sub.logo]} corner`,
      ].filter(Boolean);
      return `The ${T} lines are burned into every part ${LOOK_TILES.find((t) => t.value === lookOf(sub))!.says}, ${where}.${extras.length ? ` Also: ${extras.join(', ')}.` : ''}`;
    }
    case 'bars':
      return sub.crop ? 'The video is cut to the picture only, so it comes out wide. Phones show it with their own bars.' : 'The whole frame is kept, black bars included.';
    case 'hide': {
      const lines = sub.burn ? ` The ${T} lines sit on the strip.` : '';
      switch (sub.hide) {
        case 'none':
          return 'The picture is left as it is.';
        case 'blur':
          return `The strip at ${strip} of the height is blurred for the whole video. The picture keeps its size.${lines}${sub.glow && sub.burn ? ' A soft dark glow sits behind the lines.' : ''}`;
        case 'cover':
          return `A ${COVER_NAME[sub.cover]} covers the strip at ${strip} of the height for the whole video. The picture keeps its size.${lines}`;
        case 'zoom': {
          const z = zoomFactor(sub.band);
          return z === null ? 'Zoom past it needs the text close to the top or bottom edge.' : `The picture zooms in ${Math.round((z - 1) * 100)} % so the strip falls out of view. A little of the left and right edges is cut.`;
        }
        case 'crop':
          return 'The picture is cut at the strip. The video gets shorter in height.';
      }
      return '';
    }
    case 'voice': {
      const role = VOICE_CHOICES[targetOf(o)].find((v) => v.value === o.voice.role)?.label ?? o.voice.role;
      return o.voice.mode === 'auto' ? `Men and women get different ${T} voices, worked out from their pitch. ${role} is used when a speaker is unclear.` : `${role} reads every ${T} line, whoever is speaking.`;
    }
    case 'sound': {
      const a = o.audio;
      return [
        a.separateVocals ? `The film's music stays under the ${T} voice at ${a.backgroundVolume.toFixed(1)}×.` : "The film's background music is not kept.",
        a.music && ('auto' in a.music
          ? `The AI picks a safe-to-post track for each scene's mood, at ${pct(a.music.volume)} %, dipping when the ${T} voice speaks.${a.music.fetch ? ' Missing moods are downloaded as free music.' : ''}`
          : `Your track ${a.music.file} plays under it at ${pct(a.music.volume)} % and dips when the ${T} voice speaks.`),
        a.loudness && 'Every part is evened out to the same volume (-14 LUFS).',
        a.timing && `Steady voice: every line starts when its character speaks, voices may overlap for up to 0.3 s.`,
        a.cutPauses && `Pauses of 0.8 s or more in the ${T} voice are cut out${a.music ? ', then the music is added' : ''}.`,
        a.speedPauses && `Pauses of 0.8 s or more in the ${T} voice play faster (up to 4×), so they pass quickly but stay on screen${a.music ? '; the music is added after, at normal speed' : ''}.`,
        a.ttsSpeedup && 'The voice is sped up to fit.',
        a.slowVideo && 'The video is slowed to fit the voice.',
      ].filter(Boolean).join(' ');
    }
    case 'length': {
      const e = o.episodes;
      if (e.onePart) return 'The whole movie becomes one part, not cut. Good for posting the full video on YouTube.';
      if (e.twoParts) return 'The movie is cut once, at a pause near the middle: two parts.';
      return `Each part runs ${e.minMin}–${e.maxMin} min, cut at a pause.${e.maxMin <= 3 ? ' Under 3 minutes, so each part can go to YouTube as a Short.' : ''}`;
    }
    case 'speech': {
      const r = o.recognition;
      return `Recognise listens for ${languageLabel(r.sourceLanguage)} with ${shortLabel(engineLabel(r.engine))}, then ${shortLabel(translatorLabel(o.translation.engine))} writes the ${T}.${r.llmCorrection ? ' An AI also fixes the recognised lines.' : ''}${r.splitAtCuts ? ' A new line starts at every scene change.' : ''}${r.fixFromScreen ? ' Lines almost the same as the on-screen subtitles take the on-screen words.' : ''}`;
    }
  }
}
