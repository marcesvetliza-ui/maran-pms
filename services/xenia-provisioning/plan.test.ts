import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { readXeniaPmsConfig } from "../../server/xenia-pms/config";
import { createProvisioningPlan, PlanError, PMS_REVISION, XENIA_SCOPE, type PlanInput } from "./plan";

const propertyId = "00000000-0000-4000-8000-000000000101";
const otherId = "00000000-0000-4000-8000-000000000103";
function input(mode: PlanInput["mode"] = "commercial_validation"): PlanInput {
  const origin = "https://hotel-plan" + (mode === "commercial_setup" ? ".xeniapms.com" : ".qa.xeniapms.com");
  return {
    version: 1, ...XENIA_SCOPE,
    property: { id: propertyId, organizationId: otherId, name: "Hotel del plan", slug: "hotel-plan", storageKind: "pms", status: "provisioning", modules: ["lodging"] },
    mode, administratorActive: true,
    connection: { propertyId, clientId: "00000000-0000-4000-8000-000000000104", origin, template: "custom", mode },
    databaseBindingId: null, activeRuntimeId: null, features: {},
    inventory: { serviceNames: [], domainOwners: [] },
    reportedAccess: { railwayProjectCredential: true, propertyConnectionSecret: true, dnsAutomation: false },
  };
}
function rejected(value: unknown, code: string) {
  assert.throws(() => createProvisioningPlan(value), error => error instanceof PlanError && error.code === code);
}
test("the review plan is deterministic, stays disabled and cannot mutate its source or future scopes", () => {
  const value = input(), before = JSON.stringify(value), a = createProvisioningPlan(value), b = createProvisioningPlan(value);
  assert.deepEqual(a, b); assert.equal(JSON.stringify(value), before);
  assert.equal(a.executionSupported, false); assert.equal(a.resourcesCreated, 0); assert.equal(a.readyForProduction, false);
  assert.equal(a.configurationReportedReady, true); assert.equal(a.application.source.revision, PMS_REVISION);
  assert.equal(a.database.publicTcp, false); assert.deepEqual(a.database.backupSchedules, ["DAILY", "WEEKLY", "MONTHLY"]);
  assert.deepEqual(a.application.privateBindings, { DATABASE_URL: "$" + "{{" + a.database.name + ".DATABASE_URL}}" });
  a.scope.projectId = "538cff63-57db-4ec8-bee2-515a86bd9431" as typeof a.scope.projectId;
  assert.equal(createProvisioningPlan(value).scope.projectId, XENIA_SCOPE.projectId);
  assert.equal(Object.keys(a.application.variables).some(key => /PASSWORD|TOKEN|SECRET|API_KEY/.test(key)), false);
});
test("all supported modes produce settings accepted by the actual PMS parser with only fixture secrets", () => {
  for (const mode of ["qa", "commercial_setup", "commercial_validation"] as const) {
    const a = createProvisioningPlan(input(mode));
    const cfg = readXeniaPmsConfig({
      ...a.application.variables,
      DATABASE_URL: "postgresql://fixture:fictional@fixture.railway.internal:5432/railway",
      SESSION_SECRET: "session-fixture-" + "x".repeat(40),
      XENIA_PMS_CLIENT_SECRET: "connection-fixture-" + "y".repeat(40),
    })!;
    assert.equal(cfg.mode, mode); assert.equal(cfg.propertyId, propertyId); assert.equal(cfg.propertyName, "Hotel del plan");
    assert.equal(cfg.assistantEnabled, false); assert.equal(cfg.operationsEnabled, mode !== "commercial_setup");
  }
});
test("property-specific features survive planning and incompatible modes are rejected", () => {
  const value = input(); value.features = { housekeeping: true, maintenance: false, dailyReport: true, operationalProfiles: true, commercialModules: false };
  const vars = createProvisioningPlan(value).application.variables;
  assert.equal(vars.XENIA_PMS_HOUSEKEEPING_ENABLED, "true"); assert.equal(vars.XENIA_PMS_MAINTENANCE_ENABLED, "false");
  assert.equal(vars.XENIA_PMS_DAILY_REPORT_ENABLED, "true");
  for (const mode of ["qa", "commercial_setup"] as const) {
    const other = input(mode); other.features = { housekeeping: true };
    rejected(other, "FEATURES_REQUIRE_COMMERCIAL_VALIDATION");
  }
});
test("a missing administrator, connection or credential blocks allocation without inventing private values", () => {
  const value = input(); value.administratorActive = false; value.connection = null;
  value.reportedAccess.railwayProjectCredential = false; value.reportedAccess.propertyConnectionSecret = false;
  const a = createProvisioningPlan(value);
  assert.equal(a.configurationReportedReady, false);
  assert.deepEqual(a.blockedBy, ["CUSTOMER_ADMINISTRATOR_REQUIRED", "PROPERTY_CONNECTION_REQUIRED", "PROPERTY_CONNECTION_SECRET_REQUIRED", "XENIA_PROJECT_CREDENTIAL_REQUIRED"]);
  assert.equal(a.tasks.find(task => task.id === "database")!.state, "blocked");
  assert.equal(a.application.variables.XENIA_PMS_CLIENT_ID, undefined);
});
test("Donweb names are complete and actual DNS destinations remain absent until Railway supplies them", () => {
  const a = createProvisioningPlan(input());
  assert.equal(a.dns.cname.name, "hotel-plan.qa.xeniapms.com"); assert.equal(a.dns.cname.value, null);
  assert.equal(a.dns.verificationTxt.name, "_railway-verify.hotel-plan.qa.xeniapms.com");
  assert.equal(a.dns.verificationTxt.value, null); assert.equal(a.dns.overwriteExistingRecords, false);
  assert.equal(a.tasks.find(task => task.id === "dns")!.state, "manual_required");
});
test("resource names include the entire property UUID, remain DNS labels and do not collide after a truncated slug", () => {
  const value = input(); value.property.slug = "hotel-plan-" + "a".repeat(25);
  value.connection!.origin = "https://" + value.property.slug + ".qa.xeniapms.com";
  const a = createProvisioningPlan(value);
  value.property.id = otherId; value.connection!.propertyId = otherId;
  const b = createProvisioningPlan(value);
  assert.notEqual(a.database.name, b.database.name);
  for (const name of [a.database.name, a.application.name, b.database.name])
    assert.ok(/^[a-z0-9-]+$/.test(name) && name.length <= 63);
});
test("Maran, an unrelated environment and unsupported production modes cannot enter this planner", () => {
  rejected({ ...input(), projectId: "538cff63-57db-4ec8-bee2-515a86bd9431" }, "INVALID_PLAN_INPUT");
  rejected({ ...input(), environmentId: otherId }, "INVALID_PLAN_INPUT");
  rejected({ ...input(), mode: "production" }, "INVALID_PLAN_INPUT");
  const value = input(); value.property.status = "active" as "provisioning"; rejected(value, "INVALID_PLAN_INPUT");
});
test("an existing database or runtime requires review instead of replacement or reinitialization", () => {
  rejected({ ...input(), databaseBindingId: otherId }, "EXISTING_INSTALLATION_REQUIRES_REVIEW");
  rejected({ ...input(), activeRuntimeId: otherId }, "EXISTING_INSTALLATION_REQUIRES_REVIEW");
});
test("another property's connection or domain and an unowned resource name cannot be reused", () => {
  let value = input(); value.connection!.propertyId = otherId; rejected(value, "CONNECTION_BELONGS_TO_ANOTHER_PROPERTY");
  value = input(); value.inventory.domainOwners.push({ origin: value.connection!.origin, propertyId: otherId });
  rejected(value, "DOMAIN_BELONGS_TO_ANOTHER_PROPERTY");
  value = input(); value.inventory.serviceNames.push(createProvisioningPlan(value).database.name.toUpperCase());
  rejected(value, "RESOURCE_NAME_EXISTS_REVIEW_REQUIRED");
});
test("private or foreign addresses, aliases and credentials in a connection origin are rejected", () => {
  for (const origin of ["http://127.0.0.1", "http://service.railway.internal", "https://hotel-plan.qa.xeniapms.com/", "https://hotel-plan.qa.xeniapms.com?key=private", "https://user:private@hotel-plan.qa.xeniapms.com", "https://another.qa.xeniapms.com"]) {
    const value = input(); value.connection!.origin = origin; rejected(value, "CONNECTION_CONFIGURATION_MISMATCH");
  }
});
test("unknown secret fields, unsupported modules and control characters are rejected without echoing input", () => {
  const marker = "private-value-must-never-be-logged";
  for (const value of [{ ...input(), DATABASE_URL: marker }, { ...input(), token: marker }]) {
    try { createProvisioningPlan(value); assert.fail("rejected input expected"); }
    catch (error) { assert.ok(error instanceof PlanError); assert.equal(String(error).includes(marker), false); }
  }
  let value = input(); value.property.name = "Hotel\nSESSION_SECRET=private"; rejected(value, "INVALID_PLAN_INPUT");
  value = input(); rejected({ ...value, property: { ...value.property, modules: ["restaurant"] } }, "INVALID_PLAN_INPUT");
});
test("the runnable example is explicitly fictitious and identifies missing prerequisites", async () => {
  const value = JSON.parse(await readFile(new URL("./example.json", import.meta.url), "utf8"));
  const plan = createProvisioningPlan(value);
  assert.equal(plan.property.name, "Hotel de ejemplo del plan"); assert.equal(plan.configurationReportedReady, false);
  assert.equal(plan.executionSupported, false); assert.equal(plan.resourcesCreated, 0);
});
test("the command rejects a private input field without printing its value or producing a plan", async () => {
  const folder = await mkdtemp(join(tmpdir(), "xenia-plan-cli-")), marker = "fictional-private-value-not-for-output";
  try {
    const file = join(folder, "input.json");
    await writeFile(file, JSON.stringify({ ...input(), token: marker }), { mode: 0o600 });
    try {
      execFileSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../../script/xenia-provisioning-plan.mts", import.meta.url)), file], {
        cwd: fileURLToPath(new URL("../../", import.meta.url)), timeout: 10000,
        encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
      });
      assert.fail("a private field must be rejected");
    } catch (error: any) {
      assert.equal(error.status, 1); assert.equal(String(error.stdout), "");
      assert.deepEqual(JSON.parse(String(error.stderr)), { status: "provisioning_plan_rejected", code: "INVALID_PLAN_INPUT" });
      assert.equal(String(error.stderr).includes(marker), false);
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});
