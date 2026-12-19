import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawnSync } from 'node:child_process';
import pg from "pg";
// @ts-expect-error Fixture creates and owns a Unix-socket-only cluster.
import { createDisposableXeniaPostgres } from "../../script/xenia-control-postgres.mjs";
// @ts-expect-error Pure SQL export without database access.
import { exportXeniaPmsSchema } from "../../script/xenia-pms-schema.mjs";
import { readXeniaPmsConfig } from "./config";
import { setupXeniaPms, schemaDigest } from "./setup";
import { upgradeXeniaPmsModel } from "./core-model-cli";
import { coreModelUpgrade } from "./core-model-upgrade";

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, root: pg.Pool, legacy: string, target: string;
before(async () => {
  fixture = createDisposableXeniaPostgres();
  root = new pg.Pool({ connectionString: fixture.env.XENIA_CONTROL_DATABASE_URL });
  legacy = await readFile(new URL("./fixtures/legacy-model-b1a5096d.sql", import.meta.url), "utf8");
  target = exportXeniaPmsSchema();
  assert.equal(schemaDigest(legacy), coreModelUpgrade.sourceDigest);
  assert.equal(schemaDigest(target), coreModelUpgrade.targetDigest);
}, { timeout: 60000 });
after(async () => { await root?.end(); fixture?.close(); });

async function installation() {
  const name = "model_test_" + randomUUID().replaceAll("-", "");
  await root.query(`CREATE DATABASE "${name}"`);
  const url = new URL(fixture.env.XENIA_CONTROL_DATABASE_URL); url.pathname = "/" + name;
  const config = readXeniaPmsConfig({ NODE_ENV: "test", DATABASE_URL: url.href,
    XENIA_PMS_MODE: "qa", XENIA_PMS_TEMPLATE: "aurora", SESSION_SECRET: randomBytes(40).toString("hex"),
    XENIA_PMS_PROPERTY_ID: randomUUID(), XENIA_PMS_CLIENT_ID: randomUUID(), XENIA_PMS_CLIENT_SECRET: randomBytes(40).toString("hex"),
    XENIA_PMS_ORIGIN: "http://127.0.0.1:5191", XENIA_CONTROL_ORIGIN: "http://127.0.0.1:4186" })!;
  await setupXeniaPms(config, legacy);
  return { config, pool: new pg.Pool({ connectionString: url.href }) };
}

test("preview writes nothing; explicit upgrade preserves every original field, property configuration and permission", { timeout: 60000 }, async () => {
  const { config, pool } = await installation();
  try {
    await pool.query("UPDATE system_settings SET value='Identidad propia Costa' WHERE key='hotel_name'");
    await pool.query("UPDATE system_settings SET value='reservas@example.test' WHERE key='hotel_email'");
    await pool.query("DELETE FROM role_permissions WHERE role='reception'");
    const columns = (await pool.query(`SELECT table_name,array_agg(column_name::text ORDER BY ordinal_position) AS columns
      FROM information_schema.columns WHERE table_schema='public' GROUP BY table_name ORDER BY table_name`)).rows;
    const snapshots: string[] = [];
    const capture = async (table: string, cols: string[]) => (await pool.query(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text AS value
      FROM (SELECT ${cols.map(c => '"' + c + '"').join(',')} FROM public."${table}") t`)).rows[0].value;
    for (const row of columns) snapshots.push(await capture(row.table_name, row.columns));
    const preview = await upgradeXeniaPmsModel(config, target);
    assert.equal(preview.status, "core_model_upgrade_preview");
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present, null);
    await assert.rejects(setupXeniaPms(config, target), /todavía no fue aplicada/);
    const result = await upgradeXeniaPmsModel(config, target, true);
    assert.equal(result.status, "core_model_upgrade_verified"); assert.equal(result.applied, true);
    for (let i = 0; i < columns.length; i++)
      assert.equal(await capture(columns[i].table_name, columns[i].columns), snapshots[i], columns[i].table_name);
    assert.equal((await pool.query("SELECT schema_digest FROM xenia_pms.installation")).rows[0].schema_digest, coreModelUpgrade.sourceDigest);
    assert.equal((await setupXeniaPms(config, target)).alreadyInitialized, true);
    const repeated = await upgradeXeniaPmsModel(config, target, true);
    assert.equal(repeated.applied, false); assert.equal(repeated.alreadyApplied, true);
  } finally { await pool.end(); }
});

test("wrong property and unknown compiled model are rejected without a journal", async () => {
  const { config, pool } = await installation();
  try {
    await assert.rejects(upgradeXeniaPmsModel({ ...config, propertyId: randomUUID() }, target, true));
    await assert.rejects(upgradeXeniaPmsModel(config, target + "\n", true), /modelo compilado/);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present, null);
  } finally { await pool.end(); }
});

test("a conflicting physical column rolls back the whole migration and leaves original rows intact", async () => {
  const { config, pool } = await installation();
  try {
    await pool.query("ALTER TABLE charges ADD COLUMN charge_type_id integer");
    const before = (await pool.query("SELECT count(*) FROM reservations")).rows[0].count;
    await assert.rejects(upgradeXeniaPmsModel(config, target, true), /catálogo/);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present, null);
    assert.equal((await pool.query("SELECT count(*) FROM reservations")).rows[0].count, before);
    assert.equal((await pool.query("SELECT to_regclass('public.reservation_relocations') AS present")).rows[0].present, null);
  } finally { await pool.end(); }
});

test("a recorded upgrade never conceals a missing column or a tampered migration digest", async () => {
  const { config, pool } = await installation();
  try {
    await upgradeXeniaPmsModel(config, target, true);
    await pool.query("ALTER TABLE web_checkins DROP COLUMN stay_snapshot");
    await assert.rejects(setupXeniaPms(config, target), /catálogo/);
    await pool.query("ALTER TABLE web_checkins ADD COLUMN stay_snapshot jsonb");
    await pool.query("UPDATE xenia_pms.core_model_upgrades SET migration_digest='changed'");
    await assert.rejects(setupXeniaPms(config, target), /registro de actualización/);
  } finally { await pool.end(); }
});

test("concurrent operators apply once under the setup lock", async () => {
  const { config, pool } = await installation();
  try {
    const results = await Promise.all([upgradeXeniaPmsModel(config, target, true), upgradeXeniaPmsModel(config, target, true)]);
    assert.equal(results.filter(r => r.applied).length, 1);
    assert.equal((await pool.query("SELECT count(*) FROM xenia_pms.core_model_upgrades")).rows[0].count, "1");
  } finally { await pool.end(); }
});

test("a recovery in progress blocks migration and newly added tables receive the recovery write fence", async () => {
  const { config, pool } = await installation();
  try {
    await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
    await assert.rejects(upgradeXeniaPmsModel(config, target, true), /recuperación debe estar cerrada/);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present, null);
    await pool.query("UPDATE xenia_pms.recovery_state SET state='ready'");
    await upgradeXeniaPmsModel(config, target, true);
    await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
    await assert.rejects(pool.query(`INSERT INTO reservation_relocations(operation_id,reservation_id,request_hash,result)
      VALUES('synthetic-operation','synthetic-stay','synthetic-hash','{}')`), { code: '55000' });
    await assert.rejects(pool.query("UPDATE xenia_pms.core_model_upgrades SET migration_digest='changed'"), { code: '55000' });
  } finally { await pool.end(); }
});

test("new references follow imported short codes and an existing counter is never reset", async () => {
  const { config, pool } = await installation();
  try {
    await pool.query(`INSERT INTO reservations SELECT (jsonb_populate_record(NULL::reservations,
      to_jsonb(r)||'{"id":"imported-code-test","reservation_code":"RES-001234"}'::jsonb)).*
      FROM reservations r LIMIT 1`);
    await upgradeXeniaPmsModel(config, target, true);
    assert.equal((await pool.query("SELECT nextval('reservation_short_code_seq')::text AS value")).rows[0].value, "1235");
    await setupXeniaPms(config, target);
    assert.equal((await pool.query("SELECT nextval('reservation_short_code_seq')::text AS value")).rows[0].value, "1236");
  } finally { await pool.end(); }
});

test("the compiled CLI previews without running setup, then applies only with explicit property confirmation", async () => {
  const { config, pool } = await installation();
  const env = {
    PATH: process.env.PATH, NODE_ENV:'test', DATABASE_URL:config.databaseUrl, SESSION_SECRET:config.sessionSecret,
    XENIA_PMS_MODE:config.mode, XENIA_PMS_TEMPLATE:config.template, XENIA_CONTROL_ORIGIN:config.controlOrigin,
    XENIA_PMS_ORIGIN:config.origin, XENIA_PMS_PROPERTY_ID:config.propertyId, XENIA_PMS_CLIENT_ID:config.clientId,
    XENIA_PMS_CLIENT_SECRET:config.clientSecret, XENIA_PMS_OPERATIONS_ENABLED:String(config.operationsEnabled),
  };
  const run = (args: string[] = []) => spawnSync(process.execPath, ['dist/xenia-pms/core-model-upgrade.js',...args],
    {env,encoding:'utf8',timeout:15000});
  try {
    const preview = run();
    assert.equal(preview.status,0,preview.stderr);
    assert.equal(JSON.parse(preview.stdout).status,'core_model_upgrade_preview');
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present,null);
    assert.notEqual(run(['--apply']).status,0);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present,null);
    const applied = run(['--apply','--confirm-property',config.propertyId]);
    assert.equal(applied.status,0,applied.stderr);
    assert.equal(JSON.parse(applied.stdout).status,'core_model_upgrade_verified');
    assert.equal((await setupXeniaPms(config,target)).alreadyInitialized,true);
  } finally { await pool.end(); }
});
