import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultOptions } from '../../../src/render/options.js';
import { musicMissing, withoutMusic } from './loadErrors.js';

test('musicMissing: the track name from the server refusal, with or without a "not loaded:" lead; other errors give null', () => {
  const server = 'options.audio.music.file: The music track "a.mp3" is not in app/music/: add it there or pick another track (Look & sound → Sound).';
  assert.equal(musicMissing(server), 'a.mp3');
  assert.equal(musicMissing(`not loaded: ${server}`), 'a.mp3');
  assert.equal(musicMissing('The music track "Fight (By Beat Brothers) Lyrics.mp3" is not in app/music/'), null);
  assert.equal(musicMissing('options.audio.music.file: The music track "Fight (By Beat Brothers) Lyrics.mp3" is not in app/music/: add it'), 'Fight (By Beat Brothers) Lyrics.mp3');
  assert.equal(musicMissing('options.episodes: need 0 < minRestMin'), null);
  assert.equal(musicMissing('another video is loading'), null);
  assert.equal(musicMissing(''), null);
});

test('withoutMusic removes only the music track', () => {
  const o = structuredClone(defaultOptions);
  o.audio.music = { file: 'x.mp3', volume: 0.2 };
  const next = withoutMusic(o);
  assert.ok(!('music' in next.audio));
  assert.deepEqual({ ...next, audio: { ...next.audio } }, { ...defaultOptions, audio: { ...defaultOptions.audio } });
  assert.equal(o.audio.music?.file, 'x.mp3');
});
