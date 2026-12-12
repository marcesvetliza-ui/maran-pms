import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { checkSecrets } from "./secret-check";

const exec = promisify(execFile), prefix = "XENIA_ASSISTANT_BACKUP_";
// Deliberately synthetic and never used with a provider.
const fixture: NodeJS.ProcessEnv = {
  [prefix + "ENABLED"]: "false",
  [prefix + "ACCESS_KEY_ID"]: "a".repeat(32),
  [prefix + "SECRET_ACCESS_KEY"]: "b".repeat(64),
  [prefix + "ENCRYPTION_KEY"]: Buffer.alloc(32, 42).toString("base64"),
};

test("secret checks distinguish complete format from provider authentication without requiring source configuration", () => {
  const result = checkSecrets(fixture);
  assert.equal(result.status, "secrets_format_valid");
  assert.equal(result.verification, "format_only");
  assert.equal(Object.keys(result.checks).length, 4);
  for (const check of Object.values(result.checks)) assert.equal(check, "valid_format");
  assert.equal(checkSecrets({}).checks[prefix + "ENCRYPTION_KEY"], "missing");
  for (const enabled of [undefined, "true", "FALSE", "false "]) {
    const result = checkSecrets({ ...fixture, [prefix + "ENABLED"]: enabled });
    assert.equal(result.status, "secrets_need_attention");
    assert.equal(result.checks[prefix + "ENABLED"], "must_be_false");
  }
});

test("truncated, masked, quoted, whitespace and noncanonical credentials identify only the affected variable", () => {
  for (const name of ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "ENCRYPTION_KEY"]) {
    const variable = prefix + name, original = fixture[variable]!;
    for (const value of [original.slice(0, -1), original + "x", '"' + original + '"', " " + original,
      original + "\n", "••••••••", original.slice(0, 5) + "...", original.slice(0, 5) + "…"]) {
      const report = checkSecrets({ ...fixture, [variable]: value });
      assert.equal(report.status, "secrets_need_attention");
      assert.equal(report.checks[variable], value.includes("...") || value.includes("…") ? "contains_ellipsis" : "invalid_format");
      for (const [field, check] of Object.entries(report.checks)) if (field !== variable) assert.equal(check, "valid_format");
      assert.equal(JSON.stringify(report).includes(original), false);
      assert.equal(JSON.stringify(report).includes(value), false);
    }
  }
  const aes = fixture[prefix + "ENCRYPTION_KEY"]!;
  assert.equal(checkSecrets({ ...fixture, [prefix + "ENCRYPTION_KEY"]: aes.slice(0, -2) + "p=" }).status, "secrets_need_attention");
});

test("the compiled check command exits once and never logs credentials or tries to validate database or endpoints", async () => {
  const cli = fileURLToPath(new URL("./dist/backup.mjs", import.meta.url));
  const env = { PATH: process.env.PATH, ...fixture, ASSISTANT_DATABASE_URL: "invalid-source-must-never-be-read",
    XENIA_ASSISTANT_BACKUP_ENDPOINT: "invalid-endpoint-must-never-be-read", RESEND_API_KEY: "FICTITIOUS_MAIL_SECRET_ONLY" };
  const good = await exec(process.execPath, [cli, "check-secrets"], { env, timeout: 5000 });
  assert.equal(JSON.parse(good.stdout).status, "secrets_format_valid");
  assert.equal(good.stderr, "");
  let failed = false;
  try { await exec(process.execPath, [cli, "check-secrets"], { env: { ...env, [prefix + "SECRET_ACCESS_KEY"]: "cut…" }, timeout: 5000 }); }
  catch (error: any) {
    failed = true;
    assert.equal(error.code, 1);
    const result = JSON.parse(error.stdout);
    assert.equal(result.status, "secrets_need_attention");
    assert.equal(result.checks[prefix + "SECRET_ACCESS_KEY"], "contains_ellipsis");
    assert.equal(error.stderr, "");
  }
  assert.equal(failed, true);
  const output = good.stdout + good.stderr;
  for (const value of Object.values(fixture)) if (value && value !== "false") assert.equal(output.includes(value), false);
  assert.equal(output.includes(env.RESEND_API_KEY), false);
  const disabled = await exec(process.execPath, [cli, "once"], { env, timeout: 5000 });
  assert.deepEqual(JSON.parse(disabled.stdout), { status: "disabled" });
});

test("the separate Railway check uses the dedicated image, terminates, and defines no scheduled job", async () => {
  const config = JSON.parse(await readFile(new URL("../../../railway.xenia-assistant-backup-check.json", import.meta.url), "utf8"));
  assert.equal(config.build.dockerfilePath, "services/programming-assistant/backup/Dockerfile");
  assert.equal(config.deploy.startCommand, "timeout -k 5s 15s node backup.mjs check-secrets");
  assert.equal(config.deploy.restartPolicyType, "NEVER");
  assert.equal(config.deploy.numReplicas, 1);
  assert.equal("cronSchedule" in config.deploy, false);
});
