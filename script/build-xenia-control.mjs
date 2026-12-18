import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";
import {execFileSync} from 'node:child_process';
let revision=process.env.RAILWAY_GIT_COMMIT_SHA || process.env.BUILD_COMMIT_SHA || '';
if(!/^[a-f0-9]{40}$/.test(revision)) {
  try {revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();} catch {revision='development';}
}
if(!/^[a-f0-9]{40}$/.test(revision)) revision='development';
const out = "dist/xenia-control";
await mkdir(out, { recursive: true });
await build({
  entryPoints: {
    index: "server/xenia-control/index.ts",
    setup: "server/xenia-control/setup.ts",
    recovery: "server/xenia-control/recovery-cli.ts",
    operations: "server/xenia-operations/cli.ts",
    "control-backup-monitor": "server/xenia-operations/control-backup-monitor-cli.ts",
  },
  outdir: out,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  sourcemap: true,
  define: {__BUILD_REVISION__: JSON.stringify(revision)},
});
await cp("server/xenia-control/public", out + "/public", { recursive: true });
await build({entryPoints:{offsite:'server/xenia-backup/offsite-cli.ts','assistant-evidence':'server/xenia-backup/assistant-evidence.ts'},outdir:'dist/xenia-backup',bundle:true,platform:'node',format:'esm',packages:'external',sourcemap:true,
  define:{__BUILD_REVISION__:JSON.stringify(revision)}});
console.log("Panel de Xenia compilado en " + out);
