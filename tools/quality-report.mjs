import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyse, cutsFrom, parseSrt, run, speechFromSilences } from './sync-report.mjs';
import { ffFilterPath } from '../app/src/media/ffpath.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS_DIR = path.join(ROOT, 'fonts');

export const TARGETS = {
  lufsLow: -18, lufsHigh: -11,
  truePeakMax: -1.0,
  liftMin: 6,
  liftMax: 30,
  cpsMax: 17,
  minCueSec: 0.8,
  maxLines: 2,
  safe: 0.05,
  vertUiTop: 0.80,
};

const graphemes = new Intl.Segmenter('km', { granularity: 'grapheme' });
const clusters = (s) => [...graphemes.segment(s.replace(/\s+/g, ''))].length;
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round = (x, d = 1) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

export function parseEbur128(stderr) {
  const frames = [...stderr.matchAll(/t:\s*([\d.]+)\s+TARGET:.*?M:\s*(-?[\d.]+)/g)].map((m) => ({ t: Number(m[1]), M: Number(m[2]) }));
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const num = (re) => { const m = re.exec(summary); return m ? Number(m[1]) : null; };
  return { integrated: num(/I:\s*(-?[\d.]+) LUFS/), lra: num(/LRA:\s*(-?[\d.]+) LU/), truePeak: num(/Peak:\s*(-?[\d.]+|-inf) dBFS/), frames };
}

// The Khmer voice against the music: the median momentary loudness of windows that lie wholly inside a subtitle line
// (the dub plays then) against windows wholly inside a pause of at least 1 s (music and effects only). The dub starts
// at its line's start (pyVideoTrans _rate.py), so km.srt says when the voice plays. Silence counts as -70 LUFS.
export function voiceLift(frames, cues, win = 0.4) {
  const inCue = (a, b) => cues.some((c) => a >= c.start && b <= c.end);
  const gaps = [];
  for (let i = 0; i + 1 < cues.length; i++) if (cues[i + 1].start - cues[i].end >= 1) gaps.push([cues[i].end + 0.2, cues[i + 1].start - 0.2]);
  const inGap = (a, b) => gaps.some(([g0, g1]) => a >= g0 && b <= g1);
  const voice = [], gap = [];
  for (const f of frames) {
    const [a, b] = [f.t - win, f.t];
    const m = Math.max(-70, f.M);
    if (inCue(a, b)) voice.push(m);
    else if (inGap(a, b)) gap.push(m);
  }
  const v = median(voice), g = median(gap);
  return { voiceLufs: v, gapLufs: g, liftDb: v === null || g === null ? null : v - g, voiceWindows: voice.length, gapWindows: gap.length };
}

const HOT = Math.round(32768 * 10 ** (-1 / 20));
export function clipCounter() {
  let clipped = 0, hot = 0, total = 0, odd = null;
  return {
    push(chunk) {
      let buf = odd ? Buffer.concat([odd, chunk]) : chunk;
      odd = buf.length % 2 ? buf.subarray(buf.length - 1) : null;
      if (odd) buf = buf.subarray(0, buf.length - 1);
      for (let i = 0; i < buf.length; i += 2) { const s = buf.readInt16LE(i); if (s >= 32767 || s <= -32768) clipped++; if (s >= HOT || s <= -HOT) hot++; }
      total += buf.length / 2;
    },
    result: () => ({ clippedSamples: clipped, hotSamples: hot, samples: total, hotPct: total ? (100 * hot) / total : 0 }),
  };
}

export function parseAss(text) {
  const num = (re) => { const m = re.exec(text); return m ? Number(m[1]) : null; };
  const t = (s) => { const [h, m, x] = s.split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(x); };
  const fmt = /\[V4\+ Styles\][^]*?Format:\s*(.*)\r?\n[^]*?Style:\s*(.*)/.exec(text);
  const style = {};
  if (fmt) { const keys = fmt[1].split(',').map((s) => s.trim()); const vals = fmt[2].split(','); keys.forEach((k, i) => (style[k] = vals[i]?.trim())); }
  const events = [...text.matchAll(/^Dialogue:\s*[^,]*,([^,]+),([^,]+),[^,]*,(.*)$/gm)].map((m) => {
    const body = m[3];
    const pos = /\\pos\(([\d.]+),([\d.]+)\)/.exec(body);
    const lines = body.replace(/\{[^}]*\}/g, '').split('\\N');
    return { start: t(m[1]), end: t(m[2]), lines, pos: pos ? { x: Number(pos[1]), y: Number(pos[2]) } : null, raw: m[0] };
  }).filter((e) => !e.raw.includes('\\1a&HFF&'));
  return { W: num(/PlayResX:\s*(\d+)/), H: num(/PlayResY:\s*(\d+)/), fontSize: Number(style.Fontsize), marginV: Number(style.MarginV), events };
}

export const isOrphan = (lines) => lines.length === 2 && Math.min(clusters(lines[0]), clusters(lines[1])) / Math.max(clusters(lines[0]), clusters(lines[1]), 1) < 0.3;

export function overlaps(items) {
  const s = [...items].sort((a, b) => a.start - b.start);
  let n = 0;
  for (let i = 0; i + 1 < s.length; i++) if (s[i + 1].start < s[i].end - 0.01) n++;
  return n;
}

export function readability(cues) {
  return cues.map((c, i) => {
    const sec = Math.max(0.001, c.end - c.start);
    return { n: i + 1, sec, cps: clusters(c.text) / sec };
  });
}

export function condensedAss(text, events) {
  const head = text.slice(0, text.indexOf('[Events]'));
  const ts = (s) => { const cs = Math.round(s * 100); return `0:${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
  const rows = events.map((e, k) => {
    const at = 1 + k * 0.5;
    return e.raw.replace(/^(Dialogue:\s*[^,]*,)[^,]+,[^,]+,/, `$1${ts(at - 0.2)},${ts(at + 0.2)},`);
  });
  return `${head}[Events]\nFormat: Layer, Start, End, Style, Text\n${rows.join('\n')}\n`;
}

export function brightBox(frame, W, H, threshold = 128) {
  let x1 = W, x2 = -1, y1 = H, y2 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (frame[row + x] >= threshold) {
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        y2 = y;
      }
    }
  }
  return x2 < 0 ? null : { x1, x2, y1, y2 };
}

export function frameBoxes(W, H, keep = new Set()) {
  const size = W * H, boxes = [], masks = new Map();
  let pending = Buffer.alloc(0), k = 0;
  return {
    push(chunk) {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= size) {
        const b = brightBox(pending.subarray(0, size), W, H);
        if (b && k >= 2) boxes.push({ k: k - 2, ...b });
        if (k >= 2 && keep.has(k - 2)) masks.set(k - 2, Buffer.from(pending.subarray(0, size)));
        pending = pending.subarray(size);
        k++;
      }
    },
    boxes: () => boxes,
    masks: () => masks,
  };
}

export function letterContrast(real, mask, box, W, H, pad) {
  let inSum = 0, inN = 0, outSum = 0, outN = 0;
  for (let y = Math.max(0, box.y1 - pad); y <= Math.min(H - 1, box.y2 + pad); y++) {
    for (let x = Math.max(0, box.x1 - pad); x <= Math.min(W - 1, box.x2 + pad); x++) {
      const i = y * W + x;
      if (mask[i] >= 200) { inSum += real[i]; inN++; } else if (mask[i] < 30) { outSum += real[i]; outN++; }
    }
  }
  return inN && outN ? inSum / inN - outSum / outN : null;
}

// Where a measured box breaks the rules: outside the safe area, or (vertical video) down in the platforms' UI.
export function boxFlags(box, W, H) {
  const f = [];
  const sx = W * TARGETS.safe, sy = H * TARGETS.safe;
  if (box.x1 < sx || box.x2 > W - 1 - sx || box.y1 < sy || box.y2 > H - 1 - sy) f.push('OUTSIDE-SAFE-AREA');
  if (H > W && box.y2 > H * TARGETS.vertUiTop) f.push('UNDER-PLATFORM-UI');
  return f;
}

export function sceneSync(cues, cuts, edge = 0.15, lead = 1.0) {
  let spans = 0, startsBefore = 0;
  for (const c of cues) {
    const inside = cuts.filter((x) => x > c.start + edge && x < c.end - edge);
    if (inside.length) spans++;
    if (inside.some((x) => x <= c.start + lead)) startsBefore++;
  }
  return { cuts: cuts.length, spansCut: spans, startsJustBeforeCut: startsBefore };
}

const capture = (cmd, argv, opts = {}) => new Promise((resolve, reject) => {
  const p = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  let err = '';
  p.stdout.on('data', (d) => opts.onData?.(d));
  p.stderr.on('data', (d) => (err += d));
  p.on('error', reject);
  p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`${cmd} exit ${code}: ${err.slice(-400)}`))));
});

export async function report(partDir, { scene = 0.3 } = {}) {
  const dir = path.resolve(partDir);
  const ep = path.basename(dir);
  const video = path.join(dir, `${ep}.mp4`);
  if (!existsSync(video)) throw new Error(`no ${ep}.mp4 in ${dir}`);
  const kmSrt = path.join(dir, 'km.srt');
  const assFile = path.join(dir, `${ep}.ass`);
  const work = path.join(dir, '..', '..', 'work', ep);
  const cues = existsSync(kmSrt) ? parseSrt(readFileSync(kmSrt, 'utf8')) : [];

  const ebur = parseEbur128(await capture('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-vn', '-af', 'ebur128=peak=true:framelog=info', '-f', 'null', '-']));
  const clip = clipCounter();
  await capture('ffmpeg', ['-hide_banner', '-nostats', '-v', 'error', '-i', video, '-vn', '-f', 's16le', '-acodec', 'pcm_s16le', '-'], { onData: (d) => clip.push(d) });
  const lift = voiceLift(ebur.frames, cues);
  const cuts = cutsFrom(await capture('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-an', '-vf', `select='gt(scene,${scene})',showinfo`, '-f', 'null', '-']));

  const read = readability(cues);
  const subs = { lines: cues.length, overlapsInSrt: overlaps(cues), fastLines: read.filter((r) => r.cps > TARGETS.cpsMax).length, medianCps: median(read.map((r) => r.cps)), shortLines: read.filter((r) => r.sec < TARGETS.minCueSec).length };
  if (existsSync(assFile)) {
    const assText = readFileSync(assFile, 'utf8');
    const ass = parseAss(assText);
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'qr-'));
    try {
      writeFileSync(path.join(tmp, 'c.ass'), condensedAss(assText, ass.events));
      const d = (1.5 + ass.events.length * 0.5).toFixed(2);
      const keep = new Set(Array.from({ length: Math.min(12, ass.events.length) }, (_, i) => Math.floor((i * ass.events.length) / Math.min(12, ass.events.length))));
      const frames = frameBoxes(ass.W, ass.H, keep);
      await capture('ffmpeg', ['-hide_banner', '-nostats', '-v', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${ass.W}x${ass.H}:r=2:d=${d}`,
        '-vf', `ass=c.ass:fontsdir=${ffFilterPath(FONTS_DIR)}:shaping=complex,format=gray`, '-f', 'rawvideo', '-'], { cwd: tmp, onData: (b) => frames.push(b) });
      const boxes = frames.boxes();
      const contrast = [];
      for (const [k, mask] of frames.masks()) {
        const box = boxes.find((b) => b.k === k);
        if (!box) continue;
        const real = [];
        const mid = (ass.events[k].start + ass.events[k].end) / 2;
        await capture('ffmpeg', ['-hide_banner', '-nostats', '-v', 'error', '-ss', mid.toFixed(2), '-i', video, '-frames:v', '1', '-vf', `scale=${ass.W}:${ass.H},format=gray`, '-f', 'rawvideo', '-'], { onData: (b) => real.push(b) });
        const frame = Buffer.concat(real);
        if (frame.length !== ass.W * ass.H) continue;
        const c = letterContrast(frame, mask, box, ass.W, ass.H, Math.round(ass.fontSize * 0.4));
        if (c !== null) contrast.push(c);
      }
      const flagged = boxes.map((b) => boxFlags(b, ass.W, ass.H));
      Object.assign(subs, {
        size: `${ass.W}x${ass.H}`, fontSize: ass.fontSize, shown: ass.events.length,
        overlapsShown: overlaps(ass.events),
        fastShown: ass.events.filter((e) => clusters(e.lines.join('')) / Math.max(0.001, e.end - e.start) > TARGETS.cpsMax).length,
        shortShown: ass.events.filter((e) => e.end - e.start < TARGETS.minCueSec).length,
        overMaxLines: ass.events.filter((e) => e.lines.length > TARGETS.maxLines).length,
        orphans: ass.events.filter((e) => isOrphan(e.lines)).length,
        measured: boxes.length,
        letterContrast: round(median(contrast)), contrastCues: contrast.length,
        outsideSafe: flagged.filter((f) => f.includes('OUTSIDE-SAFE-AREA')).length,
        underPlatformUi: flagged.filter((f) => f.includes('UNDER-PLATFORM-UI')).length,
        lowestTextAt: boxes.length ? round(Math.max(...boxes.map((b) => b.y2)) / ass.H, 3) : null,
        widestText: boxes.length ? round(Math.max(...boxes.map((b) => b.x2 - b.x1 + 1)) / ass.W, 3) : null,
      });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }

  const sync = sceneSync(cues, cuts);
  const config = existsSync(path.join(work, 'config.json')) ? JSON.parse(readFileSync(path.join(work, 'config.json'), 'utf8')) : {};
  const lang = config.options?.recognition?.sourceLanguage ?? 'zh-cn';
  const srcSrt = [path.join(work, `${lang}.srt`), path.join(dir, 'source.srt')].find(existsSync);
  const vocals = path.join(work, 'vocal.wav');
  if (srcSrt && existsSync(vocals)) {
    const total = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video])).out);
    const { err } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', vocals, '-vn', '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-']);
    const rows = analyse(parseSrt(readFileSync(srcSrt, 'utf8')), cues, speechFromSilences(err, total), cuts);
    for (const f of ['STARTS-IN-OLD-SCENE', 'SPANS-CUT', 'EARLY']) sync[f] = rows.filter((r) => r.flags.includes(f)).length;
  }

  return {
    part: dir,
    audio: {
      integratedLufs: ebur.integrated, lra: ebur.lra, truePeakDb: ebur.truePeak,
      clippedSamples: clip.result().clippedSamples, hotSamples: clip.result().hotSamples, hotPct: round(clip.result().hotPct, 4),
      voiceLufs: round(lift.voiceLufs), gapLufs: round(lift.gapLufs), voiceLiftDb: round(lift.liftDb),
    },
    subtitles: { ...subs, medianCps: round(subs.medianCps) },
    sync,
  };
}

export function verdicts(r) {
  const a = r.audio, s = r.subtitles, out = [];
  const mark = (bad) => (bad ? '!!' : 'ok');
  if (a.integratedLufs !== null) out.push([mark(a.integratedLufs < TARGETS.lufsLow || a.integratedLufs > TARGETS.lufsHigh), `loudness ${a.integratedLufs} LUFS (aim ${TARGETS.lufsLow}…${TARGETS.lufsHigh}; platforms play at about -14)`]);
  if (a.truePeakDb !== null) out.push([mark(a.truePeakDb > TARGETS.truePeakMax), `true peak ${a.truePeakDb} dBTP (keep at or under ${TARGETS.truePeakMax})`]);
  out.push([mark(a.clippedSamples > 0 || a.hotSamples > 0), `samples at full scale ${a.clippedSamples}, at or above -1 dBFS ${a.hotSamples} (${a.hotPct} %; clipping is heard there)`]);
  if (a.voiceLiftDb !== null) out.push([mark(a.voiceLiftDb < TARGETS.liftMin || a.voiceLiftDb > TARGETS.liftMax), `Khmer voice ${a.voiceLiftDb} dB above the music in the pauses (aim ${TARGETS.liftMin}…${TARGETS.liftMax})`]);
  out.push([mark(s.fastLines > 0), `${s.fastLines} of ${s.lines} lines faster than ${TARGETS.cpsMax} letters/s (median ${s.medianCps})`]);
  out.push([mark(s.shortLines > 0), `${s.shortLines} lines shown under ${TARGETS.minCueSec} s`]);
  if (s.shown !== undefined) {
    out.push([mark(s.fastShown > 0 || s.shortShown > 0), `as shown: ${s.fastShown} cues faster than ${TARGETS.cpsMax} letters/s, ${s.shortShown} shown under ${TARGETS.minCueSec} s`]);
    out.push([mark(s.overlapsShown > 0), `${s.overlapsShown} on-screen cues overlap the next one (km.srt has ${s.overlapsInSrt}): they stack or draw over each other`]);
    out.push([mark(s.overMaxLines > 0), `${s.overMaxLines} of ${s.shown} on-screen cues with more than ${TARGETS.maxLines} lines`]);
    out.push([mark(s.orphans > 0), `${s.orphans} cues with a lone short word on one line`]);
    out.push([mark(s.outsideSafe > 0), `${s.outsideSafe} of ${s.measured} cues reach the outer ${TARGETS.safe * 100} % of the frame`]);
    if (s.letterContrast !== null && s.letterContrast !== undefined) out.push(['i', `Khmer letters ${s.letterContrast} brighter than what is right around them (median of ${s.contrastCues} lines, out of 255; higher reads more easily)`]);
    if (s.underPlatformUi) out.push(['i', `${s.underPlatformUi} cues sit in the lowest ${Math.round((1 - TARGETS.vertUiTop) * 100)} % of a vertical video, where TikTok/Reels put their caption`]);
  }
  out.push([mark(r.sync.startsJustBeforeCut > 0), `${r.sync.startsJustBeforeCut} lines start up to 1 s before a scene cut, ${r.sync.spansCut} span one (${r.sync.cuts} cuts found)`]);
  return out;
}

export function compareRows(a, b) {
  const rows = [];
  for (const group of ['audio', 'subtitles', 'sync']) {
    const keys = [...new Set([...Object.keys(a[group] ?? {}), ...Object.keys(b[group] ?? {})])];
    for (const k of keys) {
      const x = a[group]?.[k] ?? null, y = b[group]?.[k] ?? null;
      rows.push([`${group}.${k}`, x, y, x !== y]);
    }
  }
  return rows;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const parts = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--scene'));
  if (!parts.length) throw new Error('usage: quality-report.mjs jobs/<id>/out/epNN [<second part to compare>] [--json] [--scene 0.3]');
  const i = args.indexOf('--scene');
  const opts = { scene: i < 0 ? 0.3 : Number(args[i + 1]) };
  const r = await report(parts[0], opts);
  if (parts[1]) {
    const r2 = await report(parts[1], opts);
    console.log(`A: ${r.part}\nB: ${r2.part}\n`);
    for (const [name, a, b, changed] of compareRows(r, r2)) console.log(`  ${changed ? '*' : ' '} ${name.padEnd(28)} ${String(a).padStart(10)}  ->  ${String(b)}`);
  } else if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`Part: ${r.part}\n`);
    for (const [m, text] of verdicts(r)) console.log(`  [${m}] ${text}`);
  }
}
