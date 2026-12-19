import { run } from '../core/proc.js';

async function probe(file: string, entries: string): Promise<Record<string, unknown>> {
  const out: string[] = [];
  const { code, stderrTail } = await run(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_entries', entries, file],
    { onStdoutLine: (l) => out.push(l) },
  );
  if (code !== 0) throw new Error(`ffprobe failed on ${file}: ${stderrTail.join(' ')}`);
  return JSON.parse(out.join('\n')) as Record<string, unknown>;
}

export async function probeDuration(file: string): Promise<number> {
  const format = (await probe(file, 'format=duration')).format as { duration?: string } | undefined;
  const d = Number(format?.duration);
  if (!Number.isFinite(d) || d <= 0) throw new Error(`ffprobe: no duration for ${file}`);
  return d;
}

export async function probeVideoDuration(file: string): Promise<number> {
  const streams = (await probe(file, 'stream=codec_type,duration')).streams as { codec_type?: string; duration?: string }[] | undefined;
  const d = Number(streams?.find((s) => s.codec_type === 'video')?.duration);
  return Number.isFinite(d) && d > 0 ? d : probeDuration(file);
}

export async function probeSize(file: string): Promise<{ width: number; height: number }> {
  const streams = (await probe(file, 'stream=width,height')).streams as { width?: number; height?: number }[] | undefined;
  const s = streams?.find((x) => x.width && x.height);
  if (!s?.width || !s.height) throw new Error(`ffprobe: no video size for ${file}`);
  return { width: s.width, height: s.height };
}

// The frame rate the video really plays at (avg_frame_rate: TikTok files are often variable rate, and r_frame_rate
// can claim more). 0 when it cannot be read: the caller then leaves the rate alone, so this never throws.
export async function probeFps(file: string): Promise<number> {
  try {
    const streams = (await probe(file, 'stream=codec_type,avg_frame_rate')).streams as { codec_type?: string; avg_frame_rate?: string }[] | undefined;
    const [num, den] = (streams?.find((s) => s.codec_type === 'video')?.avg_frame_rate ?? '').split('/').map(Number);
    const fps = Number(num) / Number(den);
    return Number.isFinite(fps) && fps > 0 ? fps : 0;
  } catch {
    return 0;
  }
}

export async function probeCodec(file: string): Promise<{ codec: string; pixFmt: string }> {
  const streams = (await probe(file, 'stream=codec_type,codec_name,pix_fmt')).streams as { codec_type?: string; codec_name?: string; pix_fmt?: string }[] | undefined;
  const v = streams?.find((s) => s.codec_type === 'video');
  if (!v?.codec_name) throw new Error(`ffprobe: no video stream in ${file}`);
  return { codec: v.codec_name, pixFmt: v.pix_fmt ?? '' };
}

// PyVideoTrans copies the picture only for H.264 yuv420p and re-encodes anything else uncapped
// (pyvideotrans/videotrans/task/_stage_prepare.py:36). This mirrors that rule.
export const pyvtCopies = (c: { codec: string; pixFmt: string }) => c.codec === 'h264' && c.pixFmt === 'yuv420p';

export async function probeVideoBitrate(file: string): Promise<number> {
  const streams = (await probe(file, 'stream=codec_type,bit_rate')).streams as { codec_type?: string; bit_rate?: string }[] | undefined;
  const b = Number(streams?.find((s) => s.codec_type === 'video')?.bit_rate);
  return Number.isFinite(b) && b > 0 ? b : 0;
}
