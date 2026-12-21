import { build } from 'esbuild';
await build({
  entryPoints: ['services/programming-assistant/index.ts'],
  outfile: 'assistant.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['pg', 'express', 'pg-native', '@openai/codex-sdk'],
  banner: { js: "import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);" },
});
