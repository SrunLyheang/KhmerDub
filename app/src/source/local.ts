import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from '../render/options.js';
import { saveUpload } from './upload.js';

export async function importLocal(file: string, jobsDir?: string): Promise<{ videoId: string; skipped: boolean }> {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`no such file: ${abs}`);
  const r = await saveUpload(fs.createReadStream(abs), path.basename(abs), 'single', await loadSettings(), jobsDir);
  return { videoId: r.videoId, skipped: r.existing };
}
