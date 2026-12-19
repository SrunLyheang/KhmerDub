import type { Options } from '../api/types.js';

export function musicMissing(error: string): string | null {
  const m = /options\.audio\.music\.file: The music track "(.+)" is not in app\/music\//.exec(error);
  return m ? m[1]! : null;
}

export function withoutMusic(o: Options): Options {
  const next = structuredClone(o);
  delete next.audio.music;
  return next;
}
