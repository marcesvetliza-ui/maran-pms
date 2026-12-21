import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import pg from "pg";
// @ts-expect-error Private Unix socket cluster, no existing database URL.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Offline schema exporter.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { setupXeniaPms, schemaDigest } from "../xenia-pms/setup";
import { coreModelUpgrade, assertCoreModelColumns } from "../xenia-pms/core-model-upgrade";
import { readXeniaPmsConfig } from "../xenia-pms/config";
import { readBackupSnapshot, renderBackupSql } from "../backupSql";
import { prepareExecutive, inspectExecutive, type Context, type SourceV1 } from "./base";

const tables = ["executive_control", "executive_permissions", "executive_identity"];
async function content(pool: pg.Pool) {
  return Promise.all(tables.map(async name =>
    (await pool.query("SELECT * FROM public." + name + " ORDER BY 1")).rows));
}
async function empty(pool: pg.Pool) {
  assert.equal((await pool.query("SELECT FROM pg_tables WHERE schemaname IN ('public','xenia_pms')")).rowCount, 0);
}
// A fresh, unrelated PostgreSQL role must not inherit table access via PUBLIC.
async function checkIsolation(pool: pg.Pool) {
  for (const table of tables) {
    const { rows: [row] } = await pool.query(
      "SELECT has_table_privilege('executive_visitor',$1,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS allowed",
      [table]);
    assert.equal(row.allowed, false);
  }
}

async function freezeChecks(pool: pg.Pool, context: Context, state: string) {
  await pool.query("UPDATE xenia_pms.recovery_state SET state=$1", [state]);
  await assert.rejects(prepareExecutive(pool, context), /mantenimiento/);
  for (const name of tables) {
    const column = name === "executive_permissions" ? "principal" : "singleton";
    for (const command of [
      "DELETE FROM " + name,
      "TRUNCATE " + name,
      "INSERT INTO " + name + " DEFAULT VALUES",
      "UPDATE " + name + " SET " + column + "=" + column,
    ]) await assert.rejects(pool.query(command), { code: "55000" });
  }
}

test("1A · preparación, PMS, recuperación y revocaciones", { timeout: 120000 }, async t => {
  const schema = exportXeniaPmsSchema();
  assert.equal(schemaDigest(schema), coreModelUpgrade.targetDigest);
  assert.doesNotMatch(schema, /executive_/);
  const fixture = createDisposableXeniaPostgres();
  const urls = JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES);
  const pools: pg.Pool[] = [];
  function open(url: string) {
    assert.equal(new URL(url).searchParams.get("host"), join(fixture.base, "socket"));
    const pool = new pg.Pool({ connectionString: url });
    pools.push(pool);
    return pool;
  }
  try {
    const db = open(urls.aurora), restored = open(urls.brisa);
    const config = readXeniaPmsConfig({
      NODE_ENV: "test", DATABASE_URL: urls.aurora,
      XENIA_PMS_MODE: "qa", XENIA_PMS_TEMPLATE: "aurora",
      SESSION_SECRET: randomBytes(40).toString("hex"),
      XENIA_PMS_PROPERTY_ID: randomUUID(), XENIA_PMS_CLIENT_ID: randomUUID(),
      XENIA_PMS_CLIENT_SECRET: randomBytes(40).toString("hex"),
      XENIA_PMS_ORIGIN: "http://127.0.0.1:5191", XENIA_CONTROL_ORIGIN: "http://127.0.0.1:4186",
    })!;
    await db.query("CREATE ROLE executive_visitor NOLOGIN");
    await setupXeniaPms(config, schema);
    process.env.DATABASE_URL = urls.aurora;
    const { loadLodging } = await import("../reports/lodging");
    const report = () => loadLodging("2026-10-01","2026-10-03");
    const baseline = await report();
    assert.ok(baseline.roomCount > 0);
    const { rows: [instance] } = await db.query(`SELECT runtime_id, oid::text FROM
      xenia_pms.recovery_state,pg_database WHERE datname=current_database()`);
    const context: Context = {
      hotel: { kind: "xenia", config }, dataset: randomUUID(), environment: "synthetic",
      authorizeInstance: async target => target.oid === instance.oid && target.runtime === instance.runtime_id,
    };
    let calls = 0;
    const source: SourceV1 = { version: 1, async describe(identity) {
      calls++;
      assert.equal(identity.dataset, context.dataset);
      return { version: 1, synthetic: true };
    }};
    const inspect = (principal: string) => inspectExecutive(db, context, principal, source, true);
    const absent = async () => assert.equal((await db.query(
      "SELECT FROM pg_tables WHERE tablename LIKE 'executive_%'")).rowCount, 0);
    await t.test("Ausente y denegado por defecto", async () => {
      await absent();
      const disconnected = new pg.Pool({ connectionString: urls.aurora });
      await disconnected.end(); // connect() would reject even if no SQL was issued.
      assert.equal(await inspectExecutive(disconnected, context, "qa", source), null);
      assert.equal(calls, 0);
      await assert.rejects(prepareExecutive(db, { ...context, hotel: {
        kind:"xenia", config: { ...config, propertyId: randomUUID() } } }), /identidad/i);
      await absent();
    });
    // The fixture revokes a PMS grant independently of the module.
    await db.query("DELETE FROM role_permissions WHERE role='reception'");
    const operational = async () => {
      const client = await db.connect();
      try {
        const snapshot = await readBackupSnapshot(client);
        return snapshot.tables.filter(x => !tables.includes(x.name)).map(x =>
          [x.name, x.rows.map(r => JSON.stringify(r)).sort()]);
      } finally { client.release(); }
    };
    const original = await operational();
    await t.test("Preparación concurrente, identidad y PMS apagado", async () => {
      const results = await Promise.all([prepareExecutive(db,context),prepareExecutive(db,context)]);
      assert.equal(results.filter(x=>x.created).length,1);
      assert.ok(results.every(x=>!x.enabled));
      assert.equal(await inspect("qa"),null);
      await assert.rejects(prepareExecutive(db,{...context,dataset:randomUUID()}),/Identidad/);
      await checkIsolation(db);
      await assertCoreModelColumns(db);
      assert.deepEqual(await report(),baseline);
    });
    await t.test("Permiso propio, revocación y apagado sin pérdida",async()=>{
      await db.query("INSERT INTO executive_permissions VALUES('qa',true),('blocked',false)");
      await db.query("UPDATE executive_control SET enabled=true");
      await assert.rejects(inspect("unknown"),/denegado/);
      await assert.rejects(inspect("blocked"),/denegado/);
      assert.deepEqual(await inspect("qa"), { version:1, synthetic:true });
      await db.query("UPDATE executive_permissions SET can_inspect=false WHERE principal='qa'");
      await prepareExecutive(db,context);
      await assert.rejects(inspect("qa"),/denegado/);
      assert.equal(calls,1);
      await db.query("UPDATE executive_control SET enabled=false");
      assert.equal(await inspect("qa"),null);
      assert.equal((await db.query("SELECT FROM executive_permissions")).rowCount,2);
      assert.deepEqual(await operational(),original);
    });
    await t.test("Reversión lógica al PMS sin integración",async()=>{
      const before = await content(db);
      await setupXeniaPms(config,schema);
      assert.deepEqual(await content(db),before);
      assert.deepEqual(await report(),baseline);
      assert.equal((await db.query("SELECT FROM role_permissions WHERE role='reception'")).rowCount,0);
    });
    await t.test("Congelamiento y restauración completa en base vacía", async t => {
      // Simulate even the stronger case of restoring a previously enabled flag and valid grant.
      await db.query("INSERT INTO executive_permissions VALUES('allowed',true)");
      await db.query("UPDATE executive_control SET enabled=true");
      await freezeChecks(db,context,"frozen");
      await assert.rejects(inspect("allowed"), /mantenimiento/);
      assert.equal(calls, 1);
      await empty(restored);
      const archive = join(fixture.base,"qa.dump");
      const bin = process.env.XENIA_PG_BIN!;
      execFileSync(join(bin,"pg_dump"),["-Fc","--no-owner","--no-acl","-f",archive,urls.aurora]);
      execFileSync(join(bin,"pg_restore"),["--single-transaction","--no-owner","--no-acl","-d",urls.brisa,archive]);
      assert.deepEqual(await content(restored),await content(db));
      await checkIsolation(restored);
      await freezeChecks(restored,context,"restored");
      await restored.query("UPDATE xenia_pms.recovery_state SET state='ready'");
      assert.equal(await inspectExecutive(restored,context,"allowed",source),null);
      await assert.rejects(inspectExecutive(restored,context,"allowed",source,true),/Continuidad/);
      assert.equal(calls,1);
      const review = { ...context, authorizeInstance: async (target: {database:string})=>target.database==="xenia_hotel_b" };
      assert.deepEqual(await prepareExecutive(restored,review),{created:false,enabled:true});
      await assert.rejects(restored.query("UPDATE executive_control SET version=2"),{code:"23514"});
      assert.equal((await restored.query("SELECT FROM role_permissions WHERE role='reception'")).rowCount,0);
      await restored.query("UPDATE executive_control SET enabled=false");
      assert.equal(await inspectExecutive(restored,review,"allowed",source,true),null);
      await restored.query("UPDATE executive_control SET enabled=true");
      await assert.rejects(inspectExecutive(restored,review,"qa",source,true),/denegado/);
      await t.test("Consulta válida en la misma transacción de sólo lectura", async () => {
        let active: pg.PoolClient | undefined;
        let connections = 0;
        const acquired = (client: pg.PoolClient) => { active = client; connections++; };
        restored.on("acquire", acquired);
        try {
          const result = await inspectExecutive(restored, review, "allowed", {
            version: 1,
            async describe(identity) {
              assert.ok(active);
              assert.equal((await active.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
              return source.describe(identity);
            }
          }, true);
          assert.deepEqual(result, { version: 1, synthetic: true });
          assert.equal(connections, 1);
          assert.equal(calls, 2);
        } finally { restored.off("acquire", acquired); }
      });
      for (const [label, damage, probe, reset] of [
        ["NOT NULL ausente", "ALTER TABLE executive_permissions ALTER COLUMN can_inspect DROP NOT NULL",
          "SELECT attnotnull AS ok FROM pg_attribute WHERE attrelid='executive_permissions'::regclass AND attname='can_inspect'",
          "ALTER TABLE executive_permissions ALTER COLUMN can_inspect SET NOT NULL"],
        ["Trigger ausente", "DROP TRIGGER xenia_write_fence ON executive_permissions",
          "SELECT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='executive_permissions'::regclass AND tgname='xenia_write_fence') AS ok",
          "CREATE TRIGGER xenia_write_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON executive_permissions FOR EACH STATEMENT EXECUTE FUNCTION xenia_pms.require_writable()"],
      ]) {
        await t.test(label + " impide consultar sin reparar", async () => {
          const before = calls;
          await restored.query(damage);
          try {
            await assert.rejects(inspectExecutive(restored, review, "allowed", source, true),
              /Estructura incompatible: executive_permissions/);
            assert.equal(calls - before, 0, "llamadas indebidas a la fuente");
            assert.equal((await restored.query(probe)).rows[0].ok, false);
            await assert.rejects(prepareExecutive(restored,review),/Estructura/);
          } finally { await restored.query(reset); } // Only the fixture restores the original DDL.
        });
      }
    });
    await t.test("SQL de Maran reconstruido con DDL versionado en otro destino vacío", async()=>{
      const origin = open(urls.extra), dest = open(fixture.env.XENIA_CONTROL_DATABASE_URL);
      await empty(origin);
      await empty(dest);
      const local: Context = { hotel: { kind:"maran", property:"demo", installation:"local-a" },
        dataset: randomUUID(), environment:"synthetic",
        authorizeInstance: async target => target.database==="xenia_hotel_c" };
      await origin.query(schema);
      await origin.query("INSERT INTO room_types(id,code,name) VALUES ('qa','QA','Synthetic')");
      await origin.query("INSERT INTO rooms(room_number, room_type_id) VALUES ('X1','qa')");
      await prepareExecutive(origin,local);
      await origin.query("INSERT INTO executive_permissions VALUES('blocked',false),('qa',true)");
      const client = await origin.connect();
      let sql;
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        sql = renderBackupSql(await readBackupSnapshot(client));
        await client.query("COMMIT");
      } finally { client.release(); }
      const review = { ...local, authorizeInstance: async (target:{database:string})=>target.database==="xenia_control" };
      await dest.query(schema);
      await prepareExecutive(dest,review);
      await dest.query(sql);
      await checkIsolation(dest);
      assert.deepEqual((await dest.query("SELECT room_number,room_type_id FROM rooms")).rows,
        [{room_number:"X1",room_type_id:"qa"}]);
      assert.deepEqual(await content(dest),await content(origin));
      await assert.rejects(prepareExecutive(dest,local),/Continuidad/);
      assert.equal((await prepareExecutive(dest,review)).enabled,false);
      await assert.rejects(dest.query("INSERT INTO executive_permissions VALUES('qa',true)"),{code:"23505"});
      await assert.rejects(dest.query("UPDATE executive_control SET version=2"),{code:"23514"});
    });
  } finally {
    try {
      await Promise.all(pools.map(pool=>pool.end()));
      if (process.env.DATABASE_URL === urls.aurora) await (await import("../db")).pool.end();
    } finally { fixture.close(); }
  }
});
