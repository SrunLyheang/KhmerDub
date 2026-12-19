import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FONTS_DIR, LOGO_FILE, settings } from '../core/config.js';
import { targetOf, zoomFactor, type Crop, type Fx, type LogoCorner, type MovieText, type Options, type TargetLanguage, type TextSize } from './options.js';
import { readCues, THAI } from '../translate/review.js';
import { editedCues, isStale, keptSegments, LINE_COLOURS, LINE_SCALE, lengthAfterEdits, TEXT_COLOURS, TEXT_SCALE as OVERLAY_SCALE, type Cut, type LineStyle, type PartEdit, type Speed, type TextOverlay } from './partEdit.js';
import { TEMPLATE_IDS, templateStyle, underLayer, type TemplateId } from './templates.js';
import { encodeVideo, fitsCap } from '../media/encoder.js';
import { ffFilterPath } from '../media/ffpath.js';
import { probeDuration, probeFps, probeSize, probeVideoDuration } from '../media/ffprobe.js';
import { run } from '../core/proc.js';
import { swapFile } from '../core/atomic.js';

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  style?: LineStyle;
}

const MIN_GROUP_MS = 800;
const MAX_LINES = 2;
// Ponytail: 0.58 em per Khmer grapheme cluster is a tuned average (checked on the 480x854 and 1920x1080 test frames).
// If lines look too short or too long on real films, change this one number. English: measured with libass and
// Kantumruy Pro on 540x960 and 1280x720 frames: mixed-case sentences take about 0.32 em per character, a line in
// capitals about 0.40. 0.38 fills ordinary lines to ~85 % of the width, and a long all-caps line only runs into the 6
// % side margin, never out of the frame.
export const EM_PER_CLUSTER: Record<TargetLanguage, number> = { km: 0.58, en: 0.38 };

const segmenters = Object.fromEntries(
  (['km', 'en'] as const).map((l) => [l, { graphemes: new Intl.Segmenter(l, { granularity: 'grapheme' }), words: new Intl.Segmenter(l, { granularity: 'word' }) }]),
) as Record<TargetLanguage, { graphemes: Intl.Segmenter; words: Intl.Segmenter }>;
const clusters = (s: string, lang: TargetLanguage = 'km') => [...segmenters[lang].graphemes.segment(s)].length;

const toMs = (t: string): number => {
  const m = /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(t.trim());
  if (!m) throw new Error(`bad SRT time: ${JSON.stringify(t)}`);
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]!.padEnd(3, '0'));
};

export function parseSrt(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((l) => l.trim() !== '');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at]!.split('-->');
    const body = lines.slice(at + 1).join(' ').replace(/\s+/g, ' ').trim();
    if (body) cues.push({ startMs: toMs(a!), endMs: toMs(b!), text: body });
  }
  return cues;
}

export function untangle(cues: Cue[]): Cue[] {
  const out: Cue[] = [];
  for (const c of [...cues].sort((a, b) => a.startMs - b.startMs)) {
    const prev = out[out.length - 1];
    if (prev && c.startMs <= prev.startMs) {
      out[out.length - 1] = { ...prev, endMs: Math.max(prev.endMs, c.endMs), text: `${prev.text} ${c.text}` };
    } else {
      if (prev && c.startMs < prev.endMs) out[out.length - 1] = { ...prev, endMs: c.startMs };
      out.push({ ...c });
    }
  }
  return out;
}

// Options.subtitles.hold: a line too short or too fast to read (Khmer letters per second over READ_CPS, or under
// MIN_GROUP_MS) stays on screen longer, into the pause after it, never past the next line's start. Input untangled. A
// blank shorter than BLINK_MS before the next line 9.5 % of lines) only blinks the text off and on, so the line stays
// up until the next one starts.
const READ_CPS = 17;
const BLINK_MS = 250;
export function holdForReading(cues: Cue[], lang: TargetLanguage = 'km'): Cue[] {
  return cues.map((c, i) => {
    const next = cues[i + 1]?.startMs ?? Infinity;
    const need = Math.max(MIN_GROUP_MS, Math.round((clusters(c.text.replace(/\s+/g, ''), lang) * 1000) / READ_CPS));
    const end = c.endMs - c.startMs >= need ? c.endMs : Math.max(c.endMs, Math.min(c.startMs + need, next));
    const endMs = next - end < BLINK_MS ? Math.max(end, next) : end;
    return endMs === c.endMs ? c : { ...c, endMs };
  });
}

export function fontSizeFor(H: number): number {
  return Math.round(H * 0.036);
}
const TEXT_SCALE = { auto: 1, big: 1.25, huge: 1.5 } as const;
export function textSizeFor(W: number, H: number, sizeH: number, look: { crop?: unknown; textSize?: TextSize } = {}): number {
  const base = (look.crop || look.textSize) && W > H ? Math.round(H * 0.055) : fontSizeFor(sizeH);
  return look.textSize ? Math.round(base * TEXT_SCALE[look.textSize]) : base;
}
const marginLR = (W: number) => Math.round(W * 0.06);
const marginV = (H: number) => Math.round(H * 0.12);
// Options.subtitles.raised: on a vertical frame TikTok, Reels and Shorts lay their caption, username and music line
// over roughly the lowest fifth of the picture, so bottom lines go up to 22 % from the edge instead of 12 %.
const RAISED_MARGIN_V = 0.22;

export function maxClustersFor(W: number, H: number, sizeH = H, lang: TargetLanguage = 'km', look: { crop?: unknown; textSize?: TextSize } = {}): number {
  return Math.max(1, Math.floor((W - 2 * marginLR(W)) / (textSizeFor(W, H, sizeH, look) * EM_PER_CLUSTER[lang])));
}

// Breaks only before a word-like segment, so no word is ever cut in half. Spaces and punctuation stay with the
// previous word. Width is counted in grapheme clusters because one Khmer syllable is several code points. balanced
// (options.subtitles.balanced): the same number of lines, but with the breaks moved so the lines are about as long as
// each other, instead of a full line and a lone word under it. the same for English (lang 'en'): the name is kept,
// only the locale and the width unit change.
export function wrapKhmer(text: string, maxClusters: number, balanced = false, lang: TargetLanguage = 'km'): string[] {
  const lines: string[] = [];
  const units: string[] = [];
  let cur = '';
  let wordSeen = false;
  for (const { segment, isWordLike } of segmenters[lang].words.segment(text.replace(/\s+/g, ' ').trim())) {
    if (isWordLike && wordSeen) units.push(segment);
    else if (units.length) units[units.length - 1] += segment;
    else units.push(segment);
    wordSeen ||= !!isWordLike;
    if (isWordLike && cur && clusters(cur + segment, lang) > maxClusters) {
      lines.push(cur.trim());
      cur = '';
    }
    cur += segment;
  }
  if (cur.trim()) lines.push(cur.trim());
  return balanced && lines.length > 1 ? evenLines(units, lines.length, maxClusters, lang) ?? lines : lines;
}

const PHRASE_END = /[\s។៕?!,…»"')]$/;

// The breaks that put `units` on exactly n lines, each within max (a single unit wider than max may stand alone, as
// in the greedy wrap), with the least squared slack: for two lines that means as equal as the words allow. A break
// inside a phrase costs as much as (0.4 × max)² of slack, so a phrase break wins unless it leaves the lines far
// apart.
function evenLines(units: string[], n: number, max: number, lang: TargetLanguage): string[] | null {
  const line = (i: number, j: number) => units.slice(i, j).join('').trim();
  // A line's width without joining and measuring it again: units never split a grapheme cluster, and a space is one
  // cluster, so it is the sum of the units' widths minus the spaces trim takes off the last one.
  const before = [0];
  for (const u of units) before.push(before[before.length - 1]! + clusters(u, lang));
  const trailing = units.map((u) => u.length - u.trimEnd().length);
  const midPhrase = (0.4 * max) ** 2;
  const cost = (i: number, j: number) => {
    const w = before[j]! - before[i]! - trailing[j - 1]!;
    if (w > max && j - i > 1) return Infinity;
    return (max - w) ** 2 + (j < units.length && !PHRASE_END.test(units[j - 1]!) ? midPhrase : 0);
  };
  const best = Array.from({ length: n + 1 }, () => new Array<number>(units.length + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<number>(units.length + 1).fill(0));
  best[0]![0] = 0;
  for (let l = 1; l <= n; l++) {
    for (let j = l; j <= units.length; j++) {
      for (let i = l - 1; i < j; i++) {
        const c = best[l - 1]![i]! + cost(i, j);
        if (c < best[l]![j]!) [best[l]![j], from[l]![j]] = [c, i];
      }
    }
  }
  if (!Number.isFinite(best[n]![units.length]!)) return null;
  const out: string[] = [];
  for (let l = n, j = units.length; l > 0; j = from[l]![j]!, l--) out.unshift(line(from[l]![j]!, j));
  return out;
}

export function splitIntoCues(cue: Cue, W: number, H: number, sizeH = H, balanced = false, lang: TargetLanguage = 'km', look: { crop?: unknown } = {}): Cue[] {
  const max = maxClustersFor(W, H, sizeH, lang, look);
  const scale = cue.style?.size ? LINE_SCALE[cue.style.size] : 1;
  const lines = wrapKhmer(cue.text, scale === 1 ? max : Math.max(1, Math.floor(max / scale)), balanced, lang);
  if (lines.length === 0) return [];
  const total = cue.endMs - cue.startMs;
  const wanted = Math.ceil(lines.length / MAX_LINES);
  const groupCount = Math.max(1, Math.min(wanted, Math.floor(total / MIN_GROUP_MS)));
  const perGroup = Math.ceil(lines.length / groupCount);
  const groups: string[][] = [];
  for (let i = 0; i < lines.length; i += perGroup) groups.push(lines.slice(i, i + perGroup));

  const weights = groups.map((g) => clusters(g.join(''), lang));
  const weightSum = weights.reduce((x, y) => x + y, 0) || 1;
  const spare = Math.max(0, total - MIN_GROUP_MS * groups.length);
  const out: Cue[] = [];
  let start = cue.startMs;
  let used = 0;
  groups.forEach((g, i) => {
    used += weights[i]!;
    const end = i === groups.length - 1 ? cue.endMs : cue.startMs + MIN_GROUP_MS * (i + 1) + Math.round((spare * used) / weightSum);
    out.push({ startMs: start, endMs: end, text: g.join('\n'), ...(cue.style && { style: cue.style }) });
    start = end;
  });
  return out;
}

const assTime = (ms: number): string => {
  const h = Math.floor(ms / 3.6e6);
  const m = Math.floor(ms / 6e4) % 60;
  const s = Math.floor(ms / 1e3) % 60;
  const cs = Math.floor((ms % 1e3) / 10);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
};

export interface Look {
  style: 'outline' | 'box';
  position: 'bottom' | 'top';
  hide?: 'none' | 'blur' | 'cover' | 'crop' | 'zoom';
  cover?: 'solid' | 'frosted' | 'frostedSoft';
  band?: { top: number; height: number };
  logo?: LogoCorner;
  balanced?: true;
  raised?: true;
  textSize?: TextSize;
  hold?: true;
  blurStrength?: number;
  glow?: true;
  fx?: Fx;
  flip?: true; // Mirror the picture left to right; the lines and logo are laid on after, so they are not mirrored
  keep60?: true;
  crop?: Crop;
  template?: TemplateId;
  language?: TargetLanguage; // The language of the lines (width, word breaks, Thai guard); absent = Khmer
  beside?: true;
  overlay?: MovieText;
  part?: number;
}

export const lookOf = (o: Options, part?: number): Look => ({ ...o.subtitles, language: targetOf(o), ...(o.voice.off ? { beside: true as const } : {}), ...(part && o.subtitles.overlay ? { part } : {}) });

const evenFloor = (n: number) => Math.floor(n / 2) * 2;
const evenCeil = (n: number) => Math.ceil(n / 2) * 2;

const LOGO_BOUNCE = 12;
const LOGO_SPEED = 180;
export function videoFilterArgs(chain: string, W: number, H: number, look: Pick<Look, 'logo'>, logoFile = LOGO_FILE, duration = 0): string[] {
  if (!look.logo) return ['-vf', chain];
  if (!fs.existsSync(logoFile)) throw new Error(`the logo is on but ${logoFile} is missing: upload one in Settings → Logo`);
  const short = Math.min(W, H);
  const m = Math.round(short * 0.035);
  const lw = evenFloor(short * 0.35);
  const D = Math.min(LOGO_BOUNCE, duration / 4);
  const starts = D > 0 ? [0.1, 0.5, 0.9].map((f) => Math.max(0, Math.min(duration - D, duration * f - D / 2))) : [];
  const p = starts.reduceRight((rest, s) => `if(between(t,${s.toFixed(2)},${(s + D).toFixed(2)}),(t-${s.toFixed(2)})/${D.toFixed(2)},${rest})`, '0');
  const n = (span: number) => Math.max(1, Math.round((D * LOGO_SPEED) / (2 * span))); // Ponytail: the span takes h ≈ w; only the speed depends on it
  const ease = `((1-cos(PI*${p}))/2)`;
  const tri = (k: number) => `(1-abs(mod(2*${k}*${ease},2)-1))`;
  const left = look.logo.endsWith('left');
  const top = look.logo.startsWith('top');
  const x = `${left ? m : `W-w-${m}`}${left ? '+' : '-'}(W-w-${2 * m})*${tri(n(W - lw - 2 * m))}`;
  const y = `${top ? m : `H-h-${m}`}${top ? '+' : '-'}(H-h-${2 * m})*${tri(n(H - lw - 2 * m))}`;
  const logo = `[1:v]scale=${lw}:-1,format=rgba,colorchannelmixer=aa=0.7[logo]`;
  return ['-i', logoFile, '-filter_complex', `[0:v]${chain}[base];${logo};[base][logo]overlay=x='${x}':y='${y}'[v]`, '-map', '[v]', '-map', '0:a?'];
}

export function stripPx(H: number, band: { top: number; height: number }): { y: number; bh: number } {
  const y = Math.min(evenFloor(H * band.top), H - 2);
  return { y, bh: Math.max(2, Math.min(evenFloor(H * band.height), evenFloor(H - y))) };
}
// Boxblur's radius must stay under a quarter of the blurred height (the colour planes are half size). with a measured
// strength the radius is that share of the strip height, under the same cap.
export const blurRadius = (bh: number, strength?: number) =>
  Math.max(1, Math.min(Math.floor(bh / 4) - 1, strength === undefined ? Math.max(10, Math.round(bh / 6)) : Math.round(bh * strength)));

export function hideFilter(W: number, H: number, look: Pick<Look, 'hide' | 'band' | 'cover' | 'blurStrength'>): { filter: string; outW: number; outH: number } {
  if (!look.hide || look.hide === 'none' || !look.band) return { filter: '', outW: W, outH: H };
  const { y, bh } = stripPx(H, look.band);
  if (look.hide === 'blur') {
    return { filter: `split[hs0][hs1];[hs1]crop=${W}:${bh}:0:${y},boxblur=${blurRadius(bh, look.blurStrength)}:2[hs2];[hs0][hs2]overlay=0:${y}`, outW: W, outH: H };
  }
  if (look.hide === 'cover') {
    const cover = look.cover ?? 'frostedSoft';
    if (cover === 'solid') return { filter: `drawbox=x=0:y=${y}:w=iw:h=${bh}:color=black@0.92:t=fill`, outW: W, outH: H };
    if (cover === 'frosted') {
      return { filter: `split[hs0][hs1];[hs1]crop=${W}:${bh}:0:${y},boxblur=${blurRadius(bh)}:2,eq=brightness=-0.3[hs2];[hs0][hs2]overlay=0:${y}`, outW: W, outH: H };
    }
    const f = evenFloor(bh * 0.6);
    const y0 = Math.max(0, y - f);
    const y1 = Math.min(H, y + bh + f);
    const [ft, fb, ch] = [y - y0, y1 - y - bh, y1 - y0];
    const up = ft > 0 ? `clip(Y/${ft},0,1)` : '1';
    const down = fb > 0 ? `clip((${ch - 1}-Y)/${fb},0,1)` : '1';
    return {
      filter: `split[hs0][hs1];[hs1]crop=${W}:${ch}:0:${y0},boxblur=${blurRadius(bh)}:2,eq=brightness=-0.3,format=yuva420p[hb];`
        + `color=c=black:s=${W}x${ch}:d=0.04,format=gray,geq=lum='255*min(${up},${down})'[hm];[hb][hm]alphamerge[hs2];[hs0][hs2]overlay=0:${y0}`,
      outW: W,
      outH: H,
    };
  }
  const bottom = look.band.top + look.band.height / 2 > 0.5;
  if (look.hide === 'zoom') {
    const z = zoomFactor(look.band);
    if (z === null) throw new Error('the text is too far from the edge to zoom past it: use Cover');
    const [sW, sH] = [evenCeil(W * z), evenCeil(H * z)];
    return { filter: `scale=${sW}:${sH}:flags=lanczos,crop=${W}:${H}:${evenFloor((sW - W) / 2)}:${bottom ? 0 : sH - H}`, outW: W, outH: H };
  }
  const start = bottom ? 0 : y + bh;
  const outH = evenFloor(bottom ? y : H - start);
  if (outH < 16) throw new Error('the crop would leave almost no picture: move or shrink the strip');
  return { filter: `crop=${W}:${outH}:0:${start}`, outW: W, outH };
}
// The crop to the picture rectangle (fractions of the source frame), in even pixels. Pure. the four edges are worked
// out first and rounded inward to even pixels (left and top up, right and bottom down), then the size is the
// difference. round first removes float noise (0.3419999.). So a picture that sits on even pixels is cut out exactly:
// no bar row stays and no picture row goes. (No stored job has a crop from before this rounding, so changing it
// cannot alter an old job.)
export function cropFilter(W: number, H: number, c: Crop): { filter: string; outW: number; outH: number } {
  const left = Math.min(evenCeil(Math.round(W * c.x)), W - 2);
  const top = Math.min(evenCeil(Math.round(H * c.y)), H - 2);
  const right = Math.min(evenFloor(W), Math.max(left + 2, evenFloor(Math.round(W * (c.x + c.w)))));
  const bottom = Math.min(evenFloor(H), Math.max(top + 2, evenFloor(Math.round(H * (c.y + c.h)))));
  const [outW, outH] = [right - left, bottom - top];
  return { filter: `crop=${outW}:${outH}:${left}:${top}`, outW, outH };
}

const MAX_FPS = 30;
export const frameCap = (fps: number, keep60: boolean | undefined): string => (!keep60 && fps > MAX_FPS + 0.5 ? `fps=${MAX_FPS}` : '');

const OUT_SHORT = 1080;
export function upscale(W: number, H: number): { filter: string; W: number; H: number; k: number } {
  const k = OUT_SHORT / Math.min(W, H);
  if (k <= 1) return { filter: '', W, H, k: 1 };
  const [w, h] = [evenCeil(Math.round(W * k)), evenCeil(Math.round(H * k))];
  return { filter: `scale=${w}:${h}:flags=lanczos`, W: w, H: h, k };
}

export function pictureFilter(W: number, H: number, look: Pick<Look, 'crop' | 'flip' | 'fx' | 'hide' | 'band' | 'cover' | 'blurStrength'>): { filter: string; outW: number; outH: number; sizeH: number; filled: boolean; picH: number } {
  const cut = look.crop ? cropFilter(W, H, look.crop) : { filter: '', outW: W, outH: H };
  const moves = look.fx ? fxMoves(cut.outW, cut.outH, look.fx).join(',') : '';
  const hidden = hideFilter(cut.outW, cut.outH, look);
  const fx = fxFilter(hidden.outW, hidden.outH, look.fx, false);
  return { filter: [cut.filter, moves, hidden.filter, look.flip ? 'hflip' : '', fx.filter].filter(Boolean).join(','), outW: fx.outW, outH: fx.outH, sizeH: fx.filled ? fx.outH : cut.outH, filled: fx.filled, picH: hidden.outH };
}

// The picture effects, in this order: deband, tilt, punch-in, grade, brightness, clean, texture, cinema bars, then
// blur-fill, then the border and the fade-in on the finished frame (so it sits at the edge of the tall frame). Auto
// grade: a gamma lift (shadows up, whites kept) and a touch more colour. Tried first: normalize (levels stretch); on
// this footage the black bars already span the range, so it only darkened the picture (mean luma 80.7 → 78.5, dark
// scene 16.2 → 12.3); the lift gives 91.4 and 22.3. Blur-fill only for a wide picture: the frame becomes 9:16 at the
// picture's width, the picture in the middle on a blurred, enlarged copy of itself. Pure.
const GRADES: Record<NonNullable<Fx['grade']>, string> = {
  auto: 'eq=gamma=1.12:saturation=1.08:contrast=1.03',
  warm: 'colorbalance=rs=0.05:rm=0.04:bs=-0.05:bm=-0.04,eq=saturation=1.08',
  cool: 'colorbalance=rs=-0.05:rm=-0.04:bs=0.05:bm=0.04,eq=saturation=1.05',
  vivid: 'eq=saturation=1.3:contrast=1.08',
  cinematic: 'colorbalance=rs=-0.04:bs=0.05:rh=0.05:bh=-0.05,eq=contrast=1.1:saturation=1.05',
  bw: 'hue=s=0,eq=contrast=1.1',
  shift: 'hue=h=18,eq=saturation=1.1',
  sepia: 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131',
};
const CLEANS = { sharpen: 'unsharp=5:5:0.8:5:5:0', denoise: 'hqdn3d=3:2:4:3' };
const DEBAND = 'deband=1thr=0.05:2thr=0.05:3thr=0.05:range=16:blur=0';
const LIGHTS = { brighter: 'eq=brightness=0.06:gamma=1.1', darker: 'eq=brightness=-0.06:gamma=0.92' };
const PUNCH = { small: 1.05, big: 1.1, huge: 1.15 };
const TILT_DEG = { small: 1.5, big: 3 };
const TEXTURES = {
  vignette: 'vignette=PI/5',
  grain: 'noise=alls=8:allf=t',
  film: 'noise=alls=8:allf=t,vignette=PI/5',
  glow: 'split[gl0][gl1];[gl1]gblur=sigma=18[gl2];[gl0][gl2]blend=all_mode=screen:all_opacity=0.15',
};
const BORDERS = { white: 'white', black: 'black', gold: '0xd4af37' };
// Turn by deg, after scaling up by cos + (long side / short side) * sin: the least that keeps the turned picture
// covering the whole frame, so no corner shows. Then cut back to W×H from the centre. Pure.
function tiltFilter(W: number, H: number, deg: number): string {
  const a = (deg * Math.PI) / 180;
  const s = Math.cos(a) + (Math.max(W, H) / Math.min(W, H)) * Math.sin(a);
  return `scale=${evenCeil(Math.round(W * s))}:${evenCeil(Math.round(H * s))},rotate=${a.toFixed(5)}:ow=iw:oh=ih:c=black,crop=${W}:${H}`;
}
function fxMoves(W: number, H: number, fx: Fx): string[] {
  return [
    fx.deband && DEBAND,
    fx.tilt && tiltFilter(W, H, TILT_DEG[fx.tilt]),
    fx.punch && `scale=${evenCeil(Math.round(W * PUNCH[fx.punch]))}:${evenCeil(Math.round(H * PUNCH[fx.punch]))},crop=${W}:${H}`,
  ].filter((x): x is string => !!x);
}
export function fxFilter(W: number, H: number, fx?: Fx, withMoves = true): { filter: string; outW: number; outH: number; filled: boolean } {
  if (!fx) return { filter: '', outW: W, outH: H, filled: false };
  const bar = evenFloor(H * 0.125);
  const parts = [
    ...(withMoves ? fxMoves(W, H, fx) : []),
    fx.grade && GRADES[fx.grade], fx.light && LIGHTS[fx.light], fx.clean && CLEANS[fx.clean], fx.texture && TEXTURES[fx.texture],
    fx.bars && `drawbox=x=0:y=0:w=iw:h=${bar}:color=black:t=fill,drawbox=x=0:y=ih-${bar}:w=iw:h=${bar}:color=black:t=fill`,
  ];
  let [outW, outH] = [W, H];
  const filled = !!fx.fill && W > H;
  if (filled) {
    outH = evenFloor((W * 16) / 9);
    parts.push(`split[fa][fb];[fa]scale=${W}:${outH}:force_original_aspect_ratio=increase,crop=${W}:${outH},boxblur=${Math.round(W / 24)}:4[fbg];[fb]scale=${W}:-2[ffg];[fbg][ffg]overlay=(W-w)/2:(H-h)/2`);
  }
  // Landscape: the mirror of fill, only for a tall picture. The height stays, so the hide strip and the lines keep
  // their place: not "filled".
  if (fx.landscape && H > W) {
    outW = evenFloor((H * 16) / 9);
    parts.push(`split[fa][fb];[fa]scale=${outW}:${H}:force_original_aspect_ratio=increase,crop=${outW}:${H},boxblur=${Math.round(H / 24)}:4[fbg];[fb]scale=-2:${H}[ffg];[fbg][ffg]overlay=(W-w)/2:(H-h)/2`);
  }
  if (fx.border) parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=${BORDERS[fx.border]}:t=${evenFloor(Math.min(outW, outH) * 0.02)}`);
  if (fx.fade) parts.push('fade=t=in:st=0:d=0.5');
  return { filter: parts.filter(Boolean).join(','), outW, outH, filled };
}
const DEFAULT_LOOK: Look = { style: 'outline', position: 'bottom' };

// The Chinese line stays, so the Khmer one sits next to its strip: just below it when MAX_LINES lines fit above the
// bottom margin, else just above it. One place for the whole part, so the line never jumps. ponytail: a line is taken
// as 1.5x the font size (Khmer stacks marks above and below); measure the font if it ever clips.
export function besidePos(W: number, H: number, picH: number, inset: number, size: number, look: Look): string {
  const strip = stripPx(picH, look.band!);
  const gap = Math.round(size * 0.3);
  const below = inset + strip.y + strip.bh + gap;
  const bottomY = H - Math.max(look.raised && H > W ? Math.round(H * RAISED_MARGIN_V) : 0, inset + marginV(picH));
  return below + MAX_LINES * size * 1.5 <= bottomY ? `{\\an8\\pos(${Math.round(W / 2)},${below})}` : `{\\an2\\pos(${Math.round(W / 2)},${inset + strip.y - gap})}`;
}

// Cues are already split (see splitIntoCues). Sizes are real pixels because PlayRes is the video's own size.
// BorderStyle 3 is libass's opaque box: it is filled with OutlineColour (black here) and Outline is its padding.
// picH: after a blur-fill the picture is picH tall, centred in the H-tall frame. The strip and the margins are
// measured on the picture, so the lines sit on the video, not on the blur. picH = H: no fill, unchanged. texts the
// user's own texts, drawn on top at their place; absent or empty = the file as before. look.overlay one more text, on
// screen the whole time, with {n} as the part number.
export function buildAss(cues: Cue[], W: number, H: number, look: Look = DEFAULT_LOOK, sizeH = H, picH = H, ownTexts: readonly TextOverlay[] = []): string {
  const texts = look.overlay ? [...ownTexts, { ...look.overlay, id: 0, start: 0, end: 36e6, text: look.overlay.text.replaceAll('{n}', String(look.part ?? 1)) }] : ownTexts;
  const inset = Math.round((H - picH) / 2);
  const size = textSizeFor(W, H, sizeH, look);
  const box = look.style === 'box';
  const tpl = box ? undefined : look.template;
  const t = templateStyle(tpl, size);
  const border = box ? `3,${t.outline},0` : `${t.borderStyle},${t.outline},${t.shadow}`;
  const align = look.position === 'top' ? 8 : 2;
  const mv = Math.max(look.raised && H > W && align === 2 ? Math.round(H * RAISED_MARGIN_V) : 0, inset + marginV(picH));
  const onStrip = (look.hide === 'blur' || look.hide === 'cover') && look.band;
  const strip = onStrip ? stripPx(picH, look.band!) : undefined;
  const half = (MAX_LINES * size * 1.5) / 2;
  const stripY = strip && Math.round(Math.min(Math.max(inset + strip.y + strip.bh / 2, half), H - half));
  const pos = strip ? `{\\an5\\pos(${Math.round(W / 2)},${stripY})}` : look.beside && look.band ? besidePos(W, H, picH, inset, size, look) : '';
  const halo = strip && look.glow && look.hide === 'blur' ? `${pos.slice(0, -1)}\\bord${Math.round(size * 0.35)}\\3c&H000000&\\3a&H70&\\1a&HFF&\\blur${Math.round(size * 0.2)}}` : '';
  // A template's extra layer (neon glow, rose rim) sits between the halo and the text. Its tags join the same single
  // leading block as \an5\pos, never a second block.
  const under = underLayer(tpl, size, t.outline);
  const extra = under ? `${pos ? pos.slice(0, -1) : '{'}${under}}` : '';
  const topY = inset + marginV(picH);
  const bottomY = H - Math.max(look.raised && H > W ? Math.round(H * RAISED_MARGIN_V) : 0, inset + marginV(picH));
  const styled = (s: LineStyle) => {
    const at = s.position === 'top' ? `\\an8\\pos(${Math.round(W / 2)},${topY})` : s.position === 'bottom' ? `\\an2\\pos(${Math.round(W / 2)},${bottomY})` : pos.slice(1, -1);
    const fs = s.size ? Math.round(size * LINE_SCALE[s.size]) : size;
    const sized = s.size ? `\\fs${fs}\\bord${templateStyle(tpl, fs).outline}` : '';
    const lift = strip && look.glow && look.hide === 'blur' ? `{${at}\\bord${Math.round(fs * 0.35)}\\3c&H000000&\\3a&H70&\\1a&HFF&\\blur${Math.round(fs * 0.2)}${s.size ? `\\fs${fs}` : ''}}` : '';
    const u = underLayer(tpl, fs, templateStyle(tpl, fs).outline);
    return { halo: lift, extra: u ? `{${at}${s.size ? `\\fs${fs}` : ''}${u}}` : '', main: `{${at}${sized}${s.colour ? `\\1c${LINE_COLOURS[s.colour]}` : ''}}`.replace('{}', '') };
  };
  const events = cues.map((c) => {
    // Braces would start an ASS override block, and outside one a backslash still makes \n \N (line break) and \h
    // (hard space): a translation that comes back with a literal "\n" must not break the line. Our own breaks are
    // real newlines and become \N after this.
    const text = assText(c.text);
    const at = `${assTime(c.startMs)},${assTime(c.endMs)},Default`;
    const own = c.style ? styled(c.style) : { halo, extra, main: pos };
    const layers = [own.halo, own.extra].filter(Boolean);
    return [...layers.map((tags, layer) => `Dialogue: ${layer},${at},${tags}${text}`), `Dialogue: ${layers.length},${at},${own.main}${text}`].join('\n');
  });
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Default,Kantumruy Pro,${size},${t.primary},${t.outlineColour},${t.back},${t.bold},${border},${align},${marginLR(W)},${marginLR(W)},${mv}
${textStyles(texts, size)}
[Events]
Format: Layer, Start, End, Style, Text
${[...events, ...textEvents(texts, W, H, size, look.language ?? 'km')].join('\n')}
`;
}

// Braces would start an ASS override block, and outside one a backslash still makes \n \N (line break) and \h (hard
// space): a translation that comes back with a literal "\n" must not break the line. Our own breaks are real newlines
// and become \N here.
const assText = (s: string) => s.replace(/[{}]/g, '').replace(/\\[nNh]/g, ' ').replace(/\\/g, ' ').replace(/ {2,}/g, ' ').replace(/\n/g, '\\N');

function textStyles(texts: readonly TextOverlay[], size: number): string {
  const edge = Math.max(2, Math.round(size * 0.1));
  const out = [];
  if (texts.some((x) => !x.box)) out.push(`Style: Text,Kantumruy Pro,${size},&H00FFFFFF,&H00000000,&H80000000,-1,1,${edge},1,5,0,0,0`);
  if (texts.some((x) => x.box)) out.push(`Style: Box,Kantumruy Pro,${size},&H00FFFFFF,&H50000000,&H50000000,-1,3,${Math.round(size * 0.3)},0,5,0,0,0`);
  return out.map((l) => `${l}\n`).join('');
}
function textEvents(texts: readonly TextOverlay[], W: number, H: number, size: number, lang: TargetLanguage): string[] {
  return texts.map((x) => {
    const fs = Math.round(size * OVERLAY_SCALE[x.size]);
    const max = Math.max(1, Math.floor((W * 0.88) / (fs * EM_PER_CLUSTER[lang])));
    const body = x.text.split('\n').flatMap((l) => wrapKhmer(l, max, false, lang)).join('\n');
    const pad = x.box ? Math.round(fs * 0.3) : Math.max(2, Math.round(fs * 0.1));
    return `Dialogue: 5,${assTime(x.start)},${assTime(x.end)},${x.box ? 'Box' : 'Text'},{\\an5\\pos(${Math.round(x.x * W)},${Math.round(x.y * H)})\\fs${fs}\\bord${pad}\\1c${TEXT_COLOURS[x.colour]}}${assText(body)}`;
  });
}

// The filters that drop the deleted pieces. The subtitles are drawn before them, on the uncut timeline, so each line
// leaves with its picture and voice. Single quotes keep ffmpeg's filter parser from splitting at the commas. ffmpeg's
// expression parser refuses a sum of 100 or more terms (ffmpeg 8.1 says "Cannot allocate memory"), and a full movie's
// pause trimming can make hundreds of cuts. So the cuts go in groups, one select per group: select only drops frames
// and leaves the timestamps alone, so each later select still tests the original t. Up to CUTS_PER_SELECT cuts the
// command is the same single select as before.
export const CUTS_PER_SELECT = 50;
const cutKeeps = (cuts: readonly Cut[]): string[] => {
  const keeps: string[] = [];
  for (let i = 0; i < cuts.length; i += CUTS_PER_SELECT) {
    keeps.push(`not(${cuts.slice(i, i + CUTS_PER_SELECT).map((c) => `between(t,${(c.start / 1000).toFixed(3)},${(c.end / 1000).toFixed(3)})`).join('+')})`);
  }
  return keeps;
};
export const cutVideo = (cuts: readonly Cut[]) => ({ select: cutKeeps(cuts).map((k) => `select='${k}'`).join(','), retime: 'setpts=N/FRAME_RATE/TB' });
export function cutFilters(cuts: readonly Cut[]): { video: string; audio: string } {
  const v = cutVideo(cuts);
  return { video: `${v.select},${v.retime}`, audio: `${cutKeeps(cuts).map((k) => `aselect='${k}'`).join(',')},asetpts=N/SR/TB` };
}

export function editFilters(cuts: readonly Cut[], speeds: readonly Speed[], lengthMs: number): { video: string; audio: string } | null {
  if (!speeds.length) return cuts.length ? cutFilters(cuts) : null;
  const segs = keptSegments(cuts, speeds, lengthMs);
  const sec = (ms: number) => (ms / 1000).toFixed(3);
  const range = (x: Speed) => `start=${sec(x.start)}${x.end < lengthMs ? `:end=${sec(x.end)}` : ''}`;
  const n = segs.length;
  const v = segs.map((x, i) => `[v${i}]trim=${range(x)},setpts=(PTS-STARTPTS)${x.speed === 1 ? '' : `/${x.speed}`}[w${i}]`);
  const a = segs.map((x, i) => `[a${i}]atrim=${range(x)},asetpts=PTS-STARTPTS${x.speed === 1 ? '' : `,${atempoChain(x.speed)}`}[b${i}]`);
  return {
    video: `split=${n}${segs.map((_, i) => `[v${i}]`).join('')};${v.join(';')};${segs.map((_, i) => `[w${i}]`).join('')}concat=n=${n}:v=1:a=0`,
    audio: `asplit=${n}${segs.map((_, i) => `[a${i}]`).join('')};${a.join(';')};${segs.map((_, i) => `[b${i}]`).join('')}concat=n=${n}:v=0:a=1`,
  };
}

export function atempoChain(speed: number): string {
  const steps: number[] = [];
  let left = speed;
  while (left > 2 + 1e-9) {
    steps.push(2);
    left /= 2;
  }
  while (left < 0.5 - 1e-9) {
    steps.push(0.5);
    left /= 0.5;
  }
  steps.push(Math.round(left * 1e6) / 1e6);
  return steps.map((x) => `atempo=${x}`).join(',');
}

export const assFilter = (assName: string) => `ass=${ffFilterPath(assName)}:fontsdir=${ffFilterPath(FONTS_DIR)}:shaping=complex`;

export const NO_SHAPING_MESSAGE = "this ffmpeg can't shape Khmer correctly: install an ffmpeg whose ass filter has the shaping option";
// Pure: does the text of `ffmpeg -h filter=ass` list the shaping option?
export const helpHasShaping = (help: string) => /^\s+shaping\s+<int>/m.test(help);
let shapingChecked: Promise<boolean> | undefined;
export function assCanShape(): Promise<boolean> {
  shapingChecked ??= (async () => {
    const out: string[] = [];
    try {
      await run('ffmpeg', ['-hide_banner', '-h', 'filter=ass'], { onStdoutLine: (l) => out.push(l) });
    } catch {
      return false;
    }
    return helpHasShaping(out.join('\n'));
  })();
  return shapingChecked;
}

export async function speedUp(videoIn: string, videoOut: string, speed: number, onProgress?: (done: number) => void): Promise<void> {
  const total = onProgress ? (await probeDuration(videoIn)) / speed : 0;
  await encodeVideo(videoOut, ['-i', videoIn, '-vf', `setpts=PTS/${speed}`, '-af', `atempo=${speed}`],
    { what: 'speed-up', quality: settings.burnQuality, audio: '160k', total, onProgress });
}

export async function fillCopy(videoIn: string, videoOut: string): Promise<void> {
  const { width, height } = await probeSize(videoIn);
  await encodeVideo(videoOut, ['-i', videoIn, '-vf', fxFilter(width, height, { fill: true }).filter],
    { what: 'fill', quality: settings.burnQuality, audio: 'copy' });
}

export const CUT_AUDIO_KBPS = '256k';

// On the Mac one burn keeps about half the cores busy (the filters run one after another per frame), so the part is
// burned as 3 time ranges at once and joined with the concat demuxer (-c copy). Input -ss/-to is frame-accurate while
// re-encoding, and -copyts keeps the movie's own clock, so the ASS cue times, the logo's t and the fade land where
// the single pass puts them. Measured (60 s, idle M5): 1.67x on the cinematic look, 1.22x on the light auto look.
// Single pass: off the Mac (Windows keeps today's burn), any cut or speed change (cutVideo's retime restarts at 0 in
// every chunk), and parts under 60 s (start-up cost eats the gain).
export const BURN_CHUNKS = 3;
export const MIN_CHUNKED_SEC = 60;
// OutFps: the burn's output rate (30 under frameCap, else the source's). Each join sits a quarter frame before a
// frame of that grid. Off the grid, fps=30 on a 60 fps source picked the odd source frames for the rest of the chunk
// where the single pass picks the even ones (measured: 25 dB against the single pass after a join at 114.244 s).
// ponytail: a constant-rate grid from 0; a variable-rate source could still land a join between frames. Upgrade:
// probe pts.
export function chunkPlan(durSec: number, outFps: number, edit: PartEdit | null | undefined, platform: NodeJS.Platform = process.platform): { ranges: [number, number][] } | { single: string } {
  if (platform !== 'darwin') return { single: 'not a Mac' };
  if (edit?.cuts?.length || edit?.speeds?.length) return { single: 'the part has cuts or speed changes' };
  if (!(durSec >= MIN_CHUNKED_SEC)) return { single: `the part is under ${MIN_CHUNKED_SEC} s` };
  if (!(outFps > 0)) return { single: 'the frame rate is unknown' };
  const join = (i: number) => (Math.round(((durSec * i) / BURN_CHUNKS) * outFps) - 0.25) / outFps;
  return { ranges: Array.from({ length: BURN_CHUNKS }, (_, i) => [i === 0 ? 0 : join(i), i === BURN_CHUNKS - 1 ? durSec : join(i + 1)]) };
}

// One chunk's arguments: -ss/-copyts before the movie's -i (the first -i), -to at the end (an output option), and no
// sound (-map 0:a? dropped; the join adds the input's audio once). -to on the output compares the movie's timestamps;
// on the input it counts from the first decoded frame, so a boundary between two frames doubled one at the join
// (measured: 611 of 610 frames). last: no -to, so the final frame is never cut off by rounding.
export function chunkArgs(args: string[], ss: number, to: number, last: boolean): string[] {
  const i = args.indexOf('-i');
  const out = [...args.slice(0, i), '-ss', ss.toFixed(3), '-copyts', ...args.slice(i), ...(last ? [] : ['-to', to.toFixed(3)])];
  const a = out.indexOf('0:a?');
  if (a > 0 && out[a - 1] === '-map') out.splice(a - 1, 2);
  return out;
}

// Burns the chunks at once, then joins them with the input's audio stream-copied. false (chunk files removed, nothing
// written to `output`) when any step fails: the caller then burns in one pass. onProgress: the chunks' seconds
// summed, never falling. -progress out_time counts from each chunk's own start, even with -copyts (measured), so no
// offset.
export async function burnInChunks(input: string, args: string[], output: string, ranges: [number, number][], opts: { cwd: string; onProgress?: (done: number) => void }, encode = encodeVideo): Promise<boolean> {
  const base = path.basename(output).replace(/\.mp4$/i, '');
  const files = ranges.map((_, i) => `${base}.chunk${i}.mp4`);
  const list = `${base}.chunks.txt`;
  const total = ranges[ranges.length - 1]![1] - ranges[0]![0];
  const done = ranges.map(() => 0);
  let shown = 0;
  const report = () => {
    const now = Math.min(1, done.reduce((s, d) => s + d, 0) / total);
    if (now > shown) opts.onProgress?.((shown = now));
  };
  const clean = () => [...files, list].forEach((f) => fs.rmSync(path.join(opts.cwd, f), { force: true }));
  try {
    const results = await Promise.allSettled(ranges.map(([ss, to], i) => {
      const len = to - ss;
      return encode(files[i]!, chunkArgs(args, ss, to, i === ranges.length - 1), {
        what: `burn chunk ${i + 1}`, quality: settings.burnQuality, audio: 'none', total: len, cwd: opts.cwd,
        onProgress: opts.onProgress ? (p) => { done[i] = p * len; report(); } : undefined,
      });
    }));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    fs.writeFileSync(path.join(opts.cwd, list), files.map((f) => `file '${f}'\n`).join(''));
    const part = `${output}.part.mp4`;
    const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', input, '-map', '0:v', '-map', '1:a?', '-c', 'copy', '-movflags', '+faststart', part], { cwd: opts.cwd });
    if (code !== 0) {
      fs.rmSync(path.resolve(opts.cwd, part), { force: true });
      throw new Error(`ffmpeg chunk join failed (exit ${code}): ${stderrTail.slice(-3).join(' | ')}`);
    }
    await swapFile(path.resolve(opts.cwd, part), path.resolve(opts.cwd, output));
    opts.onProgress?.(1);
    return true;
  } catch (e) {
    console.error(`burn: chunked burn failed (${e instanceof Error ? e.message : e}); burning in one pass`);
    return false;
  } finally {
    clean();
  }
}

export async function burn(videoIn: string, srtFile: string, videoOut: string, look: Look = DEFAULT_LOOK, edit?: PartEdit | null, onProgress?: (done: number) => void): Promise<{ cues: number }> {
  const input = path.resolve(videoIn);
  const output = path.resolve(videoOut);
  const { width: inW, height: inH } = await probeSize(input);
  const fps = await probeFps(input);
  const cap = frameCap(fps, look.keep60);
  const pic = pictureFilter(inW, inH, look);
  const up = upscale(pic.outW, pic.outH);
  const hidden = { ...pic, sizeH: Math.round(pic.sizeH * up.k), picH: Math.round(pic.picH * up.k) };
  const [W, H] = [up.W, up.H];
  const srtText = fs.readFileSync(srtFile, 'utf8');
  const parsed = edit ? editedCues(srtText, edit) : parseSrt(srtText);
  // The user's rule: never Thai in a translation. The last guard before a subtitle is burned in. numbered as in the
  // SRT (the edit's hidden lines are skipped, not renumbered); captions off burns no line.
  const srtLines = readCues(srtText, '');
  const edits = edit && !isStale(edit, srtLines.length) ? edit : null;
  const thai = (look.language ?? 'km') === 'km' && edits?.captions !== false
    ? srtLines.filter((c) => c.km && !edits?.lines[String(c.n)]?.hidden && THAI.test(c.km)).map((c) => c.n)
    : [];
  if (thai.length > 0) throw new Error(`${srtFile}: line${thai.length === 1 ? '' : 's'} ${thai.join(', ')} ${thai.length === 1 ? 'has' : 'have'} Thai or Chinese letters; fix ${thai.length === 1 ? 'it' : 'them'} in Khmer first`);
  const lang = look.language ?? 'km';
  const timed = look.hold ? holdForReading(untangle(parsed), lang) : untangle(parsed);
  const cues = timed.flatMap((c) => splitIntoCues(c, W, H, hidden.sizeH, look.balanced, lang, look));
  // The editor may turn captions off or hide every line; only a part without an edit list must have cues.
  if (cues.length === 0 && !edit) throw new Error(`${srtFile} has no subtitle cues; refusing to write a video without subtitles`);

  fs.mkdirSync(path.dirname(output), { recursive: true });
  const assName = path.basename(output).replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.mp4$/i, '') + '.ass';
  fs.writeFileSync(path.join(path.dirname(output), assName), buildAss(cues, W, H, look, hidden.sizeH, hidden.picH, edit?.texts ?? []));
  if (!(await assCanShape())) throw new Error(NO_SHAPING_MESSAGE);

  const cuts = edit?.cuts ?? [];
  const speeds = edit?.speeds ?? [];
  const lengthMs = cuts.length || speeds.length || look.logo ? edit?.length ?? Math.round((await probeDuration(input)) * 1000) : 0;
  const cut = editFilters(cuts, speeds, lengthMs);
  const early = cuts.length && !speeds.length ? cutVideo(cuts) : null;
  const chain = early ? [cap, early.select, hidden.filter, up.filter, assFilter(assName), early.retime] : [cap, hidden.filter, up.filter, assFilter(assName), cut?.video];
  const total = onProgress ? (lengthMs ? lengthAfterEdits(lengthMs, cuts, speeds) / 1000 : await probeDuration(input)) : 0;
  const args = [
    '-i', input,
    ...videoFilterArgs(chain.filter(Boolean).join(','), W, H, look, LOGO_FILE, look.logo ? lengthAfterEdits(lengthMs, cuts, speeds) / 1000 : 0),
    ...(cut ? ['-af', cut.audio] : []),
  ];
  const cwd = path.dirname(output);
  const plan = process.platform === 'darwin' ? chunkPlan(await probeVideoDuration(input), cap ? MAX_FPS : fps, edit) : null;
  if (plan && 'single' in plan) console.error(`burn: one pass, ${plan.single}`);
  if (plan && 'ranges' in plan && (await burnInChunks(input, args, output, plan.ranges, { cwd, onProgress }))) return { cues: cues.length };
  await encodeVideo(output, args, { what: 'burn', quality: settings.burnQuality, audio: cut ? CUT_AUDIO_KBPS : 'copy', total, onProgress, cwd });
  return { cues: cues.length };
}

const SAMPLE_KM = 'សួស្តី! តើអ្នកសុខសប្បាយជាទេ? ខ្ញុំបានរង់ចាំអ្នកយូរណាស់ហើយ។';
const SAMPLE_EN = 'Hello! How are you? I have been waiting for you for a very long time.';

export async function previewFrame(videoIn: string, outJpg: string, atSec: number, fullLook: Look, withText = true): Promise<number> {
  const { fade: _fade, ...fx } = fullLook.fx ?? {};
  const look: Look = { ...fullLook, fx: Object.keys(fx).length ? fx : undefined };
  const input = path.resolve(videoIn);
  const output = path.resolve(outJpg);
  const { width: inW, height: inH } = await probeSize(input);
  const hidden = pictureFilter(inW, inH, look);
  const [W, H] = [hidden.outW, hidden.outH];
  const lang = look.language ?? 'km';
  const text = wrapKhmer(lang === 'en' ? SAMPLE_EN : SAMPLE_KM, maxClustersFor(W, H, hidden.sizeH, lang, look), look.balanced, lang).slice(0, MAX_LINES).join('\n');
  const dir = path.dirname(output);
  const assName = path.basename(output).replace(/\.jpg$/i, '') + '.ass';
  if (withText && !(await assCanShape())) throw new Error(NO_SHAPING_MESSAGE);
  if (withText) fs.writeFileSync(path.join(dir, assName), buildAss([{ startMs: 0, endMs: 36e6, text }], W, H, look, hidden.sizeH, hidden.picH));
  const chain = withText ? `${hidden.filter ? `${hidden.filter},` : ''}${assFilter(assName)}` : hidden.filter || 'null';
  const part = `${output}.part.jpg`;
  const { code, stderrTail } = await run(
    'ffmpeg',
    ['-y', '-v', 'error', '-ss', atSec.toFixed(2), '-i', input, ...videoFilterArgs(chain, W, H, look), '-an', '-frames:v', '1', '-q:v', '3', part],
    { cwd: dir },
  );
  if (code !== 0 || !fs.existsSync(part)) {
    fs.rmSync(part, { force: true });
    throw new Error(`ffmpeg preview failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, output);
  return hidden.picH / H;
}

export const SAMPLE_LOOKS = ['classic', 'darkBox', ...TEMPLATE_IDS] as const;
export type SampleLook = (typeof SAMPLE_LOOKS)[number];
const SAMPLE_TILE = { W: 360, H: 120, sizeH: 1000 };

// The ASS of one tile: the sample line burned with the real buildAss, bottom centre. Pure.
export function sampleAss(id: SampleLook, lang: TargetLanguage): string {
  const look: Look = { style: id === 'darkBox' ? 'box' : 'outline', position: 'bottom', ...(id !== 'classic' && id !== 'darkBox' ? { template: id } : {}), ...(lang === 'en' ? { language: 'en' as const } : {}) };
  const { W, H, sizeH } = SAMPLE_TILE;
  return buildAss([{ startMs: 0, endMs: 36e6, text: lang === 'en' ? 'Hello! I am here' : 'សួស្តី! ខ្ញុំនៅទីនេះ' }], W, H, look, sizeH);
}

export async function sampleFrame(ass: string, outJpg: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tplsample-'));
  try {
    if (!(await assCanShape())) throw new Error(NO_SHAPING_MESSAGE);
    fs.writeFileSync(path.join(dir, 's.ass'), ass);
    const { W, H } = SAMPLE_TILE;
    fs.mkdirSync(path.dirname(outJpg), { recursive: true });
    const part = `${outJpg}.${process.pid}.part.jpg`;
    const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=0x6b7280:s=${W}x${H}:d=1:r=1`, '-vf', `drawbox=x=0:y=${H / 2}:w=${W}:h=${H / 2}:color=0xe5e7eb:t=fill,${assFilter('s.ass')}`, '-frames:v', '1', '-q:v', '3', part], { cwd: dir });
    if (code !== 0 || !fs.existsSync(part)) {
      fs.rmSync(part, { force: true });
      throw new Error(`ffmpeg sample failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
    }
    await swapFile(part, outJpg);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function plainFrame(videoIn: string, outJpg: string, atSec: number): Promise<void> {
  const output = path.resolve(outJpg);
  const part = `${output}.part.jpg`;
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-ss', atSec.toFixed(2), '-i', path.resolve(videoIn), '-frames:v', '1', '-q:v', '3', part]);
  if (code !== 0 || !fs.existsSync(part)) {
    fs.rmSync(part, { force: true });
    throw new Error(`ffmpeg preview failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, output);
}

// With Khmer subtitles off: only hide the strip (one encode, audio copied). Nothing to hide = caller copies. also the
// logo (as burn draws it), and a plain copy when there is nothing to change on the picture (an effect with nothing to
// do on this frame used to fail the part with "nothing to hide"). The upscale alone is not a reason to encode: the
// old copy branch never upscaled either.
export async function hideOnly(videoIn: string, videoOut: string, look: Pick<Look, 'crop' | 'flip' | 'fx' | 'hide' | 'band' | 'cover' | 'blurStrength' | 'keep60' | 'logo'>, onProgress?: (done: number) => void, logoFile = LOGO_FILE): Promise<void> {
  const { width, height } = await probeSize(videoIn);
  const cap = frameCap(await probeFps(videoIn), look.keep60);
  const { filter, outW, outH } = pictureFilter(width, height, look);
  fs.mkdirSync(path.dirname(videoOut), { recursive: true });
  const part = `${videoOut}.part.mp4`;
  if (!cap && !filter && !look.logo && (await fitsCap(videoIn))) { // Never ship an uncapped picture
    fs.copyFileSync(videoIn, part);
    return swapFile(part, videoOut);
  }
  const total = onProgress || look.logo ? await probeDuration(videoIn) : 0;
  const up = upscale(outW, outH);
  const chain = [cap, filter, up.filter].filter(Boolean).join(',') || 'null';
  await encodeVideo(videoOut, ['-i', videoIn, ...videoFilterArgs(chain, up.W, up.H, look, logoFile, look.logo ? total : 0)],
    { what: 'hide', quality: settings.burnQuality, audio: 'copy', total, onProgress });
}
