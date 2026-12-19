import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeProgram, useFakeBin } from './fakeProgram.js';

const SCRIPT = '#!/usr/bin/env node\nconsole.log(1);\n';

test('fakeProgram on the Mac: the shebang script it always was, and NODE_OPTIONS is left alone', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fakeprog-'));
  const before = process.env.NODE_OPTIONS;
  try {
    fakeProgram(bin, 'uv', SCRIPT, 'darwin');
    assert.deepEqual(fs.readdirSync(bin), ['uv']);
    assert.equal(fs.readFileSync(path.join(bin, 'uv'), 'utf8'), SCRIPT);
    const restore = useFakeBin(bin, 'darwin');
    assert.ok(process.env.PATH!.startsWith(bin + path.delimiter));
    assert.equal(process.env.NODE_OPTIONS, before);
    restore();
    assert.ok(!process.env.PATH!.startsWith(bin));
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test('fakeProgram on Windows: node.exe as uv.exe with the script preloaded, and everything undone after', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fakeprog-'));
  const before = process.env.NODE_OPTIONS;
  try {
    fakeProgram(bin, 'uv', SCRIPT, 'win32');
    assert.deepEqual(fs.readdirSync(bin).sort(), ['fake-preload.cjs', 'uv.exe', 'uv.fake.cjs']);
    assert.equal(fs.readFileSync(path.join(bin, 'uv.fake.cjs'), 'utf8'), 'console.log(1);\n');
    const restore = useFakeBin(bin, 'win32');
    assert.match(process.env.NODE_OPTIONS!, /--require ".*fake-preload\.cjs"$/);
    assert.doesNotMatch(process.env.NODE_OPTIONS!, /\\/);
    restore();
    assert.equal(process.env.NODE_OPTIONS, before);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
