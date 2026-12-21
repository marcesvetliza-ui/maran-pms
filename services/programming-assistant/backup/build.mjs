import { build } from "esbuild";
await build({ entryPoints: [new URL("./cli.ts", import.meta.url).pathname],
  outfile: new URL("./dist/backup.mjs", import.meta.url).pathname,
  bundle: true, platform: "node", format: "esm", target: "node22", packages: "external" });
