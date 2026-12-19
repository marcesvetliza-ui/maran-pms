import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { chromium, expect } from "@playwright/test";
// @ts-expect-error The fixture owns a new Unix-socket-only PostgreSQL cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
import { readControlConfig, type ControlConfig } from "./config";
import { setupControl } from "./setup";
import { createControlApp } from "./app";
import { pkceChallenge } from "./pms";
import {
  centralRecoveryState,
  CENTRAL_RECOVERY_DIGEST,
} from "./recovery-state";
import {
  backupCentral,
  readCentralArchive,
  freezeCentralSource,
  cancelCentralFreeze,
  restoreCentralRecovery,
  activateCentralRecovery,
} from "./recovery";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>,
  source: Awaited<ReturnType<typeof createControlApp>>,
  sourceConfig: ControlConfig,
  targetConfig: ControlConfig;
let target: Awaited<ReturnType<typeof createControlApp>>,
  sourceServer: Server,
  targetServer: Server;
let owner: any,
  revoked: any,
  sheet: any,
  lease: string,
  sourceRoot: string,
  targetRoot: string,
  archive: string,
  targetPool: pg.Pool;
let created: Awaited<ReturnType<typeof backupCentral>>,
  restored: Awaited<ReturnType<typeof restoreCentralRecovery>>;
let oldCookie = "",
  sourceUsers: any[],
  oldMemberships: any[],
  oldAdmins: any[],
  oldAudit: any[];
const key = randomBytes(32),
  revision = "d".repeat(40),
  password = "Clave ficticia de recuperación 2026";
const initialOwner = {
  username: "recuperacion.nueva",
  name: "Administración recuperada",
  password: "Clave nueva ficticia segura 2026",
};
const pools: pg.Pool[] = [];
const options = (
  config = sourceConfig,
  filesRoot = sourceRoot,
  path = archive,
) => ({
  config,
  filesRoot,
  archive: path,
  key,
  revision,
  pgBin: process.env.XENIA_PG_BIN,
});
async function database(name: string) {
  assert.match(name, /^xenia_[a-z_]+$/);
  await source.store.central.query("CREATE DATABASE " + name);
  const url = new URL(sourceConfig.controlUrl);
  url.pathname = "/" + name;
  return url.toString();
}
async function close(server: Server | undefined) {
  if (server)
    await new Promise<void>((r) => {
      server.close(() => r());
      server.closeAllConnections();
    });
}
class Client {
  cookie = "";
  csrf = "";
  async request(path: string, method = "GET", body?: unknown) {
    const r = await fetch(targetConfig.origin + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: targetConfig.origin,
        Cookie: this.cookie,
        "X-CSRF-Token": this.csrf,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const value of r.headers.getSetCookie())
      if (value.startsWith("xenia-control=")) this.cookie = value.split(";")[0];
    const data = await r.json();
    if (data.csrfToken) this.csrf = data.csrfToken;
    return { status: r.status, data };
  }
}
before(
  async () => {
    fixture = createDisposableXeniaPostgres();
    sourceConfig = readControlConfig(fixture.env);
    await setupControl(sourceConfig);
    source = await createControlApp(sourceConfig);
    sourceServer = source.app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => sourceServer.once("listening", r));
    sourceConfig.origin =
      "http://127.0.0.1:" + (sourceServer.address() as AddressInfo).port;
    owner = (await source.store.credentials("admin.demo"))!;
    const hotel = (await source.store.properties(owner)).find(
      (p) => p.slug === "aurora-demo",
    )!;
    revoked = await source.store.createUser(owner, {
      username: "revocado.recuperacion",
      name: "Colaborador que será revocado",
      password,
      propertyIds: [hotel.id],
      role: "reception",
    });
    sheet = await source.pms.configure(
      owner,
      hotel.id,
      "http://127.0.0.1:5791",
      "aurora",
    );
    const verifier = randomBytes(32).toString("base64url"),
      grant = await source.pms.grant(
        owner,
        sheet.clientId,
        pkceChallenge(verifier),
      );
    lease = (await source.pms.exchange(sheet.clientId, grant.code, verifier))
      .leaseToken;
    await source.store.central.query(
      `INSERT INTO xenia_control.pms_recovery_points(point_id,client_id,database_id,source_runtime_id,archive_digest,source_credential,revision)
   VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        randomUUID(),
        sheet.clientId,
        randomUUID(),
        randomUUID(),
        "a".repeat(64),
        "b".repeat(64),
        revision,
      ],
    );
    const login = await fetch(sourceConfig.origin + "/api/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: sourceConfig.origin,
      },
      body: JSON.stringify({ username: "revocado.recuperacion", password }),
    });
    assert.equal(login.status, 200);
    oldCookie = login.headers
      .getSetCookie()
      .find((v) => v.startsWith("xenia-control="))!
      .split(";")[0];
    sourceUsers = (
      await source.store.central.query(
        "SELECT * FROM xenia_control.principals ORDER BY id",
      )
    ).rows;
    oldMemberships = (
      await source.store.central.query(
        "SELECT * FROM xenia_control.memberships ORDER BY principal_id,property_id",
      )
    ).rows;
    oldAdmins = (
      await source.store.central.query(
        "SELECT * FROM xenia_control.organization_administrators ORDER BY organization_id,principal_id",
      )
    ).rows;
    oldAudit = (
      await source.store.central.query(
        "SELECT * FROM xenia_control.audit ORDER BY id",
      )
    ).rows;
    sourceRoot = join(fixture.base, "central-files");
    targetRoot = join(fixture.base, "restored-files");
    archive = join(fixture.base, "control.enc");
    await mkdir(sourceRoot, { mode: 0o700 });
    await mkdir(targetRoot, { mode: 0o700 });
    await writeFile(
      join(sourceRoot, "custodia.txt"),
      "Documento ficticio recuperable\n",
      { mode: 0o600 },
    );
    targetConfig = {
      ...sourceConfig,
      controlUrl: await database("xenia_control_restore"),
      sessionSecret: randomBytes(40).toString("hex"),
      demo: false,
    };
    targetPool = new pg.Pool({ connectionString: targetConfig.controlUrl });
    pools.push(targetPool);
  },
  { timeout: 60000 },
);
after(async () => {
  await close(sourceServer);
  await close(targetServer);
  if (target) await target.close();
  if (source) await source.close();
  for (const p of pools) await p.end();
  if (fixture) fixture.close();
});

test("online central backups are encrypted and leave the running panel and writers available", async () => {
  created = await backupCentral(options());
  assert.equal(created.sourceState, "ready");
  assert.equal(
    (await centralRecoveryState(source.store.central)).state,
    "ready",
  );
  assert.equal((await fetch(sourceConfig.origin + "/healthz")).status, 200);
  const encrypted = await readFile(archive);
  assert.ok(!encrypted.includes(Buffer.from(password)));
  assert.ok(!encrypted.includes(Buffer.from(lease)));
  const { bundle } = await readCentralArchive(options());
  assert.equal(bundle.backupId, created.backupId);
  assert.equal(bundle.recoveryDigest, CENTRAL_RECOVERY_DIGEST);
  await source.store.central.query(
    "UPDATE xenia_control.principals SET active=false,session_version=session_version+1 WHERE username='revocado.recuperacion'",
  );
  await assert.rejects(() =>
    source.pms.identity(source.store.central, revoked.id, sheet.clientId),
  );
});
test("wrong key, altered bytes, reused session secret, wrong identity/revision and nonempty destinations are rejected", async () => {
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        { ...options(targetConfig, targetRoot), key: randomBytes(32) },
        initialOwner,
      ),
    /clave incorrecta/,
  );
  const corrupt = join(fixture.base, "corrupt.enc"),
    bytes = await readFile(archive);
  bytes[50] ^= 1;
  await writeFile(corrupt, bytes);
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        options(targetConfig, targetRoot, corrupt),
        initialOwner,
      ),
    /alterado/,
  );
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        { ...options(targetConfig, targetRoot), revision: "e".repeat(40) },
        initialOwner,
      ),
    /otra revisión/,
  );
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        options(
          { ...targetConfig, origin: "http://127.0.0.1:5799" },
          targetRoot,
        ),
        initialOwner,
      ),
    /otra revisión/,
  );
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        options(
          { ...targetConfig, sessionSecret: sourceConfig.sessionSecret },
          targetRoot,
        ),
        initialOwner,
      ),
    /secreto de sesión nuevo/,
  );
  await assert.rejects(
    () =>
      restoreCentralRecovery(
        options(
          { ...targetConfig, controlUrl: sourceConfig.controlUrl },
          targetRoot,
        ),
        initialOwner,
      ),
    /base nueva y vacía/,
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM pg_tables WHERE schemaname='xenia_control'",
      )
    ).rows[0].count,
    "0",
  );
  assert.deepEqual(await readdir(targetRoot), []);
});
test("restoration preserves the customer catalog, memberships and history but disables every imported identity and installation", async () => {
  restored = await restoreCentralRecovery(
    options(targetConfig, targetRoot),
    initialOwner,
  );
  assert.equal(restored.reviewRequired, true);
  assert.equal(restored.accountsDisabled, sourceUsers.length);
  const principals = (
    await targetPool.query("SELECT * FROM xenia_control.principals ORDER BY id")
  ).rows;
  for (const old of sourceUsers) {
    const current = principals.find((p) => p.id === old.id);
    assert.ok(current);
    assert.equal(current.active, false);
    assert.equal(current.session_version, old.session_version + 1);
    assert.equal(current.username, old.username);
  }
  assert.equal(principals.filter((p) => p.active).length, 1);
  assert.equal(
    principals.find((p) => p.active).username,
    initialOwner.username,
  );
  assert.deepEqual(
    (
      await targetPool.query(
        "SELECT * FROM xenia_control.memberships ORDER BY principal_id,property_id",
      )
    ).rows,
    oldMemberships,
  );
  assert.deepEqual(
    (
      await targetPool.query(
        "SELECT * FROM xenia_control.organization_administrators ORDER BY organization_id,principal_id",
      )
    ).rows,
    oldAdmins,
  );
  assert.deepEqual(
    (
      await targetPool.query(
        "SELECT * FROM xenia_control.audit WHERE id<=$1 ORDER BY id",
        [oldAudit.at(-1).id],
      )
    ).rows,
    oldAudit,
  );
  for (const table of ["sessions", "pms_grants", "pms_leases"])
    assert.equal(
      (await targetPool.query("SELECT count(*) FROM xenia_control." + table))
        .rows[0].count,
      "0",
    );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM xenia_control.pms_installations WHERE enabled",
      )
    ).rows[0].count,
    "0",
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM xenia_control.pms_recovery_points WHERE cancelled_at IS NULL",
      )
    ).rows[0].count,
    "0",
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM xenia_control.properties WHERE status='active'",
      )
    ).rows[0].count,
    "0",
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT maintenance_pid FROM xenia_control.recovery_state",
      )
    ).rows[0].maintenance_pid,
    null,
  );
  assert.equal(
    await readFile(join(targetRoot, "custodia.txt"), "utf8"),
    "Documento ficticio recuperable\n",
  );
  await assert.rejects(
    () => targetPool.query("UPDATE xenia_control.principals SET active=true"),
    /bloqueadas/,
  );
  await setupControl(targetConfig);
  assert.equal(
    (await centralRecoveryState(targetPool)).state,
    "restored",
    "setup must not revive users or unfreeze the target",
  );
  await assert.rejects(
    () =>
      activateCentralRecovery(
        options(targetConfig, targetRoot),
        sourceConfig.controlUrl,
      ),
    /retirar el panel de origen/,
  );
});
test("freezing blocks both HTTP authority and SQL writers, including transactions with an older snapshot", async () => {
  const reader = await source.store.central.connect();
  await reader.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  await reader.query("SELECT * FROM xenia_control.recovery_state");
  await freezeCentralSource(options());
  assert.equal((await fetch(sourceConfig.origin + "/healthz")).status, 503);
  assert.equal(
    (
      await fetch(sourceConfig.origin + "/api/session", {
        headers: { Cookie: oldCookie },
      })
    ).status,
    503,
  );
  await assert.rejects(
    () => source.store.central.query("TRUNCATE xenia_control.sessions"),
    /bloqueadas/,
  );
  try {
    await assert.rejects(
      () => reader.query("UPDATE xenia_control.organizations SET name='no'"),
      /serialize|bloqueadas/,
    );
    await reader.query("ROLLBACK");
  } finally {
    reader.release();
  }
  await cancelCentralFreeze(sourceConfig);
  assert.equal((await fetch(sourceConfig.origin + "/healthz")).status, 200);
  await assert.rejects(
    () =>
      activateCentralRecovery(
        options(targetConfig, targetRoot),
        sourceConfig.controlUrl,
      ),
    /retirar el panel de origen/,
  );
  await freezeCentralSource(options());
});
test("activation retires the old authority once; lost sources and altered files cannot unlock the target", async () => {
  await assert.rejects(
    () =>
      activateCentralRecovery(
        options(targetConfig, targetRoot),
        targetConfig.controlUrl,
      ),
    /bases distintas/,
  );
  const missing = new URL(sourceConfig.controlUrl);
  missing.pathname = "/xenia_missing_source";
  await assert.rejects(() =>
    activateCentralRecovery(
      options(targetConfig, targetRoot),
      missing.toString(),
    ),
  );
  assert.equal((await centralRecoveryState(targetPool)).state, "restored");
  await writeFile(join(targetRoot, "custodia.txt"), "alterado");
  await assert.rejects(
    () =>
      activateCentralRecovery(
        options(targetConfig, targetRoot),
        sourceConfig.controlUrl,
      ),
    /archivos restaurados/,
  );
  await writeFile(
    join(targetRoot, "custodia.txt"),
    "Documento ficticio recuperable\n",
  );
  const result = await activateCentralRecovery(
    options(targetConfig, targetRoot),
    sourceConfig.controlUrl,
  );
  assert.equal(result.state, "ready");
  const old = await centralRecoveryState(source.store.central);
  assert.equal(old.state, "retired");
  assert.equal(old.retired_to, restored.runtimeId);
  await assert.rejects(
    () => cancelCentralFreeze(sourceConfig),
    /ya no puede cancelar/,
  );
  assert.equal(
    (
      await activateCentralRecovery(
        options(targetConfig, targetRoot),
        sourceConfig.controlUrl,
      )
    ).replayed,
    true,
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM xenia_control.audit WHERE action='central_recovery_activated'",
      )
    ).rows[0].count,
    "1",
  );
  await assert.rejects(
    () =>
      source.store.central.query(
        "UPDATE xenia_control.principals SET active=true",
      ),
    /bloqueadas/,
  );
});
test("a second restored clone cannot take over the retired source", async () => {
  const secondConfig = {
      ...targetConfig,
      controlUrl: await database("xenia_control_second_restore"),
      sessionSecret: randomBytes(40).toString("hex"),
    },
    root = join(fixture.base, "second-files");
  await mkdir(root, { mode: 0o700 });
  await restoreCentralRecovery(options(secondConfig, root), initialOwner);
  await assert.rejects(
    () =>
      activateCentralRecovery(
        options(secondConfig, root),
        sourceConfig.controlUrl,
      ),
    /retirar el panel de origen/,
  );
});
test("the restored panel rejects old cookies, passwords, PMS credentials and public demo shortcuts", async () => {
  await close(sourceServer);
  sourceServer = undefined!;
  target = await createControlApp(targetConfig);
  const port = Number(new URL(targetConfig.origin).port);
  targetServer = target.app.listen(port, "127.0.0.1");
  await new Promise<void>((r) => targetServer.once("listening", r));
  const old = new Client();
  old.cookie = oldCookie;
  assert.equal((await old.request("/api/session")).data.user, null);
  assert.equal(
    (
      await old.request("/api/login", "POST", {
        username: "revocado.recuperacion",
        password,
      })
    ).status,
    401,
  );
  assert.equal(
    (await old.request("/api/demo-login", "POST", { persona: "owner" })).status,
    404,
  );
  await assert.rejects(() =>
    target.pms.authenticate(sheet.clientId, sheet.clientSecret),
  );
  await assert.rejects(() => target.pms.introspect(sheet.clientId, lease));
  const admin = new Client(),
    login = await admin.request("/api/login", "POST", {
      username: initialOwner.username,
      password: initialOwner.password,
    });
  assert.equal(login.status, 200);
  assert.equal(login.data.recoveryReviewRequired, true);
  const users = await admin.request("/api/admin/users");
  assert.equal(users.status, 200);
  assert.ok(
    users.data.some(
      (u: any) => u.username === "revocado.recuperacion" && u.active === false,
    ),
  );
  const json = JSON.stringify(users.data);
  assert.ok(!json.includes(initialOwner.password));
  assert.ok(!json.includes("password_hash"));
  assert.equal(
    (
      await admin.request("/api/admin/recovery/reviewed", "POST", {
        confirmed: false,
      })
    ).status,
    400,
  );
});
test("the recovery owner sees the review notice; confirming it does not enable any account or hotel", async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.XENIA_BROWSER_PATH || undefined,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
      locale: "es-AR",
    });
    await page.goto(targetConfig.origin);
    await page.locator("#username").fill(initialOwner.username);
    await page.locator("#password").fill(initialOwner.password);
    await page.locator("#login-form .primary").click();
    await expect(page.locator("#central-recovery-notice")).toBeVisible();
    await expect(page.locator("#central-recovery-notice")).toContainText(
      "accesos anteriores desactivados",
    );
    await expect(page.locator('#central-backup-status')).toBeVisible();
    await expect(page.locator('#central-backup-status')).toContainText('Todavía no hay una copia externa verificada');
    if (process.env.XENIA_SCREENSHOT_DIR) {
      await mkdir(process.env.XENIA_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(process.env.XENIA_SCREENSHOT_DIR, "panel-recuperado.png"),
        fullPage: true,
      });
    }
    await page.locator("#central-recovery-reviewed").click();
    await expect(page.locator("#central-recovery-notice")).toBeHidden();
    await page.reload();
    await expect(page.locator("#central-recovery-notice")).toBeHidden();
    assert.equal(
      (
        await targetPool.query(
          "SELECT count(*) FROM xenia_control.principals WHERE active",
        )
      ).rows[0].count,
      "1",
    );
    assert.equal(
      (
        await targetPool.query(
          "SELECT count(*) FROM xenia_control.pms_installations WHERE enabled",
        )
      ).rows[0].count,
      "0",
    );
    assert.equal(
      (
        await targetPool.query(
          "SELECT count(*) FROM xenia_control.audit WHERE action='central_recovery_accesses_reviewed'",
        )
      ).rows[0].count,
      "1",
    );
  } finally {
    await browser.close();
  }
});
