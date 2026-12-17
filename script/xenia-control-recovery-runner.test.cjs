"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const script = join(__dirname, "xenia-control-recovery-runner.sh");
const identity = {
 RAILWAY_PROJECT_ID: "04d6392e-514a-4a35-963e-1322c0671eb7",
 RAILWAY_ENVIRONMENT_ID: "4d702160-f43b-4fb4-b47d-d5531cfae523",
 RAILWAY_SERVICE_NAME: "xenia-control-recovery-test-20261217",
 XENIA_CENTRAL_RESTORE_AUTHORIZATION: "CENTRAL_READ_ONLY_ISOLATED_RESTORE_20261217",
};
const source = {
 XENIA_RECOVERY_TEST_SOURCE_HOST: "fixture.railway.internal",
 XENIA_RECOVERY_TEST_SOURCE_USER: "fixture_user",
 XENIA_RECOVERY_TEST_SOURCE_DATABASE: "fixture_database",
 XENIA_RECOVERY_TEST_SOURCE_PASSWORD: "fake-source-password-canary-never-log",
};
function run(extra = {}, path = process.env.PATH) {
 const result = spawnSync("/bin/bash", [script], {
  env: { PATH: path, ...extra }, encoding: "utf8", timeout: 10000, maxBuffer: 65536,
 });
 assert.equal(result.error, undefined);
 assert.equal(result.status, 1);
 assert.equal(result.stderr, "");
 assert.ok(!result.stdout.includes(source.XENIA_RECOVERY_TEST_SOURCE_PASSWORD));
 assert.ok(!result.stdout.includes("central_recovery_runner_started"));
 return result.stdout.trim().split("\n").map(line => JSON.parse(line));
}
function check(env, code) { assert.equal(run(env)[0].check, code); }
test("the entry refuses another project or environment before starting PostgreSQL", () => {
 check({}, "wrong_project_or_environment");
 for (const field of ["RAILWAY_PROJECT_ID", "RAILWAY_ENVIRONMENT_ID"])
  check({ ...identity, [field]: "other" }, "wrong_project_or_environment");
});
test("the entry requires the exact temporary service and authorization", () => {
 check({ ...identity, RAILWAY_SERVICE_NAME: "Xenia-Control" }, "wrong_recovery_service");
 check({ ...identity, XENIA_CENTRAL_RESTORE_AUTHORIZATION: "" }, "authorization_missing");
});
test("missing source references cannot start a local cluster or connect", () => {
 check(identity, "source_references_missing");
 for (const field of Object.keys(source))
  check({ ...identity, ...source, [field]: "" }, "source_references_missing");
});
test("global owner, database and Railway credentials are rejected without logging their values", () => {
 for (const field of ["OWNER_PASSWORD", "OWNER_USERNAME", "XENIA_INITIAL_ADMIN_PASSWORD", "DATABASE_URL", "RAILWAY_TOKEN", "RAILWAY_API_TOKEN"]) {
  const secret = "fixture-unrelated-credential-canary";
  const rows = run({ ...identity, ...source, [field]: secret });
  assert.equal(rows[0].check, "unrelated_credential");
  assert.ok(!JSON.stringify(rows).includes(secret));
 }
});
test("the source must be a private Railway host, without credentials, URLs or extra host syntax", () => {
 for (const host of ["127.0.0.1", "https://fixture.railway.internal", "x@fixture.railway.internal", "fixture.railway.internal.evil", "fixture.railway.internal\nother", "fixture.railway.internal/"])
  check({ ...identity, ...source, XENIA_RECOVERY_TEST_SOURCE_HOST: host }, "private_source_host");
});
test("valid private DNS reaches the separate connection-name guard", () => {
 for (const field of ["XENIA_RECOVERY_TEST_SOURCE_USER", "XENIA_RECOVERY_TEST_SOURCE_DATABASE"])
  for (const name of ["has space", "x;command", "x\nother", "x/other"])
   check({ ...identity, ...source, [field]: name }, "source_connection_names");
});
test("an initialization failure removes its temporary files and reports no secret", () => {
 const bin = mkdtempSync(join(tmpdir(), "xenia-runner-guard-fixture-"));
 try {
  writeFileSync(join(bin, "initdb"), "#!/bin/sh\nexit 42\n", { mode: 0o700 });
  const rows = run({ ...identity, ...source }, bin + ":" + process.env.PATH);
  // GitHub and Cloud execute this test as an unprivileged user.
  assert.equal(rows[0].check, "initialize_isolated_postgres");
  assert.equal(rows.at(-1).status, "central_recovery_runner_cleanup");
  assert.equal(rows.at(-1).temporaryPostgresRemoved, true);
  assert.equal(rows.at(-1).sourceWrites, 0);
 } finally { rmSync(bin, { recursive: true, force: true }); }
});

test("a different PostgreSQL patch cannot reach the source or announce a started runner", () => {
 const bin = mkdtempSync(join(tmpdir(), "xenia-runner-version-fixture-"));
 try {
  for (const name of ["initdb", "pg_ctl", "createdb"])
   writeFileSync(join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  for (const name of ["pg_dump", "pg_restore"])
   writeFileSync(join(bin, name), "#!/bin/sh\nprintf '%s\\n' 'PostgreSQL) 18.6'\n", { mode: 0o700 });
  const rows = run({ ...identity, ...source }, bin + ":" + process.env.PATH);
  assert.equal(rows[0].check, "postgres_client_patch_version");
  assert.equal(rows.at(-1).temporaryPostgresRemoved, true);
 } finally { rmSync(bin, { recursive: true, force: true }); }
});
