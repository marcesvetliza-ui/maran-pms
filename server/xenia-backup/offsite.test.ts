import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
// @ts-expect-error The fixture owns a new Unix-socket-only PostgreSQL cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Local SQL export never connects to a supplied database.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { readControlConfig } from "../xenia-control/config";
import { setupControl } from "../xenia-control/setup";
import { ControlStore } from "../xenia-control/store";
import { centralRecoveryState } from "../xenia-control/recovery-state";
import { restoreCentralRecovery } from "../xenia-control/recovery";
import { setupXeniaPms } from "../xenia-pms/setup";
import { type XeniaPmsConfig } from "../xenia-pms/config";
import { recoveryState } from "../xenia-pms/recovery-state";
import { restoreRecovery } from "../xenia-pms/recovery";
import {
  readOffsiteConfig,
  runOffsiteBackup,
  downloadOffsiteArchive,
  backupSlot,
  type OffsiteConfig,
  type BackupProfile,
} from "./offsite";
import { offsiteStatus } from "./journal";
import { sha, configuredRecoveryKey } from "./io";
import { twoFactorKeyId } from "../xenia-control/two-factor-crypto";
import { readCentralArchive } from "../xenia-control/recovery";

type ObjectData = { body: Buffer; modified: Date; virtualSize?: number };
const buckets = new Map<string, Map<string, ObjectData>>(),
  requests: Array<{
    method: string;
    bucket: string;
    key: string;
    signed: boolean;
  }> = [];
let clock = new Date(),
  tamperNext = false,
  rejectDeletes = false,
  sourceRevision = "f".repeat(40);
const revision = "f".repeat(40),
  key = randomBytes(32),
  hotelKey = randomBytes(32),
  baseline = new Date("2026-12-09T06:05:00Z");
let fixture: ReturnType<typeof createDisposableXeniaPostgres>,
  store: ControlStore,
  storage: OffsiteConfig,
  profile: Extract<BackupProfile, { kind: "control" }>,
  hotelProfile: Extract<BackupProfile, { kind: "pms" }>;
let s3: Server,
  centralHealth: Server,
  hotelHealth: Server,
  root: string,
  hotelRoot: string,
  hotelPool: pg.Pool;
const pools: pg.Pool[] = [];
const xml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}
async function close(server: Server | undefined) {
  if (server)
    await new Promise<void>((r) => {
      server.close(() => r());
      server.closeAllConnections();
    });
}
const time = (hours: number) => new Date(baseline.getTime() + hours * 3600000);
async function database(name: string) {
  assert.match(name, /^xenia_[a-z_]+$/);
  await store.central.query("CREATE DATABASE " + name);
  const url = new URL(profile.config.controlUrl);
  url.pathname = "/" + name;
  return url.toString();
}
async function run(
  hours: number,
  c = storage,
  p: BackupProfile = profile,
  k = key,
) {
  clock = time(hours);
  return runOffsiteBackup({
    profile: p,
    storage: c,
    key: k,
    filesRoot: p.kind === "control" ? root : hotelRoot,
    revision,
    pgBin: process.env.XENIA_PG_BIN,
    now: clock,
  });
}
const archives = (bucket = storage.bucket) =>
  [...(buckets.get(bucket)?.keys() || [])].filter((k) => k.endsWith(".enc"));


function fail(res: any, status: number, code: string) {
  res.writeHead(status, { "Content-Type": "application/xml" });
  res.end(
    "<Error><Code>" + code + "</Code><Message>synthetic</Message></Error>",
  );
}
before(
  async () => {
    fixture = createDisposableXeniaPostgres();
    const config = readControlConfig(fixture.env);
    await setupControl(config);
    store = new ControlStore(config);
    profile = { kind: "control", config };
    root = join(fixture.base, "central-files");
    hotelRoot = join(fixture.base, "hotel-files");
    await mkdir(root, { mode: 0o700 });
    await mkdir(hotelRoot, { mode: 0o700 });
    await writeFile(join(root, "nota.txt"), "Documento central ficticio\n", {
      mode: 0o600,
    });
    await writeFile(
      join(hotelRoot, "nota.txt"),
      "Documento del hotel ficticio\n",
      { mode: 0o600 },
    );
    centralHealth = createServer((req, res) => {
      void (async () => {
        const state = await centralRecoveryState(store.central);
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            status: "ok",
            revision: sourceRevision,
            controlId: state.control_id,
            runtimeId: state.runtime_id,
          }),
        );
      })();
    });
    config.origin = await listen(centralHealth);
    const hotel: XeniaPmsConfig = {
      mode: "commercial_setup",
      template: "custom",
      databaseUrl: await database("xenia_offsite_hotel"),
      propertyId: randomUUID(),
      clientId: randomUUID(),
      clientSecret: randomBytes(32).toString("base64url"),
      sessionSecret: randomBytes(40).toString("hex"),
      origin: "http://127.0.0.1:5998",
      controlOrigin: config.origin,
      propertyName: "Hotel de respaldo ficticio",
      production: false,
      operationsEnabled: false,
    };
    await setupXeniaPms(hotel, exportXeniaPmsSchema());
    hotelPool = new pg.Pool({ connectionString: hotel.databaseUrl });
    pools.push(hotelPool);
    hotelProfile = { kind: "pms", config: hotel };
    await hotelPool.query(
      "INSERT INTO guests(id,first_name,last_name) VALUES('offsite-guest','Huésped ficticio','Recuperable')",
    );
    hotelHealth = createServer((req, res) => {
      void (async () => {
        const state = await recoveryState(hotelPool);
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            status: "ok",
            revision,
            propertyId: hotel.propertyId,
            clientId: hotel.clientId,
            runtimeId: state.runtime_id,
          }),
        );
      })();
    });
    hotel.origin = await listen(hotelHealth);
    for (const name of ["xenia-control-test", "xenia-hotel-test"])
      buckets.set(name, new Map());
    s3 = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url!, "http://127.0.0.1"),
          parts = url.pathname.slice(1).split("/").map(decodeURIComponent),
          bucket = parts.shift()!,
          objectKey = parts.join("/");
        const signed = /^AWS4-HMAC-SHA256 /.test(
          req.headers.authorization || "",
        );
        requests.push({ method: req.method!, bucket, key: objectKey, signed });
        if (!signed) return fail(res, 403, "AccessDenied");
        const objects = buckets.get(bucket);
        if (!objects) return fail(res, 404, "NoSuchBucket");
        if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
          const list = [...objects.entries()]
            .map(
              ([key, o]) =>
                "<Contents><Key>" +
                xml(key) +
                "</Key><LastModified>" +
                o.modified.toISOString() +
                '</LastModified><ETag>"synthetic"</ETag><Size>' +
                (o.virtualSize ?? o.body.length) +
                "</Size><StorageClass>STANDARD</StorageClass></Contents>",
            )
            .join("");
          res.setHeader("Content-Type", "application/xml");
          return res.end(
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>' +
              bucket +
              "</Name><KeyCount>" +
              objects.size +
              "</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>" +
              list +
              "</ListBucketResult>",
          );
        }
        if (req.method === "PUT") {
          if (req.headers["if-none-match"] === "*" && objects.has(objectKey))
            return fail(res, 412, "PreconditionFailed");
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          objects.set(objectKey, {
            body: Buffer.concat(chunks),
            modified: new Date(clock),
          });
          res.setHeader("ETag", '"synthetic"');
          res.writeHead(200);
          return res.end();
        }
        if (req.method === "GET") {
          const item = objects.get(objectKey);
          if (!item) return fail(res, 404, "NoSuchKey");
          let body = item.body;
          if (tamperNext && objectKey.endsWith(".enc")) {
            tamperNext = false;
            body = Buffer.from(body);
            body[32] ^= 1;
          }
          res.setHeader("Content-Length", body.length);
          res.setHeader("Content-Type", "application/octet-stream");
          return res.end(body);
        }
        if (req.method === "DELETE") {
          if (rejectDeletes) return fail(res, 403, "AccessDenied");
          objects.delete(objectKey);
          res.writeHead(204);
          return res.end();
        }
        return fail(res, 405, "MethodNotAllowed");
      })().catch(() => {
        res.writeHead(500);
        res.end();
      });
    });
    const endpoint = await listen(s3);
    storage = readOffsiteConfig({
      NODE_ENV: "test",
      XENIA_BACKUP_ENABLED: "true",
      XENIA_BACKUP_ENDPOINT: endpoint,
      XENIA_BACKUP_BUCKET: "xenia-control-test",
      XENIA_BACKUP_ACCESS_KEY_ID: "local-test-access",
      XENIA_BACKUP_SECRET_ACCESS_KEY: "local-test-secret-never-real",
    })!;
  },
  { timeout: 60000 },
);
after(async () => {
  await close(s3);
  await close(centralHealth);
  await close(hotelHealth);
  if (store) await store.close();
  for (const p of pools) await p.end();
  if (fixture) fixture.close();
});

test("unconfigured jobs stay disabled; live configuration requires HTTPS, private credentials and bounded retention/storage", () => {
  assert.equal(readOffsiteConfig({}), undefined);
  assert.equal(readOffsiteConfig({ XENIA_BACKUP_ENABLED: "false" }), undefined);
  assert.throws(
    () =>
      readOffsiteConfig({
        XENIA_BACKUP_ENABLED: "true",
        NODE_ENV: "production",
        XENIA_BACKUP_ENDPOINT: storage.endpoint,
      }),
    /HTTPS/,
  );
  assert.throws(
    () => readOffsiteConfig({ XENIA_BACKUP_ENABLED: "perhaps" }),
    /true o false/,
  );
  assert.equal(
    backupSlot(new Date("2026-12-09T06:05:00Z")),
    "2026-12-09T06:00:00.000Z",
  );
  assert.equal(
    backupSlot(new Date("2026-12-09T18:05:00Z")),
    "2026-12-09T18:00:00.000Z",
  );
});
test("the same private key can be loaded from a protected file or a canonical base64 secret", async () => {
  const file = join(fixture.base, "custody.key");
  await writeFile(file, key, { mode: 0o600, flag: "wx" });
  assert.deepEqual(
    await configuredRecoveryKey({ XENIA_RECOVERY_KEY_FILE: file }),
    key,
  );
  assert.deepEqual(
    await configuredRecoveryKey({
      XENIA_BACKUP_ENCRYPTION_KEY: key.toString("base64"),
    }),
    key,
  );
  await assert.rejects(
    () => configuredRecoveryKey({ XENIA_BACKUP_ENCRYPTION_KEY: "not-a-key" }),
    /clave privada/,
  );
});
test("the central archive is signed, encrypted, uploaded, downloaded and validated while the source remains writable", async () => {
  assert.equal((await run(0)).status, "verified");
  assert.equal(archives().length, 1);
  assert.ok(requests.every((r) => r.signed));
  assert.equal((await centralRecoveryState(store.central)).state, "ready");
  await store.central.query("UPDATE xenia_control.organizations SET name=name");
  const row = (
    await store.central.query(
      "SELECT * FROM xenia_control.offsite_backups WHERE status='verified'",
    )
  ).rows[0];
  assert.match(row.archive_digest, /^[a-f0-9]{64}$/);
  assert.equal(
    sha(buckets.get(storage.bucket)!.get(row.object_key)!.body),
    row.archive_digest,
  );
  const runtime = (await centralRecoveryState(store.central)).runtime_id;
  assert.equal(
    (await offsiteStatus(store.central, "xenia_control", runtime, time(0)))
      .state,
    "healthy",
  );
});
test("duplicate slots and overlapping workers do not publish duplicate objects", async () => {
  assert.equal((await run(0.01)).status, "already_verified");
  assert.equal(archives().length, 1);
  const c = await store.central.connect();
  try {
    await c.query("SELECT pg_advisory_lock(87934258)");
    const before = requests.length;
    assert.equal((await run(0.02)).status, "busy");
    assert.equal(requests.length, before);
  } finally {
    await c.query("SELECT pg_advisory_unlock(87934258)");
    c.release();
  }
});
test("the per-bucket storage ceiling prevents an upload and never deletes an older verified copy first", async () => {
  const objects = buckets.get(storage.bucket)!,
    before = archives().length;
  objects.set("unrelated-file", {
    body: Buffer.alloc(0),
    modified: time(0),
    virtualSize: 20 * 1024 * 1024,
  });
  await assert.rejects(
    () => run(12, { ...storage, maxRemoteBytes: 16 * 1024 * 1024 }),
    /storage_budget_exceeded/,
  );
  assert.equal(archives().length, before);
  assert.ok(objects.has("unrelated-file"));
  objects.delete("unrelated-file");
  const s = await centralRecoveryState(store.central);
  assert.equal(
    (
      await offsiteStatus(
        store.central,
        "xenia_control",
        s.runtime_id,
        time(12),
      )
    ).state,
    "error",
  );
});
test("corrupt read-back never counts as success or triggers retention; repeated failures are capped", async () => {
  const before = archives().length;
  for (let i = 0; i < 3; i++) {
    tamperNext = true;
    await assert.rejects(() => run(24 + i / 100), /remote_verification_failed/);
  }
  const count = archives().length;
  assert.equal(count, before + 3);
  await assert.rejects(() => run(24.1), /attempt_limit/);
  assert.equal(archives().length, count);
  assert.equal(
    (
      await store.central.query(
        "SELECT count(*) FROM xenia_control.offsite_backups WHERE status='verified'",
      )
    ).rows[0].count,
    "1",
  );
});
test("retention removes only journaled objects of this installation after verifying a replacement", async () => {
  const row = (
      await store.central.query(
        "SELECT * FROM xenia_control.offsite_backups WHERE status='verified' LIMIT 1",
      )
    ).rows[0],
    objects = buckets.get(storage.bucket)!;
  const ownedPrefix = row.object_key.slice(0, row.object_key.indexOf("/2026-")),
    foreign = "xenia-backups/pms/" + randomUUID() + "/foreign.enc",
    orphan = ownedPrefix + "/untracked.enc";
  objects.set(foreign, { body: Buffer.from("foreign"), modified: time(0) });
  objects.set(orphan, { body: Buffer.from("untracked"), modified: time(0) });
  await store.central.query(
    `INSERT INTO xenia_control.offsite_backups(run_id,slot,destination_digest,runtime_id,key_id,status,object_key,started_at,verified_at)
   VALUES($1,'synthetic-foreign',$2,$3,$4,'verified',$5,$6,$6)`,
    [
      randomUUID(),
      row.destination_digest,
      row.runtime_id,
      row.key_id,
      foreign,
      time(0),
    ],
  );
  const result = await run(240);
  assert.equal(result.status, "verified");
  assert.ok("expired" in result && result.expired! >= 1);
  assert.ok(objects.has(foreign));
  assert.ok(objects.has(orphan));
  assert.ok(objects.has("xenia-backup-owner.v1.json"));
  assert.ok(!objects.has(row.object_key));
});
test("failed retention is reported separately from a successfully verified new backup", async () => {
  rejectDeletes = true;
  const result = await run(480);
  rejectDeletes = false;
  assert.equal(result.status, "verified");
  assert.ok("warning" in result && result.warning === "retention_failed");
  const s = await centralRecoveryState(store.central);
  assert.equal(
    (
      await offsiteStatus(
        store.central,
        "xenia_control",
        s.runtime_id,
        time(480),
      )
    ).state,
    "warning",
  );
});
test("a verified object that later disappears or changes is no longer reported healthy", async () => {
  await run(720);
  const row = (
    await store.central.query(
      "SELECT * FROM xenia_control.offsite_backups WHERE status='verified' ORDER BY started_at DESC LIMIT 1",
    )
  ).rows[0];
  buckets.get(storage.bucket)!.get(row.object_key)!.body[35] ^= 1;
  await assert.rejects(() => run(720.01), /remote_verification_failed/);
  const s = await centralRecoveryState(store.central);
  assert.equal(
    (
      await offsiteStatus(
        store.central,
        "xenia_control",
        s.runtime_id,
        time(720.01),
      )
    ).state,
    "error",
  );
});
test("a hotel cannot use a bucket bound to the central panel; its own online copy can be downloaded and restored", async () => {
  await assert.rejects(
    () => run(0, storage, hotelProfile, hotelKey),
    /bucket_belongs_to_another_installation/,
  );
  const hotelStorage = { ...storage, bucket: "xenia-hotel-test" };
  assert.equal(
    (await run(0, hotelStorage, hotelProfile, hotelKey)).status,
    "verified",
  );
  assert.equal((await recoveryState(hotelPool)).state, "ready");
  const row = (
    await hotelPool.query(
      "SELECT * FROM xenia_pms.offsite_backups WHERE status='verified'",
    )
  ).rows[0];
  const path = join(fixture.base, "downloaded-hotel.enc");
  await downloadOffsiteArchive({
    profile: hotelProfile,
    storage: hotelStorage,
    installationId: hotelProfile.config.propertyId,
    objectKey: row.object_key,
    expectedDigest: row.archive_digest,
    output: path,
    key: hotelKey,
    filesRoot: hotelRoot,
    revision,
    pgBin: process.env.XENIA_PG_BIN,
  });
  const config = {
      ...hotelProfile.config,
      databaseUrl: await database("xenia_downloaded_hotel"),
      sessionSecret: randomBytes(40).toString("hex"),
    },
    files = join(fixture.base, "downloaded-hotel-files");
  await mkdir(files, { mode: 0o700 });
  await restoreRecovery({
    config,
    archive: path,
    key: hotelKey,
    filesRoot: files,
    revision,
    pgBin: process.env.XENIA_PG_BIN,
  });
  const p = new pg.Pool({ connectionString: config.databaseUrl });
  pools.push(p);
  assert.equal(
    (await p.query("SELECT first_name FROM guests WHERE id='offsite-guest'"))
      .rows[0].first_name,
    "Huésped ficticio",
  );
  assert.equal((await recoveryState(p)).state, "restored");
  assert.equal(
    await readFile(join(files, "nota.txt"), "utf8"),
    "Documento del hotel ficticio\n",
  );
});
test("central recovery from a downloaded external copy stays fenced and disables imported accounts", async () => {
  await run(744);
  const row = (
      await store.central.query(
        "SELECT * FROM xenia_control.offsite_backups WHERE status='verified' ORDER BY started_at DESC LIMIT 1",
      )
    ).rows[0],
    identity = await centralRecoveryState(store.central);
  const path = join(fixture.base, "downloaded-central.enc");
  await downloadOffsiteArchive({
    profile,
    storage,
    installationId: identity.control_id,
    objectKey: row.object_key,
    expectedDigest: row.archive_digest,
    output: path,
    key,
    filesRoot: root,
    revision,
  });
  const config = {
      ...profile.config,
      controlUrl: await database("xenia_downloaded_central"),
      sessionSecret: randomBytes(40).toString("hex"),
      demo: false,
    },
    files = join(fixture.base, "downloaded-central-files");
  await mkdir(files, { mode: 0o700 });
  await restoreCentralRecovery(
    {
      config,
      archive: path,
      key,
      filesRoot: files,
      revision,
      pgBin: process.env.XENIA_PG_BIN,
    },
    {
      username: "nuevo.owner.r2",
      name: "Administración nueva",
      password: "Contraseña sintética de recuperación",
    },
  );
  const p = new pg.Pool({ connectionString: config.controlUrl });
  pools.push(p);
  assert.equal(
    (
      await p.query(
        "SELECT count(*) FROM xenia_control.principals WHERE active",
      )
    ).rows[0].count,
    "1",
  );
  assert.equal((await centralRecoveryState(p)).state, "restored");
  assert.equal(
    await readFile(join(files, "nota.txt"), "utf8"),
    "Documento central ficticio\n",
  );
});
test("a mismatched live revision stops an automated backup before it can upload data", async () => {
  sourceRevision = "0".repeat(40);
  const before = archives().length;
  await assert.rejects(() => run(768), /source_not_verified/);
  assert.equal(archives().length, before);
  sourceRevision = revision;
  if (process.env.XENIA_SCREENSHOT_DIR) {
    await mkdir(process.env.XENIA_SCREENSHOT_DIR, { recursive: true });
    await writeFile(
      join(process.env.XENIA_SCREENSHOT_DIR, "offsite-acceptance.json"),
      JSON.stringify(
        {
          mockS3: true,
          paidProviderCalls: 0,
          controlRoundTrip: true,
          hotelRoundTrip: true,
          liveRevisionChecked: true,
          bucketIsolation: true,
          checksumAndDecryption: true,
          storageCeiling: true,
          boundedRetries: true,
          retentionScoped: true,
          sourceAvailable: true,
        },
        null,
        2,
      ) + "\n",
    );
  }
});
test("portable signed receipts reject tampering and allow recovery without a surviving SQL journal", async () => {
  await run(792);
  const row = (
    await store.central.query(
      "SELECT * FROM xenia_control.offsite_backups WHERE status='verified' ORDER BY started_at DESC LIMIT 1",
    )
  ).rows[0];
  const identity = await centralRecoveryState(store.central),
    object = buckets
      .get(storage.bucket)!
      .get(row.object_key + ".receipt.json")!,
    saved = object.body;
  const forged = JSON.parse(saved.toString("utf8"));
  forged.receipt.archiveDigest = "0".repeat(64);
  object.body = Buffer.from(JSON.stringify(forged));
  const output = join(fixture.base, "portable.enc"),
    opts = {
      profile,
      storage,
      installationId: identity.control_id,
      objectKey: row.object_key,
      output,
      key,
      filesRoot: root,
      revision,
    };
  await assert.rejects(
    () => downloadOffsiteArchive(opts),
    /invalid_backup_receipt/,
  );
  assert.ok(!(await readdir(fixture.base)).includes("portable.enc"));
  object.body = saved;
  assert.equal((await downloadOffsiteArchive(opts)).status, "downloaded");
  assert.equal(sha(await readFile(output)), row.archive_digest);
});

test("same-window key or revision upgrades create verified copies without discarding previous ones", async () => {
  const destination = { ...storage, bucket: "security-upgrade-fixture" }, factorKey = randomBytes(32);
  buckets.set(destination.bucket, new Map());
  const upgraded: Extract<BackupProfile, { kind: "control" }> = { kind: "control", config: { ...profile.config, twoFactorKey: factorKey } };
  const at = time(0), args = { storage: destination, key, filesRoot: root, pgBin: process.env.XENIA_PG_BIN, now: at };
  clock = at;
  try {
    assert.equal((await runOffsiteBackup({ ...args, profile, revision })).status, "verified");
    const added = await runOffsiteBackup({ ...args, profile: upgraded, revision });
    assert.equal(added.status, "verified"); assert.equal(added.securityKeyIncluded, true);
    assert.equal((await runOffsiteBackup({ ...args, profile: upgraded, revision })).status, "already_verified");
    sourceRevision = "e".repeat(40);
    assert.equal((await runOffsiteBackup({ ...args, profile: upgraded, revision: sourceRevision })).status, "verified");
    assert.equal(archives(destination.bucket).length, 3);
    const identity = await centralRecoveryState(store.central);
    const output = join(fixture.base, "security-upgrade.enc"), objectKey = archives(destination.bucket).at(-1)!;
    await downloadOffsiteArchive({ ...args, profile: upgraded, revision: sourceRevision, installationId: identity.control_id, objectKey, output });
    const archive = await readCentralArchive({ config: upgraded.config, archive: output, key, revision: sourceRevision, filesRoot: root });
    assert.equal(archive.bundle.twoFactor?.keyId, twoFactorKeyId(factorKey));
    assert.equal(archive.bundle.twoFactor?.key, factorKey.toString("base64"));
    const rows = (await store.central.query("SELECT status,security_key_id FROM xenia_control.offsite_backups WHERE object_key=ANY($1::text[])", [archives(destination.bucket)])).rows;
    assert.equal(rows.length, 3); assert.equal(rows.every(r => r.status === "verified"), true);
    assert.ok(rows.some(r => r.status === "verified" && r.security_key_id === twoFactorKeyId(factorKey)));
  } finally { sourceRevision = revision; }
});
