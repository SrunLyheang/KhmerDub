import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { JOBS_DIR } from '../core/config.js';
import { cutEpisode } from '../plan/cut.js';
import { probeCodec, probeDuration, probeSize, pyvtCopies } from '../media/ffprobe.js';
import type { Options } from '../render/options.js';
import { run } from '../core/proc.js';
import { jobDir, readProgress, writeProgress, type Episode } from '../core/progress.js';
import { renameRetryingSync } from '../core/atomic.js';

// "ready": the user's own finished video, to post as it is: one part already done, never translated or queued.
export type UploadMode = 'cut' | 'single' | 'ready';

// The user's mistake (not a video), as opposed to a bug: the server answers 400 for this one.
export class UploadError extends Error {}

// Stream a video into a new job (never buffered: a 3-hour film is several GB). The id comes from the content, so the
// same file twice finds the same job. "cut" leaves episodes empty, so the first run plans and cuts like a download;
// "single" makes one episode that is the whole file. `load` the job is only loaded for a preview; the server does not
// queue it.
export async function saveUpload(input: Readable, name: string, mode: UploadMode, options: Options, jobsDir = JOBS_DIR, load = false, deps: { writeProgress?: typeof writeProgress } = {}): Promise<{ videoId: string; existing: boolean }> {
  const uploads = path.join(jobsDir, '.uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const part = path.join(uploads, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  try {
    await pipeline(
      input,
      async function* (src: AsyncIterable<Buffer>) {
        for await (const chunk of src) {
          hash.update(chunk);
          yield chunk;
        }
      },
      fs.createWriteStream(part),
    );
    const durationSec = await probeDuration(part).catch(() => 0);
    const isVideo = durationSec > 0 && (await probeSize(part).then(() => true, () => false));
    if (!isVideo) throw new UploadError('not a video file');

    const videoId = `local-${hash.digest('hex').slice(0, 8)}`;
    if (await readProgress(videoId, jobsDir)) return { videoId, existing: true };

    const dir = jobDir(videoId, jobsDir);
    fs.mkdirSync(path.join(dir, 'episodes'), { recursive: true });
    const source = path.join(dir, 'source.mp4');
    renameRetryingSync(part, source);

    const episodes: Episode[] = [];
    if (mode === 'ready') {
      const out = path.join(dir, 'out', 'ep01', 'ep01.mp4');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (/\.(mp4|m4v)$/i.test(name)) {
        fs.rmSync(out, { force: true });
        fs.linkSync(source, out);
      } else await remux(source, out);
      const ep01 = path.join(dir, 'episodes', 'ep01.mp4'); // The recorded episode.file must exist too (a hard link, no copy)
      fs.rmSync(ep01, { force: true });
      fs.linkSync(out, ep01);
      episodes.push({ id: 'ep01', title: 'Part 1', start: 0, end: durationSec, file: 'episodes/ep01.mp4', status: 'done', output: 'out/ep01/ep01.mp4', missingClips: 0 });
    } else if (mode === 'single') {
      const ep01 = path.join(dir, 'episodes', 'ep01.mp4');
      // The runner names its outputs after this file, so it must really be mp4. An mp4 is a hard link (no copy). a
      // picture pyVideoTrans would re-encode uncapped (not H.264 yuv420p) is encoded here, through h264.
      if (!pyvtCopies(await probeCodec(source))) await cutEpisode(source, { start: 0, end: durationSec }, ep01, path.join(dir, 'logs', 'cut.log'));
      else if (/\.(mp4|m4v)$/i.test(name)) {
        fs.rmSync(ep01, { force: true });
        fs.linkSync(source, ep01);
      } else await remux(source, ep01);
      episodes.push({ id: 'ep01', title: 'Part 1', start: 0, end: durationSec, file: 'episodes/ep01.mp4', status: 'pending', missingClips: 0 });
    }
    await (deps.writeProgress ?? writeProgress)( // Deps: tests make this write fail like a full disk
      {
        videoId,
        url: `upload://${name}`,
        title: path.parse(name).name || name,
        durationSec,
        createdAt: new Date().toISOString(),
        options,
        episodes,
        ...(load ? { loaded: true as const } : {}),
      },
      jobsDir,
    );
    return { videoId, existing: false };
  } finally {
    fs.rmSync(part, { force: true });
  }
}

async function remux(from: string, to: string): Promise<void> {
  const tmp = `${to}.part.mp4`;
  const { code, stderrTail } = await run('ffmpeg', ['-y', '-v', 'error', '-i', from, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', tmp]);
  if (code !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`could not repackage the file as mp4: ${stderrTail.slice(-3).join(' | ')}`);
  }
  renameRetryingSync(tmp, to);
}
