import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";
const out = process.argv[2] || "dist/functional";
await mkdir(out, { recursive: true });
await build({ entryPoints: { "xenia-functional-drill": "script/xenia-control-functional-restore.ts", "xenia-functional-worker": "script/xenia-control-functional-worker.ts" },
  outdir: out, outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm", packages: "external",
  define: { __BUILD_REVISION__: JSON.stringify("04c58427d484a8d48de59148f49c1fe9e57dd6e1") } });
await cp("server/xenia-control/public", out + "/public", { recursive: true });
