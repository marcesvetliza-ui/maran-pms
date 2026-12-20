import { build } from 'esbuild';
await build({ entryPoints: { runner: new URL('./runner.ts', import.meta.url).pathname, worker: new URL('./worker.ts', import.meta.url).pathname },
  outdir: new URL('./dist', import.meta.url).pathname, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external' });
