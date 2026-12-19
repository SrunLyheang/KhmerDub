import fs from 'node:fs';
import path from 'node:path';
import { MUSIC_DIR } from '../core/config.js';
import { run } from '../core/proc.js';
import { loadDownloaded } from './fetchMusic.js';
import { swapFile } from '../core/atomic.js';

// Optional extra track (options.audio.music): the user's own royalty-free file from app/music/, laid under the dub
// (voice + the film's own music) and dipped whenever the Khmer voice speaks. One ffmpeg pass; the picture is copied.
// Tuned by ear, like backgroundVolume. The ducking key's gaps sit near -30 dB, so the threshold is above that.
export const DUCK = { threshold: 0.05, ratio: 8, attack: 20, release: 400 };
export const FADE_OUT_SEC = 2;

// The film's own background (bg.m4a, separated by pyVideoTrans) laid under the dub as a "bed": full `level` only in
// gaps of BED_GAP_SEC or more in both voices, × BED_DIP elsewhere; the dip starts BED_DOWN_SEC before speech and the
// rise takes BED_UP_SEC, so lines never start over full music and the music never jumps. Tuned by ear, like DUCK.
export const BED_GAP_SEC = 1.5;
export const BED_DIP = 0.18;
export const BED_DOWN_SEC = 0.3;
export const BED_UP_SEC = 0.8;
export interface Span { start: number; end: number }
export interface Bed { file: string; speech: Span[]; level: number }

// Pure: the union of speech lists, sorted; overlapping and touching stretches become one.
export function mergeSpeech(...lists: readonly (readonly Span[])[]): Span[] {
  const all = lists.flat().filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

// Pure: the bed's ffmpeg chain (after its input is resampled): a volume envelope, then silence to the part's length
// (apad, never looped, so the film's opening music never comes back at the end). Speech closer than BED_GAP_SEC to
// the next speech or to either end of the part stays dipped across the gap. Each dipped window is a trapezoid;
// windows sit at least BED_GAP_SEC apart and the two ramps take less, so they never overlap and their sum is the dip
// amount. ponytail: the whole envelope is one expression on the command line (~60 chars per window); a 2-hour single
// part could pass Windows' 32k command-line limit. Move it to a filter script file if that ever happens.
export function bedWindows(speech: readonly Span[], lengthSec: number): Span[] {
  const windows: Span[] = [];
  for (const s of mergeSpeech(speech)) {
    const last = windows[windows.length - 1];
    if (last && s.start - last.end < BED_GAP_SEC) last.end = s.end;
    else windows.push({ start: s.start < BED_GAP_SEC ? 0 : s.start, end: s.end });
  }
  const tail = windows[windows.length - 1];
  if (tail && lengthSec - tail.end < BED_GAP_SEC) tail.end = Math.max(tail.end, lengthSec);
  return windows;
}

export function bedFilter(speech: readonly Span[], lengthSec: number, level: number): string {
  const windows = bedWindows(speech, lengthSec);
  const pad = `apad=whole_dur=${lengthSec.toFixed(3)}`;
  if (!windows.length) return `volume=${level},${pad}`;
  const f = (n: number) => n.toFixed(3);
  const since = (at: number) => (at < 0 ? `t+${f(-at)}` : `t-${f(at)}`);
  const dips = windows.map((w) => `clip((${since(w.start - BED_DOWN_SEC)})/${BED_DOWN_SEC},0,1)*clip((${f(w.end + BED_UP_SEC)}-t)/${BED_UP_SEC},0,1)`);
  return `volume='${level}*(1-${(1 - BED_DIP).toFixed(2)}*(${dips.join('+')}))':eval=frame,${pad}`;
}

const bedChain = (index: number, bed: Bed, durationSec: number, fmt: string) => `[${index}:a]${fmt},${bedFilter(bed.speech, durationSec, bed.level)}[bed]`;
const mixAll = (buses: string[]) => `[dub]${buses.join('')}amix=inputs=${buses.length + 1}:duration=first:normalize=0[a]`;

export const MUSIC_EXTENSIONS = ['.mp3', '.m4a', '.wav', '.aac', '.ogg'];

// A plain file name inside app/music/ with an allowed extension. Checked when options are validated, so a job can
// never read outside the folder.
export function isMusicName(name: string): boolean {
  return !/[/\\]/.test(name) && !name.startsWith('.') && MUSIC_EXTENSIONS.includes(path.extname(name).toLowerCase());
}

export function listMusic(dir = MUSIC_DIR): string[] {
  try {
    return fs.readdirSync(dir).filter(isMusicName).sort();
  } catch {
    return [];
  }
}

export function musicLabels(dir = MUSIC_DIR): { free: string[]; popular: string[] } {
  const files = listMusic(dir);
  const downloadedHere = () => Object.keys(loadDownloaded(dir)).filter((n) => files.includes(n));
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'tracks.json'), 'utf8'));
    const pick = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string' && files.includes(n)) : []);
    return { free: [...new Set([...pick(j.free), ...downloadedHere()])], popular: pick(j.popular) };
  } catch {
    return { free: downloadedHere(), popular: [] };
  }
}

// Pure, so it is testable without ffmpeg. Inputs: 0 = the dub, 1 = the track, 2 = the ducking key (the voice).
// `onceSec` (the track's length) = the track plays once, not looped: it fades out at its own end (or the part's, if
// that comes first) and is silent after it (apad), so the ducking and the mix are unchanged. `bed` (input 3) is mixed
// in with the dub and the track in the same pass.
export function musicFilter(volume: number, durationSec: number, sampleRate: number, layout = 'stereo', onceSec?: number, bed?: Bed): string {
  const end = onceSec === undefined ? durationSec : Math.min(onceSec, durationSec);
  const fadeStart = Math.max(0, end - FADE_OUT_SEC).toFixed(3);
  const fmt = `aresample=${sampleRate},aformat=channel_layouts=${layout}`;
  const pad = onceSec === undefined ? '' : `,apad=whole_dur=${durationSec.toFixed(3)}`;
  return [
    `[1:a]volume=${volume},${fmt},afade=t=out:st=${fadeStart}:d=${FADE_OUT_SEC}${pad}[m]`,
    `[2:a]${fmt}[key]`,
    `[m][key]sidechaincompress=threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attack}:release=${DUCK.release}[duck]`,
    `[0:a]${fmt}[dub]`,
    ...(bed ? [bedChain(3, bed, durationSec, fmt)] : []),
    mixAll(bed ? ['[duck]', '[bed]'] : ['[duck]']),
  ].join(';');
}

// A part with the bed and no added music. Inputs: 0 = the dub, 1 = the bed.
export function bedOnlyFilter(bed: Bed, durationSec: number, sampleRate: number, layout = 'stereo'): string {
  const fmt = `aresample=${sampleRate},aformat=channel_layouts=${layout}`;
  return [`[0:a]${fmt}[dub]`, bedChain(1, bed, durationSec, fmt), mixAll(['[bed]'])].join(';');
}

async function probe(file: string, args: string[]): Promise<string[]> {
  const out: string[] = [];
  const { code } = await run('ffprobe', ['-v', 'error', ...args, '-of', 'csv=p=0', file], { onStdoutLine: (l) => out.push(l.trim()) });
  if (code !== 0) throw new Error(`music: ffprobe failed on ${file}`);
  return out;
}

const mtime = (f: string) => fs.statSync(f).mtimeMs;

async function dubInfo(dubbed: string): Promise<{ sampleRate: number; layout: string; duration: number }> {
  const [rate, channels] = (await probe(dubbed, ['-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,channels']))[0]?.split(',') ?? [];
  const sampleRate = Number(rate);
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error(`music: no audio sample rate in ${dubbed}`);
  const duration = Number((await probe(dubbed, ['-show_entries', 'format=duration']))[0]);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`music: no duration in ${dubbed}`);
  return { sampleRate, layout: Number(channels) === 1 ? 'mono' : 'stereo', duration };
}

export type MixKind = 'video' | 'sound';
const mixOut = (dubbed: string, kind: MixKind) => dubbed.replace(/\.mp4$/i, '') + (kind === 'sound' ? '.music.m4a' : '.music.mp4');
const partOf = (out: string) => `${out}.part${out.endsWith('.m4a') ? '.m4a' : '.mp4'}`;
const pictureOf = (out: string) => (out.endsWith('.m4a') ? [] : ['-map', '0:v:0', '-c:v', 'copy']);

// The temp join's name: ".part" so findDubbed / rawDubbed never take a leftover one for the part's dubbed video.
export const withSoundFile = (video: string) => video.replace(/\.mp4$/i, '') + '.sound.part.mp4';

export async function muxSound(video: string, sound: string, out: string): Promise<string> {
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', video, '-i', sound, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', '+faststart', out]);
  if (code !== 0) {
    fs.rmSync(out, { force: true });
    throw new Error(`music: joining the picture and the sound failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  return out;
}

// Writes "<name>.music.mp4" next to `dubbed` and returns its path. `voiceFile` is the ducking key (km.m4a: the Khmer
// voice with gaps). A file already there is reused only when it is newer than all three inputs and its
// "<name>.music.json" matches this call (a changed track, volume, loop or key remixes). loop false = the track plays
// once (sound.json); true is the line it always was. `bed` = the film's own background, dipped under both voices,
// mixed in the same pass (one encode).
export async function addMusic(dubbed: string, musicFile: string, volume: number, voiceFile: string, musicDir = MUSIC_DIR, kind: MixKind = 'video', loop = true, bed?: Bed): Promise<string> {
  const track = path.join(musicDir, musicFile);
  if (!isMusicName(musicFile) || !fs.existsSync(track)) throw new Error(`music: ${musicFile} is not in app/music/`);
  const out = mixOut(dubbed, kind);
  const stamp = `${out.replace(/\.mp4$/i, '')}.json`;
  const want = JSON.stringify({ track: musicFile, volume, voiceFile, ...(loop ? {} : { loop: false }), ...(bed ? { bed } : {}) });
  if (fs.existsSync(out) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want && [dubbed, track, voiceFile, ...(bed ? [bed.file] : [])].every((f) => mtime(out) >= mtime(f))) return out;

  const { sampleRate, layout, duration } = await dubInfo(dubbed);
  const once = loop ? undefined : Number((await probe(track, ['-show_entries', 'format=duration']))[0]);
  if (once !== undefined && (!Number.isFinite(once) || once <= 0)) throw new Error(`music: no duration in ${musicFile}`);

  const part = partOf(out);
  const { code, stderrTail } = await run('ffmpeg', musicArgs(dubbed, track, voiceFile, musicFilter(volume, duration, sampleRate, layout, once, bed), loop, [
    ...(bed ? ['-i', bed.file] : []),
    ...pictureOf(out), '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-t', String(duration), '-movflags', '+faststart', part,
  ]));
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`music: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
  fs.writeFileSync(stamp, want);
  return path.resolve(out);
}

// AddMusic's ffmpeg line, pure so a test pins it: looped (-stream_loop -1, as always) or once.
export function musicArgs(dubbed: string, track: string, voiceFile: string, filter: string, loop: boolean, tail: string[]): string[] {
  return ['-y', '-nostats', '-hide_banner', '-i', dubbed, ...(loop ? ['-stream_loop', '-1'] : []), '-i', track, '-i', voiceFile, '-filter_complex', filter, ...tail];
}

export async function voiceOnlyCopy(video: string, voice: string, out: string): Promise<void> {
  if (!fs.existsSync(voice)) throw new Error('this part has no music-free voice track; run the part again');
  const part = `${out}.part.mp4`;
  const { code, stderrTail } = await run('ffmpeg', [
    '-y', '-nostats', '-hide_banner', '-i', video, '-i', voice, '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy', '-af', 'apad', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', part,
  ]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`music: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
}

export async function filterVoice(voice: string, filter: string, out: string): Promise<void> {
  if (!fs.existsSync(voice)) throw new Error('This part has no music-free voice track; render it again');
  const part = `${out}.part.m4a`;
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-nostats', '-hide_banner', '-i', voice, '-af', filter, '-c:a', 'aac', '-b:a', '192k', part]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`voice: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
}

export function freeTracks(dir = MUSIC_DIR): string[] {
  const { free } = musicLabels(dir);
  return listMusic(dir).filter((f) => free.includes(f) || /no copyright/i.test(f));
}

export const CROSSFADE_SEC = 2;

// One music bus from several tracks, each playing during its section. Inputs: 0 = the dub, 1.n = the sections' tracks
// (looped), n+1 = the ducking key. Neighbouring sections overlap by CROSSFADE_SEC, centred on the boundary (which
// sits in a gap between lines), one fading out while the next fades in. The bus then goes through the same volume,
// ducking, end fade and mix as a single track (musicFilter). `bed` is input n+2.
export function sceneMusicFilter(sections: { start: number; end: number }[], volume: number, durationSec: number, sampleRate: number, layout = 'stereo', bed?: Bed): string {
  const fmt = `aresample=${sampleRate},aformat=channel_layouts=${layout}`;
  const n = sections.length;
  const parts = sections.map((s, i) => {
    const a = i === 0 ? 0 : Math.max(0, s.start - CROSSFADE_SEC / 2);
    const b = i === n - 1 ? durationSec : Math.min(durationSec, s.end + CROSSFADE_SEC / 2);
    const len = Math.max(0.1, b - a);
    const d = Math.min(CROSSFADE_SEC, len / 2).toFixed(3);
    const fades = [i > 0 ? `afade=t=in:st=0:d=${d}` : '', i < n - 1 ? `afade=t=out:st=${(len - Number(d)).toFixed(3)}:d=${d}` : ''].filter(Boolean);
    const ms = Math.round(a * 1000);
    return `[${i + 1}:a]atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS,${fmt}${fades.map((f) => `,${f}`).join('')},adelay=${ms}:all=1[s${i}]`;
  });
  const bus = n === 1 ? '[s0]anull[bus]' : `${sections.map((_, i) => `[s${i}]`).join('')}amix=inputs=${n}:duration=longest:normalize=0[bus]`;
  const fadeStart = Math.max(0, durationSec - FADE_OUT_SEC).toFixed(3);
  return [
    ...parts,
    bus,
    `[bus]volume=${volume},afade=t=out:st=${fadeStart}:d=${FADE_OUT_SEC}[m]`,
    `[${n + 1}:a]${fmt}[key]`,
    `[m][key]sidechaincompress=threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attack}:release=${DUCK.release}[duck]`,
    `[0:a]${fmt}[dub]`,
    ...(bed ? [bedChain(n + 2, bed, durationSec, fmt)] : []),
    mixAll(bed ? ['[duck]', '[bed]'] : ['[duck]']),
  ].join(';');
}

export async function addSceneMusic(dubbed: string, sections: { file: string; start: number; end: number }[], volume: number, voiceFile: string, musicDir = MUSIC_DIR, kind: MixKind = 'video', bed?: Bed): Promise<string> {
  if (!sections.length) throw new Error('music: the plan has no sections');
  const tracks = sections.map((s) => {
    const t = path.join(musicDir, s.file);
    if (!isMusicName(s.file) || !fs.existsSync(t)) throw new Error(`music: ${s.file} is not in app/music/`);
    return t;
  });
  const out = mixOut(dubbed, kind);
  const stamp = `${out.replace(/\.mp4$/i, '')}.json`;
  const want = JSON.stringify({ sections: sections.map((s) => [s.file, s.start, s.end]), volume, voiceFile, ...(bed ? { bed } : {}) });
  if (fs.existsSync(out) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want && [dubbed, voiceFile, ...tracks, ...(bed ? [bed.file] : [])].every((f) => mtime(out) >= mtime(f))) return out;

  const { sampleRate, layout, duration } = await dubInfo(dubbed);

  const part = partOf(out);
  const { code, stderrTail } = await run('ffmpeg', [
    '-y', '-nostats', '-hide_banner',
    '-i', dubbed, ...tracks.flatMap((t) => ['-stream_loop', '-1', '-i', t]), '-i', voiceFile, ...(bed ? ['-i', bed.file] : []),
    '-filter_complex', sceneMusicFilter(sections, volume, duration, sampleRate, layout, bed),
    ...pictureOf(out), '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-t', String(duration), '-movflags', '+faststart', part,
  ]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`music: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
  fs.writeFileSync(stamp, want);
  return path.resolve(out);
}

export async function addBed(dubbed: string, bed: Bed, kind: MixKind = 'video'): Promise<string> {
  const out = mixOut(dubbed, kind);
  const stamp = `${out.replace(/\.mp4$/i, '')}.json`;
  const want = JSON.stringify({ bed });
  if (fs.existsSync(out) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want && [dubbed, bed.file].every((f) => mtime(out) >= mtime(f))) return out;

  const { sampleRate, layout, duration } = await dubInfo(dubbed);
  const part = partOf(out);
  const { code, stderrTail } = await run('ffmpeg', [
    '-y', '-nostats', '-hide_banner', '-i', dubbed, '-i', bed.file, '-filter_complex', bedOnlyFilter(bed, duration, sampleRate, layout),
    ...pictureOf(out), '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-t', String(duration), '-movflags', '+faststart', part,
  ]);
  if (code !== 0) {
    fs.rmSync(part, { force: true });
    throw new Error(`background: ffmpeg failed (exit ${code}): ${stderrTail.slice(-5).join(' | ')}`);
  }
  await swapFile(part, out);
  fs.writeFileSync(stamp, want);
  return path.resolve(out);
}
