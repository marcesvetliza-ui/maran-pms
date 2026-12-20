import { readFile, stat } from "node:fs/promises";
import { createProvisioningPlan, PlanError } from "../services/xenia-provisioning/plan";

try {
  const file = process.argv[2];
  if (!file || process.argv.length !== 3 || !file.endsWith(".json") || (await stat(file)).size > 65536)
    throw new PlanError("INPUT_JSON_FILE_REQUIRED");
  const plan = createProvisioningPlan(JSON.parse(await readFile(file, "utf8")));
  process.stdout.write(JSON.stringify(plan, null, 2) + "\n");
} catch (error) {
  console.error(JSON.stringify({ status: "provisioning_plan_rejected", code: error instanceof PlanError ? error.code : "INVALID_INPUT_FILE" }));
  process.exitCode = 1;
}
