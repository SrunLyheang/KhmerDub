import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addMusic, isMusicName, listMusic, musicArgs, musicFilter, musicLabels, muxSound, withSoundFile } from './music.js';
import { evenLoudness } from '../media/loudness.js';
import { defaultOptions, validateOptions } from '../render/options.js';
import { afterDubOnly } from '../testing/testpart.js';
import { run } from '../core/proc.js';

const withMusic = (m: unknown) => {
  const o = structuredClone(defaultOptions) as unknown as { audio: Record<string, unknown> };
  if (m !== undefined) o.audio.music = m;
  return o;
};

test('validateOptions: music absent stays absent; a valid one round-trips; bad names and volumes are rejected', () => {
  assert.equal('music' in validateOptions(withMusic(undefined)).audio, false);
  const ok = { file: 'calm piano.mp3', volume: 0.25 };
  assert.deepEqual(validateOptions(withMusic(ok)).audio.music, ok);
  for (const file of ['../x.mp3', 'a/b.mp3', 'a\\b.mp3', '.hidden.mp3', 'x.exe', 'noext']) {
    assert.throws(() => validateOptions(withMusic({ file, volume: 0.25 })), /audio\.music\.file/, file);
  }
  for (const volume of [0, 1.5, 'loud']) assert.throws(() => validateOptions(withMusic({ file: 'a.mp3', volume })), /audio\.music\.volume/, String(volume));
});

test('afterDubOnly: a change only in audio.music is after-dub; with a voice change it is not', () => {
  const a = structuredClone(defaultOptions);
  const m = structuredClone(a);
  m.audio.music = { file: 'a.mp3', volume: 0.25 };
  assert.equal(afterDubOnly(a, m), true);
  m.voice.pitch = '+10Hz';
  assert.equal(afterDubOnly(a, m), false);
});

test('listMusic: only allowed extensions, sorted; a missing folder is empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-'));
  for (const f of ['b.mp3', 'a.WAV', 'c.txt', '.hidden.mp3', 'd.m4a']) fs.writeFileSync(path.join(dir, f), '');
  assert.deepEqual(listMusic(dir), ['a.WAV', 'b.mp3', 'd.m4a']);
  assert.deepEqual(listMusic(path.join(dir, 'nope')), []);
  assert.equal(isMusicName('x.OGG'), true);
});

test('musicLabels: keeps the order of tracks.json, drops names not in the folder; no or broken file = no notes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-'));
  for (const f of ['a.mp3', 'b.mp3']) fs.writeFileSync(path.join(dir, f), '');
  assert.deepEqual(musicLabels(dir), { free: [], popular: [] });
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify({ free: ['a.mp3', 'gone.mp3'], popular: ['b.mp3', 'a.mp3', 3] }));
  assert.deepEqual(musicLabels(dir), { free: ['a.mp3'], popular: ['b.mp3', 'a.mp3'] });
  fs.writeFileSync(path.join(dir, 'tracks.json'), '{oops');
  assert.deepEqual(musicLabels(dir), { free: [], popular: [] });
});

test('musicFilter: volume, fade 2 s before the end, ducking, and amix that keeps the dub level and length', () => {
  const f = musicFilter(0.4, 60, 44100);
  assert.match(f, /volume=0.4/);
  assert.match(f, /afade=t=out:st=58\.000:d=2/);
  assert.match(f, /sidechaincompress/);
  assert.match(f, /amix=inputs=2:duration=first:normalize=0/);
  assert.match(f, /aresample=44100/);
});

test('a part without sound.json mixes with the same ffmpeg line as before (looped, pinned)', () => {
  assert.equal(musicFilter(0.4, 60, 44100), [
    '[1:a]volume=0.4,aresample=44100,aformat=channel_layouts=stereo,afade=t=out:st=58.000:d=2[m]',
    '[2:a]aresample=44100,aformat=channel_layouts=stereo[key]',
    '[m][key]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=400[duck]',
    '[0:a]aresample=44100,aformat=channel_layouts=stereo[dub]',
    '[dub][duck]amix=inputs=2:duration=first:normalize=0[a]',
  ].join(';'));
  assert.deepEqual(musicArgs('d.mp4', 't.mp3', 'k.m4a', 'F', true, ['out']), ['-y', '-nostats', '-hide_banner', '-i', 'd.mp4', '-stream_loop', '-1', '-i', 't.mp3', '-i', 'k.m4a', '-filter_complex', 'F', 'out']);
  assert.deepEqual(musicArgs('d.mp4', 't.mp3', 'k.m4a', 'F', false, ['out']), ['-y', '-nostats', '-hide_banner', '-i', 'd.mp4', '-i', 't.mp3', '-i', 'k.m4a', '-filter_complex', 'F', 'out']);
});

test('loop off fades at the track\'s end (or the part\'s, if first) and pads with silence', () => {
  assert.match(musicFilter(0.3, 298, 44100, 'stereo', 130), /^\[1:a\]volume=0\.3,aresample=44100,aformat=channel_layouts=stereo,afade=t=out:st=128\.000:d=2,apad=whole_dur=298\.000\[m\];/);
  assert.match(musicFilter(0.3, 60, 44100, 'stereo', 200), /afade=t=out:st=58\.000:d=2,apad=whole_dur=60\.000\[m\]/);
});

async function level(file: string, ss: number, t: number): Promise<number> {
  const err: string[] = [];
  await run('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(ss), '-t', String(t), '-i', file, '-vn', '-af', 'highpass=f=800,highpass=f=800,highpass=f=800,volumedetect', '-f', 'null', '-'], { onStderrLine: (l) => err.push(l) });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(err.join('\n'))![1]);
}

test('addMusic: same length as the dub, track louder in the voice gaps than under the voice, rerun reuses, missing file throws', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addmusic-'));
  const musicDir = path.join(dir, 'music');
  fs.mkdirSync(musicDir);
  const voice = path.join(dir, 'km.wav');
  const dub = path.join(dir, 'ep01.mp4');
  const gap = "volume=0:enable='between(t,2,4)'";
  const make = async (args: string[]) => assert.equal((await run('ffmpeg', ['-y', '-hide_banner', '-nostats', ...args])).code, 0);
  await make(['-f', 'lavfi', '-i', 'sine=f=440:d=6:r=44100', '-af', gap, '-ac', '2', voice]);
  await make(['-f', 'lavfi', '-i', 'testsrc=d=6:s=160x120:r=10', '-i', voice, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dub]);
  await make(['-f', 'lavfi', '-i', 'sine=f=880:d=3:r=44100', '-ac', '2', path.join(musicDir, 'track.wav')]); // 3 s: must loop to fill 6 s

  const out = await addMusic(dub, 'track.wav', 1, voice, musicDir);
  const dur: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { onStdoutLine: (l) => dur.push(l) });
  const dubDur: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', dub], { onStdoutLine: (l) => dubDur.push(l) });
  assert.ok(Math.abs(Number(dur[0]) - Number(dubDur[0])) < 0.05, `${dur[0]} vs ${dubDur[0]}`);
  assert.ok((await level(out, 3, 0.8)) > (await level(out, 0.5, 1)) + 3, 'track should dip under the voice');

  const before = fs.statSync(out).mtimeMs;
  assert.equal(await addMusic(dub, 'track.wav', 1, voice, musicDir), out);
  assert.equal(fs.statSync(out).mtimeMs, before);
  await addMusic(dub, 'track.wav', 0.5, voice, musicDir);
  assert.ok(fs.statSync(out).mtimeMs > before);
  await assert.rejects(addMusic(dub, 'gone.mp3', 1, voice, musicDir), /music: gone\.mp3 is not in app\/music\//);
});

test('addMusic with loop off plays the track once, then silence; looped fills the part', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addmusic-once-'));
  const musicDir = path.join(dir, 'music');
  fs.mkdirSync(musicDir);
  const voice = path.join(dir, 'km.wav');
  const dub = path.join(dir, 'ep01.mp4');
  const make = async (args: string[]) => assert.equal((await run('ffmpeg', ['-y', '-hide_banner', '-nostats', ...args])).code, 0);
  await make(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '10', voice]);
  await make(['-f', 'lavfi', '-i', 'testsrc=d=10:s=160x120:r=10', '-i', voice, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dub]);
  await make(['-f', 'lavfi', '-i', 'sine=f=880:d=4:r=44100', '-ac', '2', path.join(musicDir, 'track.wav')]);

  const once = await addMusic(dub, 'track.wav', 1, voice, musicDir, 'sound', false);
  assert.ok((await level(once, 0.5, 1)) > -45, 'the track plays at the start');
  assert.ok((await level(once, 6, 3)) < -70, 'silence after the track ends');
  const dur: string[] = [];
  await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', once], { onStdoutLine: (l) => dur.push(l) });
  assert.ok(Math.abs(Number(dur[0]) - 10) < 0.1, `as long as the part: ${dur[0]}`);
  const stamp = JSON.parse(fs.readFileSync(`${once}.json`, 'utf8'));
  assert.equal(stamp.loop, false);

  const looped = await addMusic(dub, 'track.wav', 1, voice, musicDir, 'sound');
  assert.ok((await level(looped, 5, 2)) > -45, 'looped: the track plays again after 4 s');
  assert.equal('loop' in JSON.parse(fs.readFileSync(`${looped}.json`, 'utf8')), false);
});

test('kind "sound" writes .music.m4a / .even.m4a with no picture; muxSound joins picture and sound', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mixsound-'));
  try {
    const musicDir = path.join(dir, 'music');
    fs.mkdirSync(musicDir);
    const voice = path.join(dir, 'km.wav');
    const dub = path.join(dir, 'ep01.mp4');
    const make = async (args: string[]) => assert.equal((await run('ffmpeg', ['-y', '-hide_banner', '-nostats', ...args])).code, 0);
    await make(['-f', 'lavfi', '-i', 'sine=f=440:d=4:r=44100', '-ac', '2', voice]);
    await make(['-f', 'lavfi', '-i', 'testsrc=d=4:s=160x120:r=10', '-i', voice, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dub]);
    await make(['-f', 'lavfi', '-i', 'sine=f=880:d=4:r=44100', '-ac', '2', path.join(musicDir, 'track.wav')]);
    const streams = async (f: string) => {
      const s: string[] = [];
      await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', f], { onStdoutLine: (l) => s.push(l.trim()) });
      return s.sort();
    };
    const mixed = await addMusic(dub, 'track.wav', 1, voice, musicDir, 'sound');
    assert.equal(path.basename(mixed), 'ep01.music.m4a');
    assert.deepEqual(await streams(mixed), ['audio']);
    const even = await evenLoudness(mixed, 'sound');
    assert.equal(path.basename(even), 'ep01.music.even.m4a');
    assert.deepEqual(await streams(even), ['audio']);
    const joined = await muxSound(dub, even, withSoundFile(dub));
    assert.equal(path.basename(joined), 'ep01.sound.part.mp4');
    assert.deepEqual(await streams(joined), ['audio', 'video']);
    assert.equal(fs.existsSync(path.join(dir, 'ep01.music.mp4')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scene music: each section plays its own track from its start, neighbours crossfade, one ducking chain', async () => {
  const { sceneMusicFilter } = await import('./music.js');
  const f = sceneMusicFilter([{ start: 0, end: 20 }, { start: 20, end: 40 }, { start: 40, end: 60 }], 0.2, 60, 44100);
  assert.match(f, /\[1:a\]atrim=0:21\.000,asetpts=PTS-STARTPTS,.*,afade=t=out:st=19\.000:d=2\.000,adelay=0:all=1\[s0\]/);
  assert.match(f, /\[2:a\]atrim=0:22\.000,.*afade=t=in:st=0:d=2\.000,afade=t=out:st=20\.000:d=2\.000,adelay=19000:all=1\[s1\]/);
  assert.match(f, /\[3:a\]atrim=0:21\.000,.*afade=t=in:st=0:d=2\.000,adelay=39000:all=1\[s2\]/);
  assert.doesNotMatch(f.split(';')[2]!, /afade=t=out/, 'the last section runs to the end: the bus fades out there');
  assert.match(f, /\[s0\]\[s1\]\[s2\]amix=inputs=3:duration=longest:normalize=0\[bus\]/);
  assert.match(f, /\[4:a\]aresample=44100,aformat=channel_layouts=stereo\[key\]/, 'the voice key comes after the tracks');
  assert.match(sceneMusicFilter([{ start: 0, end: 30 }], 0.2, 30, 44100), /\[s0\]anull\[bus\]/);
});

test('scene music: a real mix has each track in its own section and both at a boundary', async () => {
  const { addSceneMusic } = await import('./music.js');
  const { decodePcm } = await import('./moods.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-'));
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
  for (const [name, hz] of [['low.mp3', 200], ['mid.mp3', 600], ['high.mp3', 1500]] as const) ff(['-f', 'lavfi', '-i', `sine=f=${hz}:d=8`, '-c:a', 'libmp3lame', path.join(dir, name)]);
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=60:r=10', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path.join(dir, 'dub.mp4')]);
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '60', '-c:a', 'aac', path.join(dir, 'km.m4a')]);
  const out = await addSceneMusic(path.join(dir, 'dub.mp4'), [{ file: 'low.mp3', start: 0, end: 20 }, { file: 'mid.mp3', start: 20, end: 40 }, { file: 'high.mp3', start: 40, end: 60 }], 0.5, path.join(dir, 'km.m4a'), dir);
  const power = (x: Float32Array, hz: number) => {
    const w = (2 * Math.PI * hz) / 22050;
    let [s1, s2] = [0, 0];
    for (const v of x) [s1, s2] = [v + 2 * Math.cos(w) * s1 - s2, s1];
    return s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2;
  };
  const at = async (t: number) => {
    const x = await decodePcm(out, t, 1);
    return [200, 600, 1500].map((hz) => power(x, hz));
  };
  const loudest = async (t: number) => {
    const p = await at(t);
    return [200, 600, 1500][p.indexOf(Math.max(...p))];
  };
  assert.equal(await loudest(9), 200);
  assert.equal(await loudest(29), 600);
  assert.equal(await loudest(49), 1500, 'the 8 s track loops to fill its section');
  const edge = await at(19.5);
  assert.ok(edge[0]! > 0.05 * Math.max(...edge) && edge[1]! > 0.05 * Math.max(...edge), 'both tracks play at the boundary');
  const [, , high] = await at(9);
  assert.ok(high! < 0.01 * (await at(9))[0]!, 'the third track is silent in the first section');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('options: AI music validates, old shapes stay byte-identical, bad ones are refused', () => {
  const withMusic = (m: unknown) => ({ ...structuredClone(defaultOptions), audio: { ...defaultOptions.audio, music: m } });
  assert.deepEqual(validateOptions(withMusic({ auto: true, volume: 0.2 })).audio.music, { auto: true, volume: 0.2 });
  assert.deepEqual(validateOptions(withMusic({ auto: true, volume: 0.2, fetch: true })).audio.music, { auto: true, volume: 0.2, fetch: true });
  assert.deepEqual(validateOptions(withMusic({ file: 'a.mp3', volume: 0.15 })).audio.music, { file: 'a.mp3', volume: 0.15 });
  assert.throws(() => validateOptions(withMusic({ auto: false, volume: 0.2 })), /auto: must be true/);
  assert.throws(() => validateOptions(withMusic({ auto: true, volume: 0.2, file: 'a.mp3' })), /file: unknown option/);
  assert.throws(() => validateOptions(withMusic({ auto: true, volume: 0.2, fetch: false })), /fetch/);
  assert.throws(() => validateOptions(withMusic({ auto: true, volume: 3 })), /volume/);
  assert.equal(JSON.stringify(validateOptions(structuredClone(defaultOptions))), JSON.stringify(validateOptions(validateOptions(structuredClone(defaultOptions)))));
});

test('unit 142 mergeSpeech: overlapping and touching stretches merge; a Khmer gap with Chinese speech stays speech', async () => {
  const { mergeSpeech } = await import('./music.js');
  assert.deepEqual(mergeSpeech([{ start: 0, end: 2 }, { start: 1, end: 3 }], [{ start: 3, end: 4 }, { start: 6, end: 7 }]), [{ start: 0, end: 4 }, { start: 6, end: 7 }]);
  const km = [{ start: 2, end: 5 }, { start: 10, end: 12 }];
  const zh = [{ start: 6, end: 9 }];
  assert.deepEqual(mergeSpeech(km, zh), [{ start: 2, end: 5 }, { start: 6, end: 9 }, { start: 10, end: 12 }]);
});

test('unit 142 bedWindows: a gap of 1.4 s stays dipped, 1.5 s rises; near either end the dip runs to the end', async () => {
  const { bedWindows } = await import('./music.js');
  assert.deepEqual(bedWindows([{ start: 5, end: 8 }, { start: 9.4, end: 12 }], 30), [{ start: 5, end: 12 }]);
  assert.deepEqual(bedWindows([{ start: 5, end: 8 }, { start: 9.5, end: 12 }], 30), [{ start: 5, end: 8 }, { start: 9.5, end: 12 }]);
  assert.deepEqual(bedWindows([{ start: 1, end: 3 }], 30), [{ start: 0, end: 3 }]);
  assert.deepEqual(bedWindows([{ start: 0, end: 3 }, { start: 20, end: 29 }], 30), [{ start: 0, end: 3 }, { start: 20, end: 30 }]);
  assert.deepEqual(bedWindows([], 30), []);
});

test('unit 142 bedFilter: full level with no speech, ramps where stated, dipped from 0, padded and never looped', async () => {
  const { bedFilter, BED_DIP } = await import('./music.js');
  assert.equal(bedFilter([], 10, 0.8), 'volume=0.8,apad=whole_dur=10.000');
  const f = bedFilter([{ start: 5, end: 10 }], 30, 0.8);
  assert.match(f, /^volume='0\.8\*\(1-0\.82\*\(clip\(\(t-4\.700\)\/0\.3,0,1\)\*clip\(\(10\.800-t\)\/0\.8,0,1\)\)\)':eval=frame,apad=whole_dur=30\.000$/);
  assert.equal(BED_DIP, 0.18);
  assert.match(bedFilter([{ start: 0, end: 4 }], 30, 1), /clip\(\(t\+0\.300\)\/0\.3,0,1\)/);
  assert.doesNotMatch(f, /loop/);
});

test('unit 142 filters: the bed is one more input and one more bus; without it the music filter is what it was', async () => {
  const { bedOnlyFilter, sceneMusicFilter } = await import('./music.js');
  const bed = { file: 'bg.m4a', speech: [{ start: 5, end: 10 }], level: 0.8 };
  const f = musicFilter(0.4, 60, 44100, 'stereo', undefined, bed);
  assert.match(f, /;\[3:a\]aresample=44100,aformat=channel_layouts=stereo,volume='0\.8\*/);
  assert.match(f, /\[dub\]\[duck\]\[bed\]amix=inputs=3:duration=first:normalize=0\[a\]$/);
  assert.match(sceneMusicFilter([{ start: 0, end: 30 }, { start: 30, end: 60 }], 0.2, 60, 44100, 'stereo', bed), /\[4:a\]aresample[^;]*apad=whole_dur=60\.000\[bed\];\[dub\]\[duck\]\[bed\]amix=inputs=3/);
  assert.equal(musicFilter(0.4, 60, 44100), musicFilter(0.4, 60, 44100, 'stereo', undefined, undefined));
  assert.match(bedOnlyFilter(bed, 60, 48000, 'mono'), /^\[0:a\]aresample=48000,aformat=channel_layouts=mono\[dub\];\[1:a\]aresample=48000,aformat=channel_layouts=mono,volume=.*\[bed\];\[dub\]\[bed\]amix=inputs=2:duration=first:normalize=0\[a\]$/);
});
