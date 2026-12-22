import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
// @ts-expect-error Disposable socket fixture.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Offline schema.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { setupXeniaPms } from "../xenia-pms/setup";
import { backupOnline, freezeSourceFromBackup, restoreRecovery } from "../xenia-pms/recovery";
import { prepareExecutive, type Context } from "./base";
import { prepareCapture, captureTables } from "./capture-schema";
import { restrictRestoredExecutive, reauthorizeExecutive } from "./recovery-access";

test("2C.1 · recuperación custom con autorización explícita", { timeout: 120000 }, async t => {
  const fixture = createDisposableXeniaPostgres();
  const { aurora, brisa } = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  const source = new pg.Pool({ connectionString: aurora });
  const target = new pg.Pool({ connectionString: brisa });
  const roleUrl = new URL(brisa);
  roleUrl.username = "executive_lab_worker";
  const worker = new pg.Pool({ connectionString: roleUrl.href });
  const closedClients: Promise<void>[] = [];
  for (const pool of [source, target, worker]) pool.on("connect", c => {
    closedClients.push(new Promise(resolve => c.once("end", () => resolve())));
  });
  const config = {
    template: "custom" as const, propertyName: "Laboratorio", operationsEnabled: true, production: false,
    databaseUrl: aurora, sessionSecret: randomBytes(40).toString("hex"), origin: "http://127.0.0.1:5191",
    controlOrigin: "http://127.0.0.1:4186", propertyId: randomUUID(), clientId: randomUUID(),
    clientSecret: randomBytes(40).toString("hex")
  };
  const options = {
    config, revision: "fc625fbeddb6e38f8301e234725d36931d42be73", key: randomBytes(32),
    filesRoot: mkdtempSync(join(fixture.base, "src-")), archive: join(fixture.base, "copy.enc"),
    pgBin: process.env.XENIA_PG_BIN
  };
  const next = { ...config, databaseUrl: brisa, sessionSecret: randomBytes(40).toString("hex") };
  const dataset = randomUUID();
  const acl = async (pool: pg.Pool) => (await pool.query(`SELECT
    has_table_privilege('executive_lab_worker','executive_photos','SELECT') AS can_read,
    has_function_privilege('executive_lab_worker',oid,'EXECUTE') AS can_call,
    has_function_privilege('public',oid,'EXECUTE') AS public_call FROM pg_proc WHERE proname='executive_record'`)).rows[0];
  const active = { can_read: true, can_call: true, public_call: false };
  const closed = { can_read: false, can_call: false, public_call: false };
  const record = "SELECT executive_record('start',gen_random_uuid(),$1,'2027-04-01',now(),NULL,NULL)";
  const tables = ["executive_control", "executive_permissions", "executive_identity", ...captureTables];
  const rows = async (pool: pg.Pool) => Promise.all(tables.map(async name =>
    (await pool.query(`SELECT to_jsonb(t) FROM public.${name} t ORDER BY 1`)).rows));
  try {
    await setupXeniaPms(config, exportXeniaPmsSchema());
    const original = (await source.query("SELECT runtime_id,oid::text FROM xenia_pms.recovery_state,pg_database WHERE datname=current_database()")).rows[0];
    const ctx: Context = { hotel: { kind: "xenia", config }, dataset, environment: "synthetic",
      authorizeInstance: async x => x.runtime === original.runtime_id && x.oid === original.oid };
    await source.query("CREATE ROLE executive_lab_worker LOGIN");
    await prepareExecutive(source, ctx);
    await prepareCapture(source, ctx);
    await source.query(`UPDATE executive_control SET enabled=true;
      INSERT INTO executive_permissions VALUES ('executive_lab_worker',false);
      INSERT INTO executive_capture_access SELECT 'executive_lab_worker',true,oid FROM pg_database WHERE datname=current_database();
      INSERT INTO executive_attempts(id,dataset,cut,principal,status)
        SELECT gen_random_uuid(),dataset,'2027-03-01','executive_lab_worker','complete' FROM executive_identity;
      INSERT INTO executive_photos SELECT dataset,cut,id,1,
        '{"label":"HISTORIA SINTÉTICA DE LABORATORIO","horizon":1,"days":[{"date":"2027-03-01"}]}' FROM executive_attempts`);
    assert.deepEqual(await acl(source), active);
    const point = await backupOnline(options);
    const copy = await restoreRecovery({ ...options, config: next, filesRoot: mkdtempSync(join(fixture.base, "dst-")) });
    const oid = (await target.query("SELECT oid::text FROM pg_database WHERE datname=current_database()")).rows[0].oid;
    const dest: Context = { ...ctx, hotel: { kind: "xenia", config: next },
      authorizeInstance: async x => x.runtime === copy.runtimeId && x.oid === oid };
    const approve = async () => true;
    const grant = () => reauthorizeExecutive(source, target, dest, approve);

    await t.test("ACL cruda de 2B y aislamiento antes de conceder acceso", async () => {
      assert.equal(copy.state, "restored");
      assert.deepEqual(await acl(target), { can_read: false, can_call: true, public_call: true });
      await assert.rejects(restrictRestoredExecutive(target, { ...dest, dataset: randomUUID() }), /identity/);
      await assert.rejects(restrictRestoredExecutive(source, ctx), /identity/);
      // pg_dump does not supply cluster roles. Simulate a missing worker before its first login.
      await source.query("ALTER ROLE executive_lab_worker RENAME TO absent_fixture_worker");
      try {
        await restrictRestoredExecutive(target, dest);
        assert.equal((await target.query(`SELECT has_function_privilege('public',oid,'EXECUTE') AS allowed
          FROM pg_proc WHERE proname='executive_record'`)).rows[0].allowed, false);
        assert.equal((await target.query("SELECT FROM pg_roles WHERE rolname='executive_lab_worker'")).rowCount, 0);
      } finally {
        await source.query("ALTER ROLE absent_fixture_worker RENAME TO executive_lab_worker");
      }
      await restrictRestoredExecutive(target, dest);
      await restrictRestoredExecutive(target, dest);
      assert.deepEqual(await acl(target), closed);
      assert.deepEqual(await rows(target), await rows(source));
      await assert.rejects(worker.query("SELECT * FROM executive_photos"), { code: "42501" });
      await assert.rejects(worker.query(record, [dataset]), { code: "42501" });
      for (const name of tables)
        await assert.rejects(target.query(`DELETE FROM ${name} WHERE false`), { code: "55000" });
      await assert.rejects(grant(), /recovery identity/);
    });

    await freezeSourceFromBackup(options);
    await t.test("Origen congelado y destino restaurado siguen cerrados", async () => {
      await assert.rejects(grant(), /target denied/);
      await assert.rejects(source.query("UPDATE executive_control SET enabled=false"), { code: "55000" });
      assert.deepEqual(await acl(target), closed);
    });

    // Fixture owner simulates an independently approved PMS handoff. No Central call.
    await target.query("UPDATE xenia_pms.recovery_state SET state='ready' WHERE state='restored'");
    await t.test("Sin autorización, sin continuidad o con permisos inesperados se deniega", async () => {
      await assert.rejects(reauthorizeExecutive(source, target, dest, async () => false), /approval denied/);
      await assert.rejects(reauthorizeExecutive(source, target, { ...dest, authorizeInstance: ctx.authorizeInstance }, approve), /Continuidad/);
      await target.query("UPDATE executive_permissions SET can_inspect=true");
      await assert.rejects(grant(), /inspection revoked/);
      await target.query("UPDATE executive_permissions SET can_inspect=false");
      await target.query("GRANT SELECT (payload) ON executive_photos TO executive_lab_worker");
      await assert.rejects(grant(), /ACL/);
      await target.query("REVOKE SELECT (payload) ON executive_photos FROM executive_lab_worker");
      await assert.rejects(reauthorizeExecutive(source, target, dest, async () => {
        await source.query("REVOKE SELECT ON executive_photos FROM executive_lab_worker");
        return true;
      }), /ACL/);
      await assert.rejects(grant(), /ACL/);
      await source.query("GRANT SELECT ON executive_photos TO executive_lab_worker");
      assert.deepEqual(await acl(target), closed);
    });
    await t.test("Sin coincidencia del punto de recuperación no se invoca al aprobador", async () => {
      await target.query("UPDATE xenia_pms.recovery_state SET point_id=gen_random_uuid()");
      let calls = 0;
      await assert.rejects(reauthorizeExecutive(source, target, dest, async () => {
        calls++;
        return true;
      }), /target denied/);
      assert.equal(calls, 0);
      assert.deepEqual(await acl(target), closed);
      await target.query("UPDATE xenia_pms.recovery_state SET point_id=$1", [point.pointId]);
    });
    await t.test("Revocación antes y durante la decisión", async () => {
      await assert.rejects(reauthorizeExecutive(source, target, dest, async () => {
        await target.query("UPDATE executive_capture_access SET allowed=false");
        return true;
      }), /revoked/);
      await assert.rejects(grant(), /target denied/);
      assert.deepEqual(await acl(target), closed);
      assert.equal((await target.query("SELECT allowed FROM executive_capture_access")).rows[0].allowed, false);
      await target.query("UPDATE executive_capture_access SET allowed=true");
    });
    await t.test("Una autorización exacta, sin escritura directa ni ampliación de revocaciones", async () => {
      await reauthorizeExecutive(source, target, dest, async x =>
        x.runtime === copy.runtimeId && x.databaseOid === oid && x.dataset === dataset &&
        x.point === point.pointId && x.digest === point.archiveDigest &&
        x.property === config.propertyId && x.installation === config.clientId);
      assert.deepEqual(await acl(target), active);
      assert.equal((await worker.query("SELECT can_inspect FROM executive_permissions")).rows[0].can_inspect, false);
      assert.equal((await worker.query("SELECT origin::text FROM executive_capture_access")).rows[0].origin, oid);
      assert.deepEqual((await rows(target)).filter((_, i) => tables[i] !== "executive_capture_access"),
        (await rows(source)).filter((_, i) => tables[i] !== "executive_capture_access"));
      for (const name of tables)
        await assert.rejects(worker.query(`DELETE FROM ${name} WHERE false`), { code: "42501" });
      await assert.rejects(worker.query("SELECT FROM reservations"), { code: "42501" });
      await worker.query(record, [dataset]);
      await target.query("REVOKE SELECT ON executive_photos FROM executive_lab_worker");
      await assert.rejects(grant(), /target denied/);
      await assert.rejects(worker.query("SELECT FROM executive_photos"), { code: "42501" });
    });
  } finally {
    await Promise.all([worker.end(), source.end(), target.end()]);
    await Promise.all(closedClients);
    fixture.close();
  }
});
