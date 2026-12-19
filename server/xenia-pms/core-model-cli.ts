import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { readXeniaPmsConfig, type XeniaPmsConfig } from "./config";
import { assertXeniaPmsBinding } from "./binding";
import { recoveryState, prepareRecoverySchema, RECOVERY_LOCK } from "./recovery-state";
import { schemaDigest } from "./model-digest";
import { applyCoreModelUpgrade, assertCoreModelUpgrade, coreModelUpgrade } from "./core-model-upgrade";

export async function upgradeXeniaPmsModel(config: XeniaPmsConfig, schema: string, apply = false) {
  if (schemaDigest(schema) !== coreModelUpgrade.targetDigest) throw Error("El modelo compilado no coincide con esta migración.");
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    await client.query("SET LOCAL search_path=public; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(87934230)");
    if (apply) await client.query("SELECT pg_advisory_xact_lock($1)", [RECOVERY_LOCK]);
    await assertXeniaPmsBinding(client, config);
    if ((await recoveryState(client)).state !== "ready") throw Error("La recuperación debe estar cerrada antes de actualizar el modelo.");
    const source = (await client.query("SELECT schema_digest FROM xenia_pms.installation WHERE singleton=true")).rows[0]?.schema_digest;
    if (source !== coreModelUpgrade.sourceDigest) throw Error("La instalación no usa el modelo de origen aprobado.");
    const journal = (await client.query("SELECT to_regclass('xenia_pms.core_model_upgrades') AS present")).rows[0].present;
    const installed = journal && ((await client.query("SELECT 1 FROM xenia_pms.core_model_upgrades WHERE version=$1", [coreModelUpgrade.version])).rowCount ?? 0) > 0;
    if (installed) await assertCoreModelUpgrade(client, source, coreModelUpgrade.targetDigest);
    const result = apply ? await applyCoreModelUpgrade(client, source, coreModelUpgrade.targetDigest) : { applied: false, version: coreModelUpgrade.version };
    if (apply) await prepareRecoverySchema(client);
    await client.query("COMMIT");
    return { ...result, status: apply || installed ? "core_model_upgrade_verified" : "core_model_upgrade_preview",
      alreadyApplied: Boolean(installed), operationalDataImported: false, permissionsChanged: false, providersCalled: false };
  } catch (error) {
    await client?.query("ROLLBACK");
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = readXeniaPmsConfig(process.env);
  if (!config) throw Error("Esta herramienta requiere una instalación Xenia identificada.");
  const apply = process.argv.includes("--apply");
  const confirmIndex = process.argv.indexOf("--confirm-property");
  if (apply && (confirmIndex < 0 || process.argv[confirmIndex + 1] !== config.propertyId))
    throw Error("La aplicación requiere --confirm-property con el identificador de esta propiedad.");
  const schema = await readFile("dist/xenia-pms/schema.sql", "utf8");
  console.log(JSON.stringify(await upgradeXeniaPmsModel(config, schema, apply)));
}
