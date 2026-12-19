import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, dflt) => { const i = args.indexOf(name); return i < 0 ? dflt : Number(args[i + 1]); };
const workDir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
// Imported (tools/quality-report.mjs reuses the pure parts below): no CLI run.
const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (isMain && !workDir) throw new Error('usage: sync-report.mjs jobs/<id>/work/epNN [--scene 0.3] [--early 0.4] [--all]');
const SCENE = flag('--scene', 0.3);
const EARLY = flag('--early', 0.4);
const EDGE = 0.15;
const SHOW_ALL = args.includes('--all');

export const sec = (t) => { const [h, m, s, f] = t.trim().split(/[:,.]/).map(Number); return h * 3600 + m * 60 + s + f / 1000; };
export const tc = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;

export function parseSrt(text) {
  const lines = [];
  for (const block of text.replace(/^﻿/, '').trim().split(/\r?\n\s*\r?\n/)) {
    const rows = block.split(/\r?\n/);
    const t = rows.findIndex((r) => r.includes('-->'));
    if (t < 0) continue;
    const [a, b] = rows[t].split('-->');
    lines.push({ start: sec(a), end: sec(b), text: rows.slice(t + 1).join(' ').trim() });
  }
  return lines;
}

export function speechFromSilences(stderr, total) {
  const speech = []; let from = 0;
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Math.max(0, Number(m[2]));
    if (m[1] === 'start') { if (from !== null && t - from > 0.05) speech.push([from, t]); from = null; }
    else from = t;
  }
  if (from !== null && total - from > 0.05) speech.push([from, total]);
  return speech;
}

export const cutsFrom = (stderr) => [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));

export function analyse(src, km, speech, cuts) {
  return src.map((line, i) => {
    const next = src[i + 1]?.start ?? line.end + 5;
    const voice = speech.find(([a]) => a >= line.start - 0.3 && a < next) ?? speech.find(([a, b]) => b > line.start && a < next);
    const voiceStart = voice ? Math.max(voice[0], line.start) : null;
    const lead = voiceStart === null ? null : voiceStart - line.start;
    const inside = cuts.filter((c) => c > line.start + EDGE && c < line.end - EDGE);
    const flags = [];
    if (voiceStart !== null && cuts.some((c) => c > line.start + EDGE && c <= voiceStart + EDGE) && lead > EARLY) flags.push('STARTS-IN-OLD-SCENE');
    else if (inside.length) flags.push('SPANS-CUT');
    if (lead !== null && lead > EARLY && !flags.length) flags.push('EARLY');
    if (i === 0 && lead !== null && lead > EARLY) flags.push('FIRST-LINE');
    if (voiceStart === null) flags.push('NO-VOICE');
    const k = km[i];
    const kmShift = k ? k.start - line.start : null;
    return { n: i + 1, ...line, voiceStart, lead, inside, flags, km: k?.text ?? '', kmShift };
  });
}

export function run(cmd, argv) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exit ${code}: ${err.slice(-400)}`))));
  });
}

if (isMain) {
  const firstExisting = (...files) => files.find((f) => f && existsSync(f));
  const dir = path.resolve(workDir);
  const outDir = path.join(dir, '..', '..', 'out', path.basename(dir));
  const config = existsSync(path.join(dir, 'config.json')) ? JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8')) : {};
  const lang = config.options?.recognition?.sourceLanguage ?? 'zh-cn';
  const srcSrt = firstExisting(path.join(dir, `${lang}.srt`), path.join(outDir, 'source.srt'));
  const kmSrt = firstExisting(path.join(outDir, 'km.srt'), path.join(dir, 'km.srt'));
  const video = firstExisting(config.video);
  const vocals = firstExisting(path.join(dir, 'vocal.wav'));
  if (!srcSrt) throw new Error(`no ${lang}.srt in ${dir} and no source.srt in ${outDir}`);
  if (!video) throw new Error(`episode video not found (config.json "video": ${config.video ?? 'missing'})`);
  const audio = vocals ?? video;
  if (!vocals) console.warn('! no vocal.wav (vocal separation off?): using the full mix, so music can hide where speech starts.\n');

  const total = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video])).out);
  const [{ err: silErr }, { err: sceneErr }] = await Promise.all([
    run('ffmpeg', ['-hide_banner', '-nostats', '-i', audio, '-vn', '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-']),
    run('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-an', '-vf', `select='gt(scene,${SCENE})',showinfo`, '-f', 'null', '-']),
  ]);
  const cuts = cutsFrom(sceneErr);
  const rows = analyse(parseSrt(readFileSync(srcSrt, 'utf8')), kmSrt ? parseSrt(readFileSync(kmSrt, 'utf8')) : [], speechFromSilences(silErr, total), cuts);

  const bad = rows.filter((r) => r.flags.length);
  const count = (f) => rows.filter((r) => r.flags.includes(f)).length;
  console.log(`Part: ${dir}\nVideo: ${video}\nVoice from: ${vocals ? 'vocal.wav' : 'full mix'}   Scene cuts found: ${cuts.length} (--scene ${SCENE})   Lines: ${rows.length}\n`);
  for (const r of SHOW_ALL ? rows : bad) {
    const cutTxt = r.inside.length ? `  cut at ${r.inside.map(tc).join(', ')}` : '';
    const leadTxt = r.lead === null ? 'no voice found' : `voice starts ${r.lead >= 0 ? '+' : ''}${r.lead.toFixed(2)}s after line`;
    console.log(`#${r.n}  ${tc(r.start)} → ${tc(r.end)}  [${r.flags.join(' ') || 'ok'}]  ${leadTxt}${cutTxt}`);
    console.log(`     zh: ${r.text}`);
    if (r.km) console.log(`     km: ${r.km}${r.kmShift && Math.abs(r.kmShift) > 0.05 ? `   (km.srt start moved ${r.kmShift.toFixed(2)}s)` : ''}`);
  }
  console.log(`\nSummary: ${bad.length} of ${rows.length} lines flagged`);
  console.log(`  STARTS-IN-OLD-SCENE ${count('STARTS-IN-OLD-SCENE')}  (line starts before a cut, Chinese voice only after it)`);
  console.log(`  SPANS-CUT           ${count('SPANS-CUT')}  (one line covers speech on both sides of a cut)`);
  console.log(`  EARLY               ${count('EARLY')}  (line starts > ${EARLY}s before the voice, no cut involved)`);
  console.log(`  FIRST-LINE          ${count('FIRST-LINE')}   NO-VOICE ${count('NO-VOICE')}`);
}
