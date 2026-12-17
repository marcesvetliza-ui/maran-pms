"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const policy = require("./xenia-ensayo-preflight.cjs");
const compiled = readFileSync(path.join(__dirname, "xenia-ensayo-circuit.cjs"), "utf8");
const env = () => ({ RAILWAY_PROJECT_ID: policy.TARGET.projectId, RAILWAY_ENVIRONMENT_ID: policy.TARGET.environmentId,
  RAILWAY_SERVICE_NAME: "xenia-ensayo-circuito-20261216", ENSAYO_AUTHORIZATION: "XENIA_ENSAYO_20261215" });
async function run(extra = {}) {
  const requests = [], events = [], logs = [];
  const processStub = { env: { ...env(), ...extra }, exitCode: 0 };
  const fetcher = async url => {
    requests.push(url);
    return { status: 200, json: async () => ({ status: "ok", propertyId: policy.TARGET.propertyId,
      revision: policy.TARGET.revision, mode: "commercial_validation", readyForProduction: false, template: "custom" }) };
  };
  const testPolicy = { ...policy, checkHealth: () => policy.checkHealth(fetcher) };
  const sandbox = {
    process: processStub, URL, Buffer, AbortSignal, setTimeout, clearTimeout,
    console: { log: text => logs.push(JSON.parse(text)) },
    require(name) {
      if (name === "node:assert/strict") return assert;
      if (name === "./xenia-ensayo-preflight.cjs") return testPolicy;
      if (name === "node:fs/promises") return { mkdir: async () => { events.push("filesystem-write"); throw Error("Filesystem writes forbidden in inspect"); } };
      if (name === "@playwright/test") return {
        chromium: { launch: async () => { events.push("browser-launch"); throw Error("Browser launch forbidden in inspect"); } },
        expect() { events.push("browser-expect"); throw Error("Browser use forbidden in inspect"); },
      };
      throw Error("Unexpected module in trial entry: " + name);
    },
  };
  await vm.runInNewContext(compiled, sandbox, { timeout: 1000, filename: "trial-entry.cjs" });
  return { requests, events, logs, exitCode: processStub.exitCode };
}
test("the compiled default entry reads health only and never starts a browser or writes files", async () => {
  const result = await run();
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.requests, [policy.TARGET.private + "/healthz", policy.TARGET.pms + "/healthz"]);
  assert.deepEqual(result.events, []);
  const final = result.logs.at(-1);
  assert.equal(final.status, "xenia_ensayo_preflight_verified");
  assert.equal(final.authenticated, false); assert.equal(final.operationalWrites, 0);
  assert.equal(final.providerCalls, 0);
  assert.ok(!result.logs.some(row => row.status === "xenia_ensayo_phase_verified"));
});
test("the compiled entry rejects broad credentials before making any request and does not log them", async () => {
  const canary = "fictional-owner-password-never-print";
  const result = await run({ OWNER_PASSWORD: canary });
  assert.equal(result.exitCode, 1); assert.deepEqual(result.requests, []); assert.deepEqual(result.events, []);
  assert.equal(result.logs.at(-1).code, "ENSAYO_BROAD_CREDENTIALS");
  assert.equal(JSON.stringify(result.logs).includes(canary), false);
});
test("requesting a mutating phase with missing credentials fails before health or browser use", async () => {
  const result = await run({ ENSAYO_PHASE: "operate" });
  assert.equal(result.exitCode, 1); assert.deepEqual(result.requests, []); assert.deepEqual(result.events, []);
  assert.equal(result.logs.at(-1).code, "ENSAYO_CREDENTIALS_MISSING");
});
