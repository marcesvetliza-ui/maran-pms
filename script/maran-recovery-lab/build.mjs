import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { copyFile } from 'node:fs/promises';
const root = fileURLToPath(new URL('../..', import.meta.url));
await build({ absWorkingDir: root, entryPoints: { runner: 'script/maran-recovery-lab/runner.ts', worker: 'script/maran-recovery-lab/worker.ts', 'app-host': 'script/maran-recovery-lab/app-host.ts', fixture: 'script/maran-recovery-lab/fixture.ts', 'prepare-fixture': 'script/ci-migrate.ts' },
  outdir: 'dist/recovery', outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external' });
await copyFile(new URL('./extract.py', import.meta.url), new URL('../../dist/recovery/extract.py', import.meta.url));
await copyFile(new URL('./extract.test.mjs', import.meta.url), new URL('../../dist/recovery/extract.test.mjs', import.meta.url));
