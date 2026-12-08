import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["pg", "express", "pg-native", "@openai/codex-sdk"],
  banner: {
    js: "import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);",
  },
};
for (const name of ["server", "prototype.test"])
  await build({
    ...common,
    entryPoints: [path.join(here, "src", name + ".ts")],
    outfile: path.join(here, "dist", name + ".mjs"),
  });
await build({ ...common, entryPoints: [path.join(repo, 'services/programming-assistant/agent/integration.test.ts')], outfile: path.join(here, 'dist/demo-integration.test.mjs') });
const baseline = process.env.XENIA_AGENT_SOURCE_ROOT;
if (!baseline)
  throw Error("Indicar XENIA_AGENT_SOURCE_ROOT con la revisión A congelada.");
const expectedRevision = "6563a3d93dede3594a4cc9c68d9a32eb6c90213f";
const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], {cwd: baseline, encoding: "utf8"}).trim();
const sourceChanges = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {cwd: baseline, encoding: "utf8"}).trim();
if (sourceRevision !== expectedRevision || sourceChanges)
  throw Error("La referencia A debe conservar el commit congelado y estar limpia.");
await build({
  ...common,
  entryPoints: [
    path.join(baseline, "services/programming-assistant/service.ts"),
  ],
  nodePaths: [path.join(repo, "node_modules")],
  outfile: path.join(here, "dist/baseline-service.mjs"),
});
mkdirSync(path.join(here, "dist/public"), { recursive: true });
await build({
  entryPoints: [path.join(here, "src/web.tsx")],
  outfile: path.join(here, "dist/public/app.js"),
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  jsx: "automatic",
  alias: {
    "@": path.join(repo, "client/src"),
    "@shared": path.join(repo, "shared"),
  },
});
execFileSync(
  path.join(repo, "node_modules/.bin/tailwindcss"),
  [
    "-i",
    path.join(repo, "client/src/index.css"),
    "-o",
    path.join(here, "dist/public/app.css"),
    "--content",
    path.join(repo, "client/src/**/*.{ts,tsx}") +
      "," +
      path.join(here, "src/web.tsx"),
  ],
  { cwd: repo, stdio: "inherit" },
);
