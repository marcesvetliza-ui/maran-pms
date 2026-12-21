import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createCipheriv } from "node:crypto";
import {
  mkdir,
  writeFile,
  readFile,
  readdir,
  stat,
  symlink,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
// @ts-expect-error Creates an owned, Unix-socket-only disposable PostgreSQL cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Exports SQL without connecting to any configured database.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { readControlConfig } from "../xenia-control/config";
import { setupControl } from "../xenia-control/setup";
import { createControlApp } from "../xenia-control/app";
import { pkceChallenge } from "../xenia-control/pms";
import { type XeniaPmsConfig } from "./config";
import { setupXeniaPms } from "./setup";
import { upgradeXeniaPmsModel } from "./core-model-cli";
import { recoveryState } from "./recovery-state";
import { validationCashOperation } from "./validation-cash";
import {
  freezeAndBackup,
  readRecoveryArchive,
  sourceRecovery,
  restoreRecovery,
  activateRecovery,
  cancelSourceRecovery,
  backupOnline,freezeSourceFromBackup,
} from "./recovery";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>,
  control: Awaited<ReturnType<typeof createControlApp>>,
  server: Server,
  owner: any;
let source: XeniaPmsConfig,
  target: XeniaPmsConfig,
  sourcePool: pg.Pool,
  targetPool: pg.Pool;
let sourceRoot: string,
  targetRoot: string,
  archive: string,
  sourceRuntime: string,
  databaseId: string,
  staff: any,
  oldLease: string;
let freezeResult: Awaited<ReturnType<typeof freezeAndBackup>>,
  restored: Awaited<ReturnType<typeof restoreRecovery>>;
let initialSnapshot: unknown;
let oldSnapshotReader: pg.PoolClient;
const key = randomBytes(32),
  revision = "c".repeat(40),
  schema = exportXeniaPmsSchema();
const openingId = randomUUID(),
  closingId = randomUUID(),
  actor = {
    principalId: randomUUID(),
    username: "recepcion.recuperacion",
    localUserId: randomUUID(),
  };
const pools: pg.Pool[] = [];
let closing: any;
const options = (config = source, filesRoot = sourceRoot, path = archive) => ({
  config,
  filesRoot,
  archive: path,
  key,
  revision,
  pgBin: process.env.XENIA_PG_BIN,
});
async function newDatabase(name: string) {
  assert.match(name, /^xenia_[a-z_]+$/);
  await control.store.central.query(`CREATE DATABASE ${name}`);
  const url = new URL(JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES).extra);
  url.pathname = "/" + name;
  return url.toString();
}
function pool(config: XeniaPmsConfig) {
  const p = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });
  pools.push(p);
  return p;
}
async function snapshot(p: pg.Pool) {
  const tables = (
    await p.query(`SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('public','xenia_pms')
    AND tablename NOT IN ('sessions','login_requests','recovery_state') ORDER BY schemaname,tablename`)
  ).rows;
  const records: Record<string, unknown> = {};
  const q = (s: string) => '"' + s.replace(/"/g, '""') + '"';
  for (const t of tables) {
    const name = q(t.schemaname) + "." + q(t.tablename);
    records[name] = (
      await p.query(
        `SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY to_jsonb(t)::text`,
      )
    ).rows;
  }
  const sequences = (
    await p.query(
      "SELECT schemaname,sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename",
    )
  ).rows;
  for (const s of sequences)
    records["sequence:" + s.sequencename] = (
      await p.query(
        `SELECT last_value,is_called FROM ${q(s.schemaname)}.${q(s.sequencename)}`,
      )
    ).rows;
  return records;
}
async function request(
  config: XeniaPmsConfig,
  runtimeId: string | undefined,
  path: string,
  body: unknown,
) {
  const response = await fetch(config.controlOrigin + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Basic " +
        Buffer.from(config.clientId + ":" + config.clientSecret).toString(
          "base64",
        ),
      "X-Xenia-PMS-Mode": config.mode!,
      "X-Xenia-PMS-Revision": revision,
      ...(runtimeId ? { "X-Xenia-PMS-Instance": runtimeId } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
before(
  async () => {
    fixture = createDisposableXeniaPostgres();
    const cfg = readControlConfig(fixture.env);
    await setupControl(cfg);
    control = await createControlApp(cfg);
    server = control.app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    cfg.origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    owner = (await control.store.credentials("admin.demo"))!;
    const org = await control.store.createOrganization(
      owner,
      "Cliente de recuperación ficticio",
    );
    const property = await control.store.createProperty(owner, {
      organizationId: org.id,
      name: "Hotel Restauración Ficticio",
      slug: "recuperacion-ficticia",
      modules: ["lodging"],
      storageKind: "pms",
      requestId: randomUUID(),
    });
    const sheet = await control.pms.configure(
      owner,
      property.id,
      "http://127.0.0.1:5748",
      "custom",
      "commercial_validation",
    );
    source = {
      mode: "commercial_validation",
      template: "custom",
      commercialModulesEnabled: true,
      commercialReportsEnabled: true,
      commercialFollowupEnabled: true,
      dailyReportEnabled: true,
      housekeepingEnabled:true,
      maintenanceEnabled:true,
      operationalProfilesEnabled:true,
      databaseUrl: await newDatabase("xenia_recovery_source"),
      sessionSecret: randomBytes(40).toString("hex"),
      origin: sheet.origin,
      controlOrigin: cfg.origin,
      propertyId: property.id,
      clientId: sheet.clientId,
      clientSecret: sheet.clientSecret,
      propertyName: property.name,
      operationsEnabled: true,
      production: false,
    };
    target = {
      ...source,
      databaseUrl: await newDatabase("xenia_recovery_target"),
      sessionSecret: randomBytes(40).toString("hex"),
    };
    sourcePool = pool(source);
    targetPool = pool(target);
    // Exercise recovery of an existing property after an explicit common-model upgrade.
    const legacySchema = await readFile(new URL("./fixtures/legacy-model-b1a5096d.sql", import.meta.url), "utf8");
    await setupXeniaPms({...source,commercialFollowupEnabled:false,commercialReportsEnabled:false,dailyReportEnabled:false,housekeepingEnabled:false,maintenanceEnabled:false,operationalProfilesEnabled:false}, legacySchema);
    await upgradeXeniaPmsModel(source, schema, true);
    const {prepareDailyReportPms}=await import("./daily-report-cli");
    await prepareDailyReportPms(source,schema,true);
    const {prepareOperationalModulesPms}=await import("./operational-modules-cli");
    await prepareOperationalModulesPms(source,schema,true);
    const {prepareOperationalProfilesPms}=await import('./operational-profiles-cli');
    await prepareOperationalProfilesPms(source,schema,true);
    const {prepareCommercialReportsPms}=await import('./commercial-reports-cli');
    await prepareCommercialReportsPms(source,schema,true);
    await sourcePool.query("DELETE FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/reports'");
    await sourcePool.query("INSERT INTO maintenance_equipment(name,location)VALUES('Equipo recuperable','Sector ficticio')");
    await setupXeniaPms(source, schema);
    await sourcePool.query("INSERT INTO commercial_opportunities(id,name,interest,notes,created_by,created_by_name) VALUES('12345678-1234-4234-8234-123456789abc','Consulta recuperable','Estadía','Próxima acción conservada','recovery-test','Operador de prueba')");
    await sourcePool.query("INSERT INTO commercial_activities(id,opportunity_id,kind,notes,actor_id,actor_name) VALUES('12345678-1234-4234-8234-123456789abd','12345678-1234-4234-8234-123456789abc','contact','Historial recuperable','recovery-test','Operador de prueba')");
    await sourcePool.query("INSERT INTO commercial_contact_preferences(contact_key,blocked,note,updated_by) VALUES('email:recovery@example.test',true,'Pedido de no contacto','recovery-test')");
    await sourcePool.query("DELETE FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/xenia/commercial-followup'");
    sourceRuntime = (await recoveryState(sourcePool)).runtime_id;
    databaseId = (
      await sourcePool.query(
        "SELECT database_instance_id FROM xenia_pms.installation",
      )
    ).rows[0].database_instance_id;
    assert.equal(
      (
        await request(source, sourceRuntime, "/api/pms/ready", {
          databaseId,
          propertyId: property.id,
          template: "custom",
          mode: source.mode,
          revision,
          operationsEnabled: true,
          runtimeId: sourceRuntime,
        })
      ).status,
      200,
    );
    staff = await control.customers.createStaff(owner, org.id, {
      requestId: randomUUID(),
      username: actor.username,
      name: "Recepción Ficticia",
      password: "Clave ficticia de recuperación 2026",
      propertyIds: [property.id],
      role: "reception",
    });
    actor.principalId = staff.id;
    const verifier = randomBytes(32).toString("base64url");
    const grant = await control.pms.grant(
      (await control.store.principal(staff.id))!,
      source.clientId,
      pkceChallenge(verifier),
    );
    oldLease = (
      await control.pms.exchange(source.clientId, grant.code, verifier)
    ).leaseToken;
    sourceRoot = join(fixture.base, "source-files");
    targetRoot = join(fixture.base, "target-files");
    archive = join(fixture.base, "hotel.xenia.enc");
    await mkdir(join(sourceRoot, "documentos"), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(targetRoot, { mode: 0o700 });
    await writeFile(
      join(sourceRoot, "documentos", "instrucciones.txt"),
      "Archivo ficticio recuperable\n",
      { mode: 0o600 },
    );
    await sourcePool.query(
      "INSERT INTO room_types(id,code,name,base_occupancy,max_occupancy) VALUES('recovery-type','REC','Tipo propio',2,2)",
    );
    await sourcePool.query(
      "INSERT INTO rooms(id,room_number,room_type_id,status,max_occupancy) VALUES('recovery-room','201','recovery-type','available',2)",
    );
    await sourcePool.query(
      "INSERT INTO guests(id,first_name,last_name,nationality,active) VALUES('recovery-guest','Nombre sintético confidencial','Prueba','Argentina',true)",
    );
    await sourcePool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,base_rate_per_night,final_rate_per_night,total_room_amount,status,created_at)
    VALUES('recovery-stay','REC-001','recovery-guest','recovery-type','recovery-room','2026-12-01','2026-12-03',2,25000,25000,50000,'checked_out',now())`);
    await sourcePool.query(`INSERT INTO folios(id,codigo,entity_type,entity_id,status,total_charges,total_payments,balance)
    VALUES('recovery-folio','RS-00001','reservation','recovery-stay','closed',51000,51000,0)`);
    await sourcePool.query(
      `INSERT INTO payments(id,reservation_id,amount,method,date,payment_request_id,payment_request_fingerprint)
    VALUES('recovery-payment','recovery-stay',51000,'cash','2026-12-03',$1,'synthetic-persisted-fingerprint')`,
      [randomUUID()],
    );
    await sourcePool.query(
      "INSERT INTO cash_register_configs(area,area_label,shifts_per_day) VALUES('reception','Caja propia recuperable',2)",
    );
    const shift = (
      await validationCashOperation(
        sourcePool,
        "open",
        {
          operationId: openingId,
          area: "reception",
          openingFund: "10000.00",
          turnoTipo: "mañana",
        },
        actor,
      )
    ).response;
    await sourcePool.query(
      `INSERT INTO cash_movements(shift_id,area,source_type,payment_id,payment_method,amount,movement_type)
    VALUES($1,'reception','reservation','recovery-payment','cash',51000,'income')`,
      [shift.id],
    );
    closing = (
      await validationCashOperation(
        sourcePool,
        "close",
        { operationId: closingId, efectivoContado: 60000 },
        actor,
        shift.id,
      )
    ).response;
    assert.deepEqual(closing.reconciliation, {
      expectedCash: "61000.00",
      countedCash: "60000.00",
      difference: "-1000.00",
    });
    await sourcePool.query(
      "INSERT INTO sessions(sid,sess,expire) VALUES('old-session',$1,now()+interval '1 hour')",
      [JSON.stringify({ xeniaPms: { leaseToken: oldLease } })],
    );
    await sourcePool.query(
      "INSERT INTO xenia_pms.login_requests(state_hash,flow_hash,verifier,expires_at) VALUES('old-state','old-flow','old-verifier',now()+interval '1 hour')",
    );
  },
  { timeout: 60000 },
);
after(async () => {
  for (const p of pools) await p.end();
  if (server)
    await new Promise<void>((r) => {
      server.close(() => r());
      server.closeAllConnections();
    });
  if (control) await control.close();
  if (fixture) fixture.close();
});

test("a controlled backup drains in-flight SQL writers, encrypts all data and leaves the source fenced", async () => {
  oldSnapshotReader = await sourcePool.connect();
  await oldSnapshotReader.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  assert.equal(
    (
      await oldSnapshotReader.query(
        "SELECT state FROM xenia_pms.recovery_state",
      )
    ).rows[0].state,
    "ready",
  );
  const writer = await sourcePool.connect();
  await writer.query("BEGIN");
  await writer.query(
    "UPDATE guests SET last_name='Confirmado antes del respaldo' WHERE id='recovery-guest'",
  );
  let completed = false;
  const backup = freezeAndBackup(options()).then((result) => {
    completed = true;
    return result;
  });
  await delay(80);
  assert.equal(
    completed,
    false,
    "freeze must wait for an existing write transaction",
  );
  await writer.query("COMMIT");
  writer.release();
  freezeResult = await backup;
  const encrypted = await readFile(archive);
  assert.equal((await stat(archive)).mode & 0o777, 0o600);
  assert.ok(!encrypted.includes(Buffer.from("Nombre sintético confidencial")));
  assert.ok(!encrypted.includes(Buffer.from(oldLease)));
  assert.equal((await recoveryState(sourcePool)).state, "frozen");
  for (const sql of [
    "UPDATE guests SET last_name='no'",
    "UPDATE maintenance_equipment SET name='no'",
    "DELETE FROM xenia_pms.operational_module_schema",
    "DELETE FROM xenia_pms.operational_profiles_schema",
    "DELETE FROM xenia_pms.commercial_reports_schema",
    "DELETE FROM role_permissions WHERE role='housekeeping'",
    "TRUNCATE payments CASCADE",
    "INSERT INTO system_settings(key,value) VALUES('no','no')",
  ])
    await assert.rejects(() => sourcePool.query(sql), /bloquead/);
  await setupXeniaPms(source, schema);
  assert.equal(
    (await recoveryState(sourcePool)).state,
    "frozen",
    "setup must not unfreeze a recovery",
  );
  initialSnapshot = await snapshot(sourcePool);
  const decoded = await readRecoveryArchive(options());
  assert.equal(decoded.bundle.files.length, 1);
  assert.equal(decoded.bundle.identity.databaseId, databaseId);
  assert.equal(decoded.bundle.identity.operationalProfilesEnabled,true);
  assert.equal(decoded.bundle.identity.commercialReportsEnabled,true);
  assert.equal(decoded.archiveDigest, freezeResult.archiveDigest);
});

test("a transaction with an old repeatable-read snapshot cannot cross the SQL fence", async () => {
  // Read-only transactions can retain an older snapshot; row locking in the
  // trigger must still reject the write instead of accepting stale ready state.
  const c = oldSnapshotReader;
  try {
    await assert.rejects(
      () => c.query("UPDATE guests SET last_name='no'"),
      /bloquead|serialize/,
    );
    await c.query("ROLLBACK");
  } finally {
    c.release();
  }
});

test("wrong keys, tampering, identity/revision changes and reused destinations fail before overwriting data", async () => {
  await assert.rejects(
    () =>
      restoreRecovery({ ...options(target, targetRoot), key: randomBytes(32) }),
    /clave incorrecta/,
  );
  const corrupt = join(fixture.base, "corrupt.enc"),
    bytes = await readFile(archive);
  bytes[40] ^= 1;
  await writeFile(corrupt, bytes);
  await assert.rejects(
    () => restoreRecovery(options(target, targetRoot, corrupt)),
    /alterado/,
  );
  await assert.rejects(
    () =>
      restoreRecovery({
        ...options(target, targetRoot),
        revision: "d".repeat(40),
      }),
    /revisión/,
  );
  await assert.rejects(
    () =>
      restoreRecovery(
        options({ ...target, propertyId: randomUUID() }, targetRoot),
      ),
    /establecimiento/,
  );
  await assert.rejects(
    () =>
      restoreRecovery(
        options({ ...target, sessionSecret: source.sessionSecret }, targetRoot),
      ),
    /SESSION_SECRET nuevo/,
  );
  await assert.rejects(()=>restoreRecovery(options({...target,housekeepingEnabled:false},targetRoot)),/configuración/);
  await assert.rejects(()=>restoreRecovery(options({...target,maintenanceEnabled:false},targetRoot)),/configuración/);
  await assert.rejects(()=>restoreRecovery(options({...target,operationalProfilesEnabled:false},targetRoot)),/configuración/);
  await assert.rejects(()=>restoreRecovery(options({...target,commercialReportsEnabled:false},targetRoot)),/configuración/);
  const sqlBefore = await sourcePool.query("SELECT count(*) FROM payments");
  await assert.rejects(
    () =>
      restoreRecovery(
        options({ ...source, sessionSecret: target.sessionSecret }, targetRoot),
      ),
    /base nueva y vacía/,
  );
  assert.deepEqual(
    (await sourcePool.query("SELECT count(*) FROM payments")).rows,
    sqlBefore.rows,
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM pg_tables WHERE schemaname='xenia_pms'",
      )
    ).rows[0].count,
    "0",
  );
  assert.deepEqual(await readdir(targetRoot), []);
});

test("archive paths and incompatible PostgreSQL versions are rejected before loading the destination", async () => {
  const { bundle } = await readRecoveryArchive(options());
  const seal = async (path: string) => {
    const magic = Buffer.from("XENIA-RECOVERY-1\n"),
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(magic);
    const crafted = Buffer.concat([
      magic,
      iv,
      cipher.update(Buffer.from(JSON.stringify(bundle))),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    await writeFile(path, crafted);
  };
  const originalMajor = bundle.database.dumpMajor;
  bundle.database.dumpMajor = 99;
  const incompatible = join(fixture.base, "newer-postgres.enc");
  await seal(incompatible);
  await assert.rejects(
    () => restoreRecovery(options(target, targetRoot, incompatible)),
    /versión de PostgreSQL/,
  );
  assert.equal(
    (
      await targetPool.query(
        "SELECT count(*) FROM pg_tables WHERE schemaname='xenia_pms'",
      )
    ).rows[0].count,
    "0",
  );
  bundle.database.dumpMajor = originalMajor;
  bundle.files[0].path = "../outside.txt";
  const path = join(fixture.base, "crafted.enc");
  await seal(path);
  await assert.rejects(
    () => restoreRecovery(options(target, targetRoot, path)),
    /inválido/,
  );
  assert.deepEqual(await readdir(targetRoot), []);
});

test("source registration is idempotent and restoration retains business records, cash/audit/idempotency/sequences while removing sessions", async () => {
  await sourceRecovery(options(), "register");
  await sourceRecovery(options(), "register");
  await control.store.central.query(
    "UPDATE xenia_control.principals SET active=false,session_version=session_version+1 WHERE id=$1",
    [staff.id],
  );
  restored = await restoreRecovery(options(target, targetRoot));
  assert.notEqual(restored.runtimeId, sourceRuntime);
  assert.deepEqual(await snapshot(targetPool), initialSnapshot);
  const {assertOperationalProfiles}=await import('./operational-profiles-schema');
  await assertOperationalProfiles(targetPool,target);
  const {assertCommercialReports}=await import('./commercial-reports-schema');
  await assertCommercialReports(targetPool,target);
  const {assertCommercialFollowup}=await import('./commercial-followup-schema');
  await assertCommercialFollowup(targetPool,target);
  assert.equal((await targetPool.query("SELECT notes FROM commercial_opportunities WHERE id='12345678-1234-4234-8234-123456789abc'")).rows[0].notes,'Próxima acción conservada');
  assert.equal((await targetPool.query("SELECT notes FROM commercial_activities WHERE opportunity_id='12345678-1234-4234-8234-123456789abc'")).rows[0].notes,'Historial recuperable');
  assert.equal((await targetPool.query("SELECT blocked FROM commercial_contact_preferences WHERE contact_key='email:recovery@example.test'")).rows[0].blocked,true);
  assert.equal((await targetPool.query("SELECT count(*) FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/xenia/commercial-followup'")).rows[0].count,'0');
  assert.equal((await targetPool.query("SELECT count(*) FROM role_permissions WHERE role='comercial' AND resource_key='sidebar:/reports'")).rows[0].count,'0');
  assert.ok(Number((await targetPool.query("SELECT count(*) FROM role_permissions WHERE role='housekeeping'")).rows[0].count)>0);
  assert.equal(
    await readFile(join(targetRoot, "documentos/instrucciones.txt"), "utf8"),
    "Archivo ficticio recuperable\n",
  );
  assert.equal(
    (await targetPool.query("SELECT count(*) FROM sessions")).rows[0].count,
    "0",
  );
  assert.equal(
    (await targetPool.query("SELECT count(*) FROM xenia_pms.login_requests"))
      .rows[0].count,
    "0",
  );
  await setupXeniaPms(target, schema);
  assert.equal((await recoveryState(targetPool)).state, "restored");
  await assert.rejects(
    () => targetPool.query("TRUNCATE payments CASCADE"),
    /bloquead/,
  );
  await assert.rejects(
    () => restoreRecovery(options(target, targetRoot)),
    /vacía/,
  );
  const details = JSON.stringify(
    (
      await control.store.central.query(
        "SELECT details FROM xenia_control.audit WHERE action='pms_recovery_registered'",
      )
    ).rows,
  );
  assert.ok(!details.includes(source.clientSecret));
  assert.ok(!details.includes(source.sessionSecret));
});

test("activation requires a new owner-issued credential and verified files; the source and its old sessions cannot return", async () => {
  await assert.rejects(
    () => activateRecovery(options(target, targetRoot)),
    /rechazó/,
  );
  const path = join(targetRoot, "documentos/instrucciones.txt");
  await writeFile(path, "alterado");
  await assert.rejects(
    () => activateRecovery(options(target, targetRoot)),
    /archivos restaurados/,
  );
  await writeFile(path, "Archivo ficticio recuperable\n");
  const sheet = await control.pms.configure(
    owner,
    source.propertyId,
    source.origin,
    "custom",
    "commercial_validation",
  );
  target.clientSecret = sheet.clientSecret;
  assert.notEqual(target.clientSecret, source.clientSecret);
  await activateRecovery(options(target, targetRoot));
  assert.equal((await recoveryState(targetPool)).state, "ready");
  assert.equal((await recoveryState(sourcePool)).state, "frozen");
  await assert.rejects(
    () => sourcePool.query("UPDATE guests SET last_name='vieja copia'"),
    /bloquead/,
  );
  await assert.rejects(() =>
    control.pms.authenticate(source.clientId, source.clientSecret),
  );
  await assert.rejects(() => control.pms.introspect(target.clientId, oldLease));
  const row = (
    await control.store.central.query(
      "SELECT active_runtime_id FROM xenia_control.pms_installations WHERE client_id=$1",
      [target.clientId],
    )
  ).rows[0];
  assert.equal(row.active_runtime_id, restored.runtimeId);
  const auth = await control.pms.authenticate(
    target.clientId,
    target.clientSecret,
  );
  // Replay after a crash between remote acknowledgement and the local commit.
  await control.pms.ready(target.clientId, auth.credentialVersion, {
    databaseId,
    propertyId: target.propertyId,
    template: "custom",
    mode: target.mode!,
    revision,
    operationsEnabled: true,
    runtimeId: restored.runtimeId,
    recoveryPointId: restored.pointId,
    archiveDigest: freezeResult.archiveDigest,
  });
  assert.equal(
    (
      await control.store.central.query(
        "SELECT count(*) FROM xenia_control.audit WHERE action='pms_recovery_activated'",
      )
    ).rows[0].count,
    "1",
  );
  const body = { leaseToken: oldLease };
  assert.equal(
    (await request(target, sourceRuntime, "/api/pms/introspect", body)).status,
    403,
  );
  assert.equal(
    (await request(target, undefined, "/api/pms/introspect", body)).status,
    403,
  );
  assert.equal(
    (
      await request(target, sourceRuntime, "/api/pms/ready", {
        databaseId,
        propertyId: target.propertyId,
        template: "custom",
        mode: target.mode,
        revision,
        operationsEnabled: true,
        runtimeId: sourceRuntime,
      })
    ).status,
    403,
  );
  await assert.rejects(
    () =>
      control.pms.identity(control.store.central, staff.id, target.clientId),
    /disponible/,
    "restoring the PMS must not revive a centrally revoked user",
  );
  const verifier = randomBytes(32).toString("base64url"),
    grant = await control.pms.grant(
      owner,
      target.clientId,
      pkceChallenge(verifier),
    );
  const lease = await control.pms.exchange(
    target.clientId,
    grant.code,
    verifier,
  );
  assert.equal(
    (
      await request(target, restored.runtimeId, "/api/pms/introspect", {
        leaseToken: lease.leaseToken,
      })
    ).status,
    200,
  );
});

test("recovered cash closures and payment retry keys do not create duplicate financial records", async () => {
  const before = await snapshot(targetPool);
  const replay = await validationCashOperation(
    targetPool,
    "close",
    { operationId: closingId, efectivoContado: 60000 },
    actor,
    closing.shift.id,
  );
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.response.reconciliation, closing.reconciliation);
  assert.deepEqual(await snapshot(targetPool), before);
  const record = (
    await targetPool.query(
      "SELECT payment_request_id FROM payments WHERE id=$1",
      ["recovery-payment"],
    )
  ).rows[0];
  await assert.rejects(
    () =>
      targetPool.query(
        "INSERT INTO payments(reservation_id,amount,method,date,payment_request_id) VALUES('recovery-stay',51000,'cash','2026-12-03',$1)",
        [record.payment_request_id],
      ),
    /unique/,
  );
  assert.equal(
    (await targetPool.query("SELECT count(*) FROM payments")).rows[0].count,
    "1",
  );
});

test("cancelling maintenance resumes only the active source and permanently invalidates that recovery point", async () => {
  const secondArchive = join(fixture.base, "second.enc"),
    second = options(target, targetRoot, secondArchive);
  const point = await freezeAndBackup(second);
  await sourceRecovery(second, "register");
  await sourceRecovery(second, "resume");
  assert.equal((await recoveryState(targetPool)).state, "ready");
  await assert.rejects(
    () => sourceRecovery(second, "register"),
    /mantenimiento/,
  );
  const sheet = await control.pms.configure(
    owner,
    target.propertyId,
    target.origin,
    "custom",
    "commercial_validation",
  );
  target.clientSecret = sheet.clientSecret;
  const credential = await control.pms.authenticate(
    target.clientId,
    target.clientSecret,
  );
  await assert.rejects(
    () =>
      control.pms.ready(target.clientId, credential.credentialVersion, {
        databaseId,
        propertyId: target.propertyId,
        template: "custom",
        mode: target.mode!,
        revision,
        operationsEnabled: true,
        runtimeId: randomUUID(),
        recoveryPointId: point.pointId,
        archiveDigest: point.archiveDigest,
      }),
    /corresponde/,
  );
  assert.equal(
    (
      await control.store.central.query(
        "SELECT cancelled_at IS NOT NULL AS cancelled FROM xenia_control.pms_recovery_points WHERE point_id=$1",
        [point.pointId],
      )
    ).rows[0].cancelled,
    true,
  );
  assert.equal(credential.activeRuntimeId, restored.runtimeId);
  await control.pms.ready(target.clientId, credential.credentialVersion, {
    databaseId,
    propertyId: target.propertyId,
    template: "custom",
    mode: target.mode!,
    revision,
    operationsEnabled: true,
    runtimeId: restored.runtimeId,
  });
});

test("tool and unsafe-file failures keep data fenced; cancellation is available even when no archive was created", async () => {
  const badArchive = join(fixture.base, "failed.enc");
  await symlink(
    join(sourceRoot, "documentos/instrucciones.txt"),
    join(targetRoot, "forbidden-link"),
  );
  await assert.rejects(
    () =>
      freezeAndBackup({
        ...options(target, targetRoot, badArchive),
        pgBin: "/xenia/nonexistent-client",
      }),
    /pg_dump/,
  );
  assert.equal((await recoveryState(targetPool)).state, "frozen");
  await cancelSourceRecovery(target, revision);
  assert.equal((await recoveryState(targetPool)).state, "ready");
  await assert.rejects(
    () => freezeAndBackup(options(target, targetRoot, badArchive)),
    /enlaces simbólicos/,
  );
  await unlink(join(targetRoot, "forbidden-link"));
  await cancelSourceRecovery(target, revision);
  assert.equal((await recoveryState(targetPool)).state, "ready");
  const lostArchive = join(fixture.base, "lost-archive.enc");
  await freezeAndBackup(options(target, targetRoot, lostArchive));
  await sourceRecovery(options(target, targetRoot, lostArchive), "register");
  await unlink(lostArchive);
  await cancelSourceRecovery(target, revision);
  assert.equal(
    (await recoveryState(targetPool)).state,
    "ready",
    "losing the archive must not permanently freeze the still-active source",
  );
  assert.deepEqual(
    await snapshot(sourcePool),
    initialSnapshot,
    "the original business database remains untouched and fenced",
  );
  if (process.env.XENIA_SCREENSHOT_DIR) {
    const dir = join(process.env.XENIA_SCREENSHOT_DIR, "recovery");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "acceptance.json"),
      JSON.stringify(
        {
          scope: "controlled-custom-pms-recovery",
          readyForProduction: false,
          encrypted: true,
          businessRecordsPreserved: true,
          sessionsRemoved: true,
          financialReplayPreserved: true,
          sourceFenced: true,
          runtimeRotated: true,
          revocationsPreserved: true,
          wrongKeyAndTamperingRejected: true,
          cancelledPointInvalidated: true,
          providerCalls: 0,
        },
        null,
        2,
      ) + "\n",
    );
  }
});
test('online PMS backups leave operations available and can only activate through a new frozen handoff',async()=>{
 const path=join(fixture.base,'online.enc');
 await targetPool.query("UPDATE guests SET last_name=last_name WHERE id='recovery-guest'");
 const expected=await snapshot(targetPool),result=await backupOnline(options(target,targetRoot,path));
 assert.equal(result.state,'ready');assert.equal((await recoveryState(targetPool)).state,'ready');
 const {bundle}=await readRecoveryArchive(options(target,targetRoot,path));assert.equal(bundle.kind,'online');
 const next={...target,databaseUrl:await newDatabase('xenia_online_restored'),sessionSecret:randomBytes(40).toString('hex')},root=join(fixture.base,'online-files');await mkdir(root,{mode:0o700});
 const nextPool=pool(next),copied=await restoreRecovery(options(next,root,path));
 assert.deepEqual(await snapshot(nextPool),expected);assert.equal((await recoveryState(nextPool)).state,'restored');
 await assert.rejects(()=>activateRecovery(options(next,root,path)),/rechazó/);
 await freezeSourceFromBackup(options(target,targetRoot,path));await sourceRecovery(options(target,targetRoot,path),'register');
 const sheet=await control.pms.configure(owner,target.propertyId,target.origin,'custom','commercial_validation');next.clientSecret=sheet.clientSecret;
 await activateRecovery(options(next,root,path));assert.equal((await recoveryState(nextPool)).state,'ready');assert.equal((await recoveryState(targetPool)).state,'frozen');
 assert.notEqual(copied.runtimeId,bundle.runtimeId);
});
