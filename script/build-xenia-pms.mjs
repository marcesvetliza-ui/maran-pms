import { execFileSync } from "node:child_process";
import { mkdir, writeFile, rm, copyFile } from "node:fs/promises";
import { build } from "esbuild";
import { exportXeniaPmsSchema } from "./xenia-pms-schema.mjs";

if (!process.argv.includes("--schema-only")) {
  execFileSync(process.execPath, ["--import", "tsx", "script/build.ts"], {
    stdio: "inherit",
    env: { ...process.env, VITE_XENIA_PMS_QA: "true", VITE_SENTRY_DSN: "" },
  });
  await rm("dist/public/maran-suite-system.zip", { force: true });
  await rm("dist/public/maran-suite-codigo.zip", { force: true });
  await rm("dist/server/assets", { recursive: true, force: true });
  await mkdir("dist/server/assets", { recursive: true });
  await copyFile(
    "server/xenia-control/public/branding/xenia-horizontal.png",
    "dist/server/assets/hotel-logo.png",
  );
  await copyFile(
    "server/xenia-control/public/branding/xenia-icon.png",
    "dist/public/favicon.png",
  );
}
await mkdir("dist/xenia-pms", { recursive: true });
const schema = exportXeniaPmsSchema();
await writeFile("dist/xenia-pms/schema.sql", schema);
let revision=process.env.RAILWAY_GIT_COMMIT_SHA||process.env.BUILD_COMMIT_SHA||'';
if(!/^[a-f0-9]{40}$/.test(revision)){
  try{revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{revision='development';}
}
await build({
  entryPoints: {'commercial-reports':"server/xenia-pms/commercial-reports-cli.ts",setup:"server/xenia-pms/setup.ts",recovery:"server/xenia-pms/recovery-cli.ts",supervision:"server/xenia-pms/supervision-cli.ts",'core-model-upgrade':"server/xenia-pms/core-model-cli.ts",'commercial-modules':"server/xenia-pms/commercial-cli.ts",'daily-report':"server/xenia-pms/daily-report-cli.ts",'operational-modules':"server/xenia-pms/operational-modules-cli.ts",'operational-profiles':"server/xenia-pms/operational-profiles-cli.ts"},
  outdir: "dist/xenia-pms",
  platform: "node",
  format: "esm",
  bundle: true,
  packages: "external",
  sourcemap: true,
  define:{__BUILD_REVISION__:JSON.stringify(revision)},
});
await build({entryPoints:{offsite:'server/xenia-backup/offsite-cli.ts','assistant-evidence':'server/xenia-backup/assistant-evidence.ts'},outdir:'dist/xenia-backup',bundle:true,platform:'node',format:'esm',packages:'external',sourcemap:true,
  define:{__BUILD_REVISION__:JSON.stringify(revision)}});
console.log("Esquema y preparación del PMS de pruebas compilados.");
