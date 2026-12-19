import fs from 'node:fs';
import path from 'node:path';
import { cutEpisode, episodeName } from './cut.js';
import { probeCodec, pyvtCopies } from '../media/ffprobe.js';
import { DEFAULT_PLAN_OPTS, mmss, planCuts, planOptsFrom, planWithLadder, PlanError, type PlanOpts } from './plan.js';
import { jobDir, ONE_PART_TITLE, readProgress, writeProgress, type Episode, type Progress } from '../core/progress.js';
import { savedKey } from '../core/keys.js';
import { deepseekPicker, ensureStory, linesFrom, planStory, transcribe } from './story.js';
import { LEVELS, levelKey, loadScenes, loadSilences } from '../media/silence.js';

export interface PlanFlags {
  window?: string;
  'min-rest'?: string;
  redetect?: boolean;
  story?: boolean;
}

export async function runPlan(videoId: string, flags: PlanFlags): Promise<number> {
  const p = await readProgress(videoId);
  if (!p) {
    console.error(`no such job: ${videoId}`);
    return 1;
  }
  if (p.episodes.some((e) => e.status !== 'pending')) {
    console.error('refusing to re-plan: some episodes are already running, done or failed. Their work would be lost.');
    return 1;
  }
  if (p.options.episodes.onePart) {
    console.log(`${p.title}\nlength ${mmss(p.durationSec)}, kept as one part`);
    const file = `episodes/${episodeName(1)}.mp4`;
    const out = path.join(jobDir(videoId), file);
    const source = path.join(jobDir(videoId), 'source.mp4');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (!fs.existsSync(out)) {
      if (pyvtCopies(await probeCodec(source))) fs.linkSync(source, out);
      else await cutEpisode(source, { start: 0, end: p.durationSec }, out, path.join(jobDir(videoId), 'logs', 'cut.log'));
    }
    const one: Episode = { id: episodeName(1), title: ONE_PART_TITLE, start: 0, end: p.durationSec, file, status: 'pending', missingClips: 0 };
    await writeProgress({ ...p, episodes: [one] });
    return 0;
  }
  const base = { ...DEFAULT_PLAN_OPTS, ...p.options.episodes };
  const window = p.options.episodes.twoParts ? `${(p.durationSec * 0.4) / 60},${(p.durationSec * 0.6) / 60}` : flags.window;
  const opts = planOptsFrom(base, window, p.options.episodes.twoParts ? undefined : flags['min-rest']);
  if (flags.story) return runStoryPlan(videoId, p, opts, flags);
  let result;
  let sceneCuts = false;
  try {
    try {
      result = await planWithLadder(p.durationSec, LEVELS, (level) => loadSilences(videoId, level, { redetect: flags.redetect }), opts);
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      console.error(`no silence fits, falling back to scene changes:\n${e.message}`);
      const scenes = await loadScenes(videoId, { redetect: flags.redetect });
      result = { cuts: planCuts(p.durationSec, scenes, opts), level: LEVELS.at(-1)!, silenceCount: scenes.length, failed: [] };
      sceneCuts = true;
    }
  } catch (e) {
    if (e instanceof PlanError) {
      console.error(`cannot plan, tried every silence level and scene changes:\n${e.message}`);
      return 1;
    }
    throw e;
  }
  const { cuts, level, silenceCount, failed } = result;
  console.log(`${p.title}\nlength ${mmss(p.durationSec)}, window ${opts.minMin}-${opts.maxMin} min, min rest ${opts.minRestMin} min`);
  console.log(sceneCuts ? `WARNING: cut at scene changes (${silenceCount} found), not silences: check the cuts by ear` : `silence level: ${levelKey(level)} (${silenceCount} silences)`);
  for (const f of failed) console.log(`  stricter level ${levelKey(f.level)} failed: ${f.reason}`);
  console.log('');
  console.log('ep    start  end    length  cut silence (start-end, length)');
  cuts.forEach((c, i) => {
    const s = c.silence;
    const cut = s ? sceneCuts ? `scene change at ${mmss(s.cutAt)}` : `${mmss(s.silenceStart)}-${mmss(s.silenceEnd)}, ${s.silenceDuration.toFixed(1)} s` : '(end of video)';
    console.log(`${episodeName(i + 1)}  ${mmss(c.start)}  ${mmss(c.end)}  ${mmss(c.end - c.start)}   ${cut}`);
  });
  const episodes: Episode[] = cuts.map((c, i) => ({
    id: episodeName(i + 1),
    title: `Part ${i + 1}`,
    start: c.start,
    end: c.end,
    file: '',
    status: 'pending',
    missingClips: 0,
  }));
  await writeProgress({ ...p, episodes });
  return 0;
}

async function runStoryPlan(videoId: string, p: Progress, opts: PlanOpts, flags: PlanFlags): Promise<number> {
  try {
    const lines = await transcribe(videoId, flags.redetect);
    const deps = { key: savedKey('deepseek') };
    const summary = await ensureStory(videoId, lines, deps, flags.redetect);
    const cuts = await planStory(p.durationSec, lines, opts, deepseekPicker(deps, summary));
    console.log(`${p.title}\nlength ${mmss(p.durationSec)}, window ${opts.minMin}-${opts.maxMin} min, ${lines.length} lines, story cuts picked by DeepSeek\n`);
    console.log('ep    start  end    length  replay  why');
    cuts.forEach((c, i) => console.log(`${episodeName(i + 1)}  ${mmss(c.start)}  ${mmss(c.end)}  ${mmss(c.end - c.start)}   ${c.replaySec ? `${Math.round(c.replaySec)} s` : '-'}     ${c.reason ?? ''}`));
    const episodes: Episode[] = cuts.map((c, i) => ({ id: episodeName(i + 1), title: `Part ${i + 1}`, start: c.start, end: c.end, file: '', status: 'pending', missingClips: 0 }));
    await writeProgress({ ...p, episodes });
    return 0;
  } catch (e) {
    console.error(`cannot plan the story cuts: ${(e as Error).message}`);
    return 1;
  }
}
