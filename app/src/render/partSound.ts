import fs from 'node:fs';
import path from 'node:path';
import { writeTextAtomic } from '../core/atomic.js';
import { checkPartSound, type Options, type PartSound } from './options.js';

export const partSoundFile = (jobDir: string, ep: string) => path.join(jobDir, 'out', ep, 'sound.json');

// The part's sound, or null (no file). A damaged or no longer valid file (bad JSON, a level out of range) is said on
// stderr and ignored: the part is made with the movie's settings. A track removed from app/music/ since it was picked
// is not checked here (no track list), so the render fails on it, as it does for the movie's own track.
export function readPartSound(jobDir: string, ep: string, audio: Options['audio'], voiceOff: boolean): PartSound | null {
  const file = partSoundFile(jobDir, ep);
  if (!fs.existsSync(file)) return null;
  try {
    return checkPartSound(JSON.parse(fs.readFileSync(file, 'utf8')), audio, voiceOff);
  } catch (e) {
    console.error(`sound.json of ${ep} ignored: ${(e as Error).message}`);
    return null;
  }
}

export async function writePartSound(jobDir: string, ep: string, sound: PartSound | null): Promise<void> {
  const file = partSoundFile(jobDir, ep);
  if (!sound) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await writeTextAtomic(file, `${JSON.stringify(sound, null, 2)}\n`);
}
