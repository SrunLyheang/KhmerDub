import fs from 'node:fs';
import path from 'node:path';

// The Windows preload: runs the fake only inside a node.exe that was linked into this bin folder, then exits before
// Node tries to load the program's own first argument (`run` for uv) as a script.
const PRELOAD = `const path = require('path'), fs = require('fs');
const fake = path.join(__dirname, path.basename(process.execPath, '.exe') + '.fake.cjs');
if (path.dirname(process.execPath) === __dirname && fs.existsSync(fake)) {
  require(fake);
  process.exit(process.exitCode ?? 0);
}
`;

// Script: CommonJS for Node that reads its arguments from process.argv (the last one is the same on every system) and
// finishes synchronously. On the Mac and Linux this is the file it always was: a `#!/usr/bin/env node` script named
// `name`. Windows runs no shebang files and spawn finds only.exe/.com there, so node.exe itself is linked in as
// `name.exe` and the script is preloaded into it through NODE_OPTIONS (set by useFakeBin).
export function fakeProgram(bin: string, name: string, script: string, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') {
    fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
    return;
  }
  const exe = path.join(bin, `${name}.exe`);
  try {
    fs.linkSync(process.execPath, exe);
  } catch {
    fs.copyFileSync(process.execPath, exe);
  }
  fs.writeFileSync(path.join(bin, `${name}.fake.cjs`), script.replace(/^#!.*\n/, ''));
  fs.writeFileSync(path.join(bin, 'fake-preload.cjs'), PRELOAD);
}

// Puts bin first on PATH (and, on Windows, the preload into NODE_OPTIONS) for this process's children. Returns the
// undo.
export function useFakeBin(bin: string, platform: NodeJS.Platform = process.platform): () => void {
  const old = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS };
  process.env.PATH = `${bin}${path.delimiter}${old.PATH}`;
  // NODE_OPTIONS reads \ as an escape, so the preload's path is given with / (which Windows takes too).
  if (platform === 'win32') process.env.NODE_OPTIONS = `${old.NODE_OPTIONS ?? ''} --require "${path.join(bin, 'fake-preload.cjs').replace(/\\/g, '/')}"`.trim();
  return () => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
