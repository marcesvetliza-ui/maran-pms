import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { checkStorage } from "./storage-check";

const exec = promisify(execFile), prefix = "XENIA_ASSISTANT_BACKUP_", bucket = "fixture-r2-only";
const fixture: NodeJS.ProcessEnv = { NODE_ENV: "test", [prefix + "ENABLED"]: "false",
  [prefix + "ACCESS_KEY_ID"]: "a".repeat(32), [prefix + "SECRET_ACCESS_KEY"]: "b".repeat(64),
  [prefix + "ENCRYPTION_KEY"]: Buffer.alloc(32, 42).toString("base64"), [prefix + "BUCKET"]: bucket,
  ASSISTANT_DATABASE_URL: "INVALID_SOURCE_MUST_NOT_BE_READ",
  [prefix + "HEALTH_URL"]: "INVALID_HEALTH_MUST_NOT_BE_READ" };

type Mode = "empty" | "object" | "denied" | "bad-signature" | "unavailable" | "redirect" | "wrong-bucket" | "timeout";
async function provider(mode: Mode = "empty") {
  const requests: { method: string; url: URL; headers: string }[] = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method!, url: new URL(req.url!, "http://fixture.invalid"), headers: JSON.stringify(req.headers) });
    if (mode === "timeout") return;
    const errors: Partial<Record<Mode, [number, string]>> = { denied: [403, "AccessDenied"],
      "bad-signature": [403, "SignatureDoesNotMatch"], unavailable: [503, "ServiceUnavailable"],
      redirect: [301, "PermanentRedirect"] };
    res.setHeader("Content-Type", "application/xml");
    if (errors[mode]) {
      const [status, code] = errors[mode]!;
      if (mode === "redirect") res.setHeader("x-amz-bucket-region", "us-east-1");
      res.writeHead(status);
      res.end(`<Error><Code>${code}</Code><Message>PRIVATE_ERROR_SENTINEL_${fixture[prefix + "SECRET_ACCESS_KEY"]}</Message><RequestId>PRIVATE_REQUEST_SENTINEL</RequestId></Error>`);
      return;
    }
    res.end(`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${mode === "wrong-bucket" ? "different-fixture" : bucket}</Name><IsTruncated>false</IsTruncated><KeyCount>${mode === "object" ? 1 : 0}</KeyCount>${mode === "object" ? "<Contents><Key>PRIVATE_OBJECT_NAME_ONLY</Key><Size>42</Size></Contents>" : ""}</ListBucketResult>`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { requests, env: { ...fixture, [prefix + "ENDPOINT"]: `http://127.0.0.1:${(server.address() as any).port}` },
    close: () => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }) };
}

function privateOutput(report: unknown) {
  const output = JSON.stringify(report);
  for (const name of ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY", "ENCRYPTION_KEY"])
    assert.equal(output.includes(fixture[prefix + name]!), false);
  for (const value of ["PRIVATE_ERROR_SENTINEL", "PRIVATE_OBJECT_NAME_ONLY", "PRIVATE_REQUEST_SENTINEL", bucket])
    assert.equal(output.includes(value), false);
}

test("one signed listing verifies read access for an empty bucket without any source configuration", async () => {
  const f = await provider();
  try {
    const result = await checkStorage(f.env);
    assert.deepEqual(result, { status: "storage_read_access_verified", verification: "read_only", backupEnabled: false, writesPerformed: 0 });
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].method, "GET");
    assert.equal(f.requests[0].url.pathname, "/" + bucket + "/");
    assert.equal(f.requests[0].url.searchParams.get("list-type"), "2");
    assert.equal(f.requests[0].url.searchParams.get("max-keys"), "1");
    assert.match(f.requests[0].headers, /AWS4-HMAC-SHA256/);
    assert.equal(f.requests[0].headers.includes(fixture[prefix + "SECRET_ACCESS_KEY"]!), false);
    assert.equal(f.requests[0].headers.includes(fixture[prefix + "ENCRYPTION_KEY"]!), false);
    privateOutput(result);
  } finally { await f.close(); }
});

test("a listed object is never downloaded, changed, or named in output", async () => {
  const f = await provider("object");
  try {
    const result = await checkStorage(f.env);
    assert.equal(result.status, "storage_read_access_verified");
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].method, "GET");
    privateOutput(result);
  } finally { await f.close(); }
});

test("disabled format validation refuses missing, malformed, or enabled credentials before any request", async () => {
  const f = await provider();
  try {
    for (const patch of [{ [prefix + "ENABLED"]: "true" }, { [prefix + "SECRET_ACCESS_KEY"]: "cut…" },
      { [prefix + "ACCESS_KEY_ID"]: undefined }, { [prefix + "ENCRYPTION_KEY"]: "incorrect" }]) {
      const result = await checkStorage({ ...f.env, ...patch });
      assert.equal(result.status, "secrets_need_attention");
      privateOutput(result);
    }
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test("production credentials cannot be sent to arbitrary, insecure, credential-bearing, or non-root endpoints", async () => {
  const f = await provider();
  try {
    const host = "c".repeat(32) + ".r2.cloudflarestorage.com";
    for (const endpoint of [f.env[prefix + "ENDPOINT"], "https://example.invalid", "http://" + host,
      "https://" + host + ".example.invalid", "https://fixture:private@" + host, "https://" + host + ":444",
      "https://" + host + "/bucket", "https://" + host + "?token=PRIVATE", "https://" + host + "#PRIVATE"]) {
      await assert.rejects(() => checkStorage({ ...f.env, NODE_ENV: "production", [prefix + "ENDPOINT"]: endpoint }), /R2_ENDPOINT_CONFIGURATION/);
    }
    await assert.rejects(() => checkStorage({ ...f.env, [prefix + "BUCKET"]: bucket + "\n" }), /R2_BUCKET_CONFIGURATION/);
    await assert.rejects(() => checkStorage({ ...f.env, [prefix + "REGION"]: "us-east-1" }), /R2_REGION_CONFIGURATION/);
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test("authentication, permission, temporary provider and redirect errors are redacted and never retried", async () => {
  for (const [mode, code] of [["bad-signature", "R2_CREDENTIALS_REJECTED"], ["denied", "R2_ACCESS_DENIED"],
    ["unavailable", "R2_REQUEST_FAILED"], ["redirect", "R2_REQUEST_FAILED"]] as const) {
    const f = await provider(mode);
    try {
      const result = await checkStorage(f.env);
      assert.equal(result.status, "storage_read_access_not_verified");
      assert.equal("code" in result ? result.code : undefined, code);
      assert.equal(f.requests.length, 1);
      assert.equal(f.requests[0].method, "GET");
      privateOutput(result);
    } finally { await f.close(); }
  }
});

test("an unexpected bucket response cannot be reported as verified", async () => {
  const f = await provider("wrong-bucket");
  try {
    const result = await checkStorage(f.env);
    assert.equal(result.status, "storage_read_access_not_verified");
    assert.equal("code" in result ? result.code : undefined, "R2_RESPONSE_UNEXPECTED");
    assert.equal(f.requests.length, 1);
    privateOutput(result);
  } finally { await f.close(); }
});

test("a stalled request ends at its deadline without retrying or exposing diagnostics", async () => {
  const f = await provider("timeout");
  try {
    const result = await checkStorage(f.env, { requestMs: 100 });
    assert.equal(result.status, "storage_read_access_not_verified");
    assert.equal("code" in result ? result.code : undefined, "R2_REQUEST_TIMED_OUT");
    assert.ok(f.requests.length <= 1);
    privateOutput(result);
  } finally { await f.close(); }
});

test("the compiled read-only command requires neither a source URL nor a published application revision", async () => {
  const f = await provider();
  try {
    const result = await exec(process.execPath, [fileURLToPath(new URL("./dist/backup.mjs", import.meta.url)), "check-storage"],
      { env: { PATH: process.env.PATH, ...f.env }, timeout: 5000 });
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, "storage_read_access_verified");
    assert.equal(result.stderr, "");
    assert.equal(f.requests.length, 1);
    privateOutput(report);
  } finally { await f.close(); }
});
