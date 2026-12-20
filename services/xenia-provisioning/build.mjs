import { build } from "esbuild";

await build({
  entryPoints: ["script/xenia-provisioning-plan.mts"],
  outfile: "dist/xenia-provisioning/plan.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
});
