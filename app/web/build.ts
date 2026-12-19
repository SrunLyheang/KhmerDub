import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(APP, 'dist', 'web');
const watch = process.argv.includes('--watch');

const copyHtml = () => {
  fs.copyFileSync(path.join(APP, 'web', 'index.html'), path.join(OUT, 'index.html'));
  // The Dock icon of "Add to Dock" (Safari uses the touch icon, never the SVG favicon). Master: web/logo.svg.
  fs.copyFileSync(path.join(APP, 'web', 'apple-touch-icon.png'), path.join(OUT, 'assets', 'apple-touch-icon.png'));
};

const options: esbuild.BuildOptions = {
  absWorkingDir: APP,
  entryPoints: { main: 'web/src/main.tsx' },
  bundle: true,
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  outdir: path.join(OUT, 'assets'),
  assetNames: '[name]-[hash]',
  loader: { '.ttf': 'file', '.woff2': 'file' },
  sourcemap: true,
  minify: !watch,
  legalComments: 'none',
  logLevel: 'info',
};

fs.rmSync(OUT, { recursive: true, force: true });

if (!watch) {
  await esbuild.build(options);
  copyHtml();
} else {
  const ctx = await esbuild.context({
    ...options,
    plugins: [
      {
        name: 'copy-html',
        setup(build) {
          build.onEnd(() => {
            copyHtml();
            console.log('page rebuilt: reload the browser');
          });
        },
      },
    ],
  });
  await ctx.watch();
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'serve'], { cwd: APP, stdio: 'inherit' });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.kill('SIGINT');
    void ctx.dispose();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('exit', (code) => {
    void ctx.dispose().finally(() => process.exit(code ?? 0));
  });
}
