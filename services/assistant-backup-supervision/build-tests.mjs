import { build } from "esbuild";
await build({ entryPoints: ["services/assistant-backup-supervision/monitor.test.ts"], outfile: "dist/assistant-backup-supervision/monitor.test.cjs",
  bundle: true, platform: "node", format: "cjs", target: "node22", sourcemap: false,
  nodePaths: [new URL("./node_modules", import.meta.url).pathname] });
