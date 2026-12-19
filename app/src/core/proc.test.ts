import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { commandLength, filtersToFiles, MAX_WIN_COMMAND, run, stopTree } from './proc.js';

const node = (code: string, ...extra: string[]) => run(process.execPath, ['-e', code, ...extra]);

test('returns exit code without throwing', async () => {
  assert.equal((await node('process.exit(3)')).code, 3);
});

test('streams stdout and stderr lines, keeps a stderr tail', async () => {
  const out: string[] = [];
  const r = await run(process.execPath, ['-e', 'console.log("a\\nb"); console.error("e1\\ne2")'], { onStdoutLine: (l) => out.push(l) });
  assert.deepEqual(out, ['a', 'b']);
  assert.deepEqual(r.stderrTail, ['e1', 'e2']);
});

test('stderr tail is capped at 40 lines', async () => {
  const r = await node('for (let i=0;i<100;i++) console.error("l"+i)');
  assert.equal(r.stderrTail.length, 40);
  assert.equal(r.stderrTail.at(-1), 'l99');
});

test('arguments with spaces and ; arrive unchanged (no shell)', async () => {
  const out: string[] = [];
  const arg = 'a b; echo hacked $(whoami)';
  await run(process.execPath, ['-e', 'console.log(process.argv[1])', arg], { onStdoutLine: (l) => out.push(l) });
  assert.deepEqual(out, [arg]);
});

test('a missing program rejects', async () => {
  await assert.rejects(run('definitely-not-a-program-xyz', []));
});

// Stop kills the whole process tree on Windows (uv's Python would otherwise keep the GPU).

test('stopTree: on the Mac and Linux it sends the signal, as before; no taskkill', { skip: process.platform === 'win32' && 'real signals are Mac/Linux only' }, async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)']);
  const calls: string[][] = [];
  const killer = ((cmd: string, args: string[]) => (calls.push([cmd, ...args]), child)) as unknown as typeof spawn;
  const closed = new Promise<NodeJS.Signals | null>((r) => child.on('close', (_c, sig) => r(sig)));
  stopTree(child, 'SIGINT', 'darwin', killer);
  assert.equal(await closed, 'SIGINT');
  assert.deepEqual(calls, []);
});

test('stopTree: on Windows it runs taskkill /pid <pid> /T /F', () => {
  const calls: string[][] = [];
  const fake = { pid: 4242, exitCode: null, kill: () => assert.fail('no signal on Windows') } as unknown as ChildProcess;
  const killer = ((cmd: string, args: string[]) => (calls.push([cmd, ...args]), { on: () => undefined })) as unknown as typeof spawn;
  stopTree(fake, 'SIGINT', 'win32', killer);
  assert.deepEqual(calls, [['taskkill', '/pid', '4242', '/T', '/F']]);
  stopTree({ pid: 1, exitCode: 0 } as unknown as ChildProcess, 'SIGINT', 'win32', killer);
  assert.equal(calls.length, 1);
});

// -- Windows' 32,767-character command line ---
test('filtersToFiles: a too-long ffmpeg command has its longest filters moved to files, longest first, until it fits', () => {
  const saved: string[] = [];
  const save = (text: string) => { saved.push(text); return `C:\\tmp\\f${saved.length - 1}.txt`; };
  const big = 'v'.repeat(20_000);
  const mid = 'a'.repeat(15_000);
  const args = ['-y', '-i', 'in.mp4', '-vf', big, '-af', mid, 'out.mp4'];
  assert.ok(commandLength('ffmpeg', args) > MAX_WIN_COMMAND);
  assert.deepEqual(filtersToFiles('ffmpeg', args, save), ['-y', '-i', 'in.mp4', '-/vf', 'C:\\tmp\\f0.txt', '-af', mid, 'out.mp4']);
  assert.deepEqual(saved, [big]);
  const huge = ['-i', 'a', '-filter_complex', 'x'.repeat(35_000), '-af', 'y'.repeat(35_000), 'o'];
  assert.deepEqual(filtersToFiles('C:\\ffmpeg\\bin\\ffmpeg.exe', huge, save), ['-i', 'a', '-/filter_complex', 'C:\\tmp\\f1.txt', '-/af', 'C:\\tmp\\f2.txt', 'o']);
});

test('filtersToFiles: a command that fits, or a program that is not ffmpeg, is left exactly as given', () => {
  const save = () => assert.fail('nothing should be written');
  const short = ['-i', 'in.mp4', '-vf', 'scale=2:2', 'out.mp4'];
  assert.deepEqual(filtersToFiles('ffmpeg', short, save), short);
  const long = ['-vf', 'v'.repeat(40_000)];
  assert.deepEqual(filtersToFiles('ffprobe', long, save), long);
});

test('filtersToFiles: a command still too long once every filter is a file says so instead of failing later', () => {
  assert.throws(() => filtersToFiles('ffmpeg', ['-vf', 'v'.repeat(40_000), '-i', 'x'.repeat(40_000)], () => 'f.txt'), /still \d+ characters/);
});

test('run off Windows: a very long ffmpeg command is passed as given (the Mac and Linux are unchanged)', { skip: process.platform === 'win32' }, async () => {
  const chain = Array.from({ length: 1500 }, () => 'volume=1.0000000000000000000').join(',');
  const r = await run('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=d=0.1', '-af', chain, '-f', 'null', '-']);
  assert.ok(commandLength('ffmpeg', ['-af', chain]) > MAX_WIN_COMMAND);
  assert.equal(r.code, 0, r.stderrTail.join('\n'));
});
