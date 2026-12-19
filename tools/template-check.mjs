// The render check for the Khmer subtitle templates. Real ffmpeg + libass through assFilter (ass=.shaping=complex),
// fontsdir = fonts/. For every template x frame case x language it burns long sample lines the way burn lays them out
// and checks: letters inside the 5 % safe area and not cut at the edge; Khmer clusters intact against the committed
// HarfBuzz (raqm) reference in tools/khmer-ref/; Drama Box has no seam between its two lines; weight 700 selects the
// real Bold face. Never compares two libass renders with each other: they share the shaper and would pass broken
// Khmer. Usage (from app/): node --import tsx./tools/template-check.mjs [--only bottom] exits non-zero on any
// failure.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assFilter, buildAss, splitIntoCues } from '../app/src/render/subtitles.ts';
import { TEMPLATE_IDS } from '../app/src/render/templates.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS_DIR = path.join(ROOT, 'fonts');
const SAFE = 0.05;
const IOU_MIN = 0.6;
const BAND = { top: 0.78, height: 0.12 };

export const CASES = [
  { id: 'bottom', W: 1080, H: 1920, sizeH: 1920, look: {} },
  { id: 'raised', W: 1080, H: 1920, sizeH: 1920, look: { raised: true } },
  { id: 'top', W: 1080, H: 1920, sizeH: 1920, look: { position: 'top' } },
  { id: 'blur+glow', W: 1080, H: 1920, sizeH: 1920, look: { hide: 'blur', band: BAND, glow: true } },
  { id: 'cover', W: 1080, H: 1920, sizeH: 1920, look: { hide: 'cover', cover: 'frostedSoft', band: BAND } },
  { id: '1280x720', W: 1280, H: 720, sizeH: 720, look: {} },
  { id: 'crop 1080x608', W: 1080, H: 608, sizeH: 608, look: { crop: { x: 0, y: 0.34, w: 1, h: 0.32 } } },
];
const TEXT = {
  km: 'ខ្ញុំមិនដែលភ្លេចអ្នកទេ កុំយំអី ខ្ញុំនៅទីនេះជាមួយអ្នកជានិច្ច ហើយខ្ញុំនឹងមិនទៅណាឆ្ងាយពីអ្នកទេ សូមស្តាប់ខ្ញុំសិន។',
  en: 'I never forgot you. Do not cry, I am always here with you, and I will never go far from you again. Please listen to me.',
};
const REF_LINES = fs.readFileSync(path.join(ROOT, 'tools', 'khmer-ref', 'samples.txt'), 'utf8').split('\n').filter((l) => l.trim());

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tplcheck-'));

function renderGray(ass, W, H, bg = 'black', filter = assFilter, debug = false) {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'c.ass'), ass);
    const args = ['-v', debug ? 'debug' : 'error', '-f', 'lavfi', '-i', `color=${bg}:s=${W}x${H}:d=1:r=1`, '-vf', `${filter('c.ass')},format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'];
    if (!debug) return execFileSync('ffmpeg', args, { cwd: dir, maxBuffer: 1 << 28 });
    // The log is ffmpeg's stderr; the frame on stdout is dropped. No shell: Git's sh on Windows rewrites C:\ paths in
    // args.
    const r = spawnSync('ffmpeg', args, { cwd: dir, maxBuffer: 1 << 28, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`ffmpeg exit ${r.status}: ${r.stderr.slice(-2000)}`);
    return r.stderr;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function fillOnly(ass) {
  const lines = ass.split('\n');
  const out = [];
  const style = lines.findIndex((l) => l.startsWith('Style:'));
  const f = lines[style].split(',');
  f[3] = '&H00FFFFFF'; f[4] = '&H00000000'; f[5] = '&HFF000000'; f[7] = '1'; f[8] = '0'; f[9] = '0';
  lines[style] = f.join(',');
  const byTime = new Map();
  for (const l of lines) {
    const m = /^Dialogue: (\d+),([^,]+,[^,]+),/.exec(l);
    if (m) byTime.set(m[2], !byTime.has(m[2]) || +m[1] >= byTime.get(m[2]).layer ? { layer: +m[1], line: l } : byTime.get(m[2]));
  }
  const keep = new Set([...byTime.values()].map((v) => v.line));
  for (const l of lines) if (!l.startsWith('Dialogue:') || keep.has(l)) out.push(l);
  return out.join('\n');
}

// The letters' nearest distance to a frame edge (a share of the frame) must be at least the safe margin.
export const safeEnough = (nearestEdge) => nearestEdge >= SAFE;

export function inkBox(raw, W) {
  let x0 = W, x1 = -1, y0 = Infinity, y1 = -1;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] > 100) {
      const x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, x1, y0, y1 };
}

function mask(raw, W, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = raw[(b.y0 + y) * W + b.x0 + x] > 100 ? 1 : 0;
  return { m, w, h };
}

export function iou(ref, got) {
  let inter = 0, union = 0;
  for (let y = 0; y < ref.h; y++) {
    for (let x = 0; x < ref.w; x++) {
      const r = ref.m[y * ref.w + x];
      const g = got.m[Math.min(got.h - 1, Math.floor((y * got.h) / ref.h)) * got.w + Math.min(got.w - 1, Math.floor((x * got.w) / ref.w))];
      inter += r & g; union += r | g;
    }
  }
  return inter / union;
}

function refMask(prefix, n) {
  const png = path.join(ROOT, 'tools', 'khmer-ref', `${prefix}-${n}.png`);
  const w = Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', png], { encoding: 'utf8' }).trim());
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', 'format=gray', '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  return mask(raw, w, inkBox(raw, w));
}

const lookOf = (c, template, lang) => ({ style: 'outline', position: 'bottom', ...c.look, ...(template ? { template } : {}), ...(lang === 'en' ? { language: 'en' } : {}) });

export function safeAreaCase(c, template, lang) {
  const look = lookOf(c, template, lang);
  const cues = splitIntoCues({ startMs: 0, endMs: 10000, text: TEXT[lang] }, c.W, c.H, c.sizeH, false, lang, look);
  let worst = null;
  for (const cue of cues) {
    const ass = fillOnly(buildAss([{ ...cue, startMs: 0, endMs: 10000 }], c.W, c.H, look, c.sizeH));
    const b = inkBox(renderGray(ass, c.W, c.H), c.W);
    if (!b) return { ok: false, note: 'no letters drawn' };
    const m = { l: b.x0 / c.W, r: 1 - (b.x1 + 1) / c.W, t: b.y0 / c.H, b: 1 - (b.y1 + 1) / c.H };
    if (!worst || Math.min(m.l, m.r, m.t, m.b) < Math.min(worst.l, worst.r, worst.t, worst.b)) worst = m;
  }
  const min = Math.min(worst.l, worst.r, worst.t, worst.b);
  return { ok: safeEnough(min), note: `${cues.length} cue(s), nearest edge ${(min * 100).toFixed(1)} %` };
}

export function clusterCase(template, filter = assFilter) {
  const isBold = ['pop', 'gold', 'neon', 'rose'].includes(template);
  const results = REF_LINES.map((line, i) => {
    const ass = fillOnly(buildAss([{ startMs: 0, endMs: 10000, text: line }], 1080, 1920, { style: 'outline', position: 'bottom', ...(template ? { template } : {}) }, 1920));
    const raw = renderGray(ass, 1080, 1920, 'black', filter);
    const b = inkBox(raw, 1080);
    return b ? iou(refMask(isBold ? 'refb' : 'ref', i + 1), mask(raw, 1080, b)) : 0;
  });
  const min = Math.min(...results);
  return { ok: min >= IOU_MIN, note: `IoU ${results.map((v) => v.toFixed(3)).join(' / ')} (need ${IOU_MIN})` };
}

export function columnSpread(boxed, fill, W, H, bgLuma) {
  const box = (() => { let x0 = W, x1 = -1, y0 = Infinity, y1 = -1; for (let i = 0; i < boxed.length; i++) if (Math.abs(boxed[i] - bgLuma) > 8) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return x1 < 0 ? null : { x0, x1, y0, y1 }; })();
  if (!box) return null;
  const want = Math.round(box.x0 + 0.3 * (box.x1 - box.x0));
  const free = (x) => { for (let y = box.y0; y <= box.y1; y++) if (fill[y * W + x] > 20) return false; return true; };
  for (let d = 0; d < (box.x1 - box.x0) / 2; d++) for (const x of [want + d, want - d]) {
    if (x > box.x0 + 2 && x < box.x1 - 2 && free(x)) {
      let lo = 255, hi = 0;
      for (let y = box.y0 + 1; y < box.y1; y++) { lo = Math.min(lo, boxed[y * W + x]); hi = Math.max(hi, boxed[y * W + x]); }
      return { x, spread: hi - lo, rows: box.y1 - box.y0 + 1 };
    }
  }
  return null;
}

export function seamCase(assOverride) {
  const [W, H] = [1080, 1920];
  const cue = [{ startMs: 0, endMs: 10000, text: 'ខ្ញុំមិនដែលភ្លេចអ្នកទេ\nកុំយំអី ខ្ញុំនៅទីនេះ' }];
  let ass = buildAss(cue, W, H, { style: 'outline', position: 'bottom', template: 'dramaBox' }, H);
  if (assOverride) ass = assOverride(ass);
  const boxed = renderGray(ass, W, H, '0xEEEEEE');
  const fill = renderGray(fillOnly(buildAss(cue, W, H, { style: 'outline', position: 'bottom', template: 'dramaBox' }, H)), W, H);
  const r = columnSpread(boxed, fill, W, H, 238);
  return r ? { ...r, ok: r.spread <= 6, note: `column x=${r.x}: luma varies by ${r.spread} over ${r.rows} box rows (limit 6)` } : { ok: false, note: 'no box found' };
}

// Libass must pick the real Bold face for weight 700 (it fakes bold from the variable font's Regular otherwise).
export function boldCase() {
  const ass = buildAss([{ startMs: 0, endMs: 10000, text: 'ខ្ញុំ' }], 1080, 1920, { style: 'outline', position: 'bottom', template: 'pop' }, 1920);
  const log = renderGray(ass, 1080, 1920, 'black', assFilter, true);
  const line = /fontselect: \(Kantumruy Pro, 700, 0\) -> [^\n]*/.exec(log)?.[0] ?? '';
  return { ok: /KantumruyPro-Bold/.test(line), note: line || 'no fontselect line' };
}

export function runAll({ only } = {}) {
  const results = [];
  const add = (name, r) => { results.push({ name, ...r }); console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${name}: ${r.note}`); };
  const looks = [undefined, ...TEMPLATE_IDS];
  for (const t of looks) {
    for (const c of CASES) {
      if (only && c.id !== only) continue;
      for (const lang of ['km', 'en']) add(`${t ?? 'classic'} | ${c.id} | ${lang} | safe area`, safeAreaCase(c, t, lang));
    }
    add(`${t ?? 'classic'} | clusters vs HarfBuzz`, clusterCase(t));
  }
  add('dramaBox | two lines, no seam', seamCase());
  add('bold | weight 700 selects KantumruyPro-Bold', boldCase());
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const i = process.argv.indexOf('--only');
  const results = runAll({ only: i > 0 ? process.argv[i + 1] : undefined });
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} of ${results.length} checks FAILED` : `all ${results.length} checks ok`);
  process.exit(bad.length ? 1 : 0);
}
