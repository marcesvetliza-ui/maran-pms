import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { readXeniaPmsConfig, pmsInstallationMode, type XeniaPmsConfig } from "./config";
import {
  XENIA_QA_READ_RESOURCES,
  XENIA_QA_WRITE_RESOURCES,
  XENIA_QA_OPERATIONS_RESOURCES,
  XENIA_QA_OPERATE_STAY,
  XENIA_COMMERCIAL_SETUP_RESOURCES,
  XENIA_RECEPTION_PREPARATION_RESOURCES,
} from "../../shared/xeniaPms";
import { assertXeniaPmsBinding } from "./binding";
import { ACCOMMODATION_PERMISSION } from "../../shared/accommodationPermission";
import { prepareQaOperationsSchema } from "./operations-schema";
import { prepareValidationCashSchema } from './validation-cash';
import { prepareRecoverySchema, recoveryState } from './recovery-state';
import { prepareOffsiteJournal } from '../xenia-backup/journal';
import { assertCoreModelUpgrade, coreModelUpgrade, prepareCoreModelRuntime } from './core-model-upgrade';
import { schemaDigest } from './model-digest';
import { assertCommercialSchema, prepareCommercialSchema } from './commercial-schema';
import { assertDailyReportSchema,prepareDailyReportSchema } from './daily-report-schema';
import {assertOperationalModules,assertOperationalModuleConfig,operationalModuleEnabled,prepareOperationalModuleSchema} from './operational-modules-schema';
import {OPERATIONAL_MODULES} from '../../shared/xeniaOperationalModules';
import {assertOperationalProfiles,prepareOperationalProfiles} from './operational-profiles-schema';
import {assertCommercialReports,assertCommercialReportsConfig,prepareCommercialReports} from './commercial-reports-schema';
import {assertFollowupConfig,prepareCommercialFollowup} from './commercial-followup-schema';
import {RECOVERY_LOCK} from './recovery-state';
export { schemaDigest } from './model-digest';

// Upgrade bound QA installations once. Later local revocations stay revoked.
async function seedAccommodationPermission(connection: pg.PoolClient) {
  const marker = await connection.query(
    "INSERT INTO resource_permission_seeds(resource_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING resource_key",
    [ACCOMMODATION_PERMISSION],
  );
  if (marker.rows.length)
    await connection.query(
      `INSERT INTO role_permissions(role,resource_key)
       SELECT role,$1 FROM role_permissions
       WHERE resource_key='sidebar:/reservations' AND role IN ('admin','manager','reception')
       ON CONFLICT DO NOTHING`,
      [ACCOMMODATION_PERMISSION],
    );
}

// Add the new configuration permissions once to existing preparation databases.
// Re-running setup never re-grants a permission revoked locally afterwards.
async function seedReceptionPreparation(connection: pg.PoolClient, mode: string) {
  if (mode === 'qa') return;
  const marker = await connection.query(`INSERT INTO resource_permission_seeds(resource_key)
    VALUES('xenia-commercial:reception-preparation:v1') ON CONFLICT DO NOTHING RETURNING resource_key`);
  if (!marker.rows.length) return;
  for (const resource of XENIA_RECEPTION_PREPARATION_RESOURCES)
    await connection.query(`INSERT INTO role_permissions(role,resource_key) VALUES('admin',$1) ON CONFLICT DO NOTHING`, [resource]);
}

async function seedQaOperations(connection: pg.PoolClient, config: XeniaPmsConfig) {
  if (!config.operationsEnabled) return;
  const marker = await connection.query(
    "INSERT INTO resource_permission_seeds(resource_key) VALUES('xenia-qa:operations:v1') ON CONFLICT DO NOTHING RETURNING resource_key",
  );
  if (!marker.rows.length) return;
  for (const role of ["admin", "manager", "reception", "xenia_viewer"])
    for (const resource of [...XENIA_QA_OPERATIONS_RESOURCES,
      ...(role === "xenia_viewer" ? [] : [XENIA_QA_OPERATE_STAY])])
      await connection.query(
        `INSERT INTO role_permissions(role,resource_key)
         SELECT $1,$2 WHERE EXISTS (SELECT 1 FROM role_permissions WHERE role=$1 AND resource_key='sidebar:/planning')
         ON CONFLICT DO NOTHING`, [role, resource],
      );
  if (pmsInstallationMode(config) === 'commercial_validation') return;
  await connection.query(`INSERT INTO cash_register_configs(id,area,area_label,shifts_per_day,is_active)
    VALUES('xenia-qa-reception','reception','Recepción de prueba',1,true) ON CONFLICT DO NOTHING`);
  await connection.query(`INSERT INTO charge_types(id,label,description,default_amount,category,active,allow_price_edit,allow_recurring)
    VALUES('xenia-qa-water','Agua de prueba','Agua de prueba',1000,'minibar',true,true,false) ON CONFLICT DO NOTHING`);
}

export async function setupXeniaPms(config: XeniaPmsConfig, schema: string) {
  const mode = pmsInstallationMode(config);
  if (mode === 'commercial_setup' && (config.template !== 'custom' || config.operationsEnabled))
    throw Error('La preparación comercial requiere custom sin operaciones.');
  if (mode === 'commercial_validation' && (config.template !== 'custom' || !config.operationsEnabled))
    throw Error('La validación comercial requiere custom y su circuito de pruebas.');
  assertOperationalModuleConfig(config);
  assertCommercialReportsConfig(config);
  assertFollowupConfig(config);
  if(config.dailyReportEnabled&&(pmsInstallationMode(config)!=='commercial_validation'||config.template!=='custom'||!config.operationsEnabled))
    throw Error('La planilla diaria requiere una instalación custom de validación con operaciones habilitadas.');
  if (
    !schema.startsWith("CREATE ") ||
    !schema.includes('CREATE TABLE "reservations"')
  )
    throw new Error("El esquema compilado del PMS no es válido.");
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: 5000,
    max: 1,
  });
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    await connection.query("SELECT pg_advisory_xact_lock(87934230)");
    if(config.commercialFollowupEnabled)await connection.query('SELECT pg_advisory_xact_lock($1)',[RECOVERY_LOCK]);
    const existing = await connection.query(
      "SELECT to_regclass('xenia_pms.installation') AS binding",
    );
    if (existing.rows[0].binding) {
      await assertXeniaPmsBinding(connection, config);
      const row = (
        await connection.query(
          "SELECT schema_digest FROM xenia_pms.installation WHERE singleton=true",
        )
      ).rows[0];
      if (row.schema_digest !== schemaDigest(schema))
        await assertCoreModelUpgrade(connection, row.schema_digest, schemaDigest(schema));
      if (config.commercialModulesEnabled) await assertCommercialSchema(connection);
      if (config.dailyReportEnabled) await assertDailyReportSchema(connection);
      await assertOperationalModules(connection,config);
      await assertOperationalProfiles(connection,config);
      await assertCommercialReports(connection,config);
      if ((await connection.query("SELECT to_regclass('xenia_pms.recovery_state') AS present")).rows[0].present &&
          (await recoveryState(connection)).state !== 'ready') {
        await connection.query('COMMIT');
        return { alreadyInitialized: true };
      }
      // Explicit, additive preparation of old QA databases; their mode remains QA.
      if(config.commercialFollowupEnabled)await prepareCommercialFollowup(connection,config);
      await connection.query("ALTER TABLE xenia_pms.installation ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'qa' CHECK(mode IN ('qa','commercial_setup'))");
      await seedAccommodationPermission(connection);
      await seedReceptionPreparation(connection, mode);
      if (config.operationsEnabled) await prepareQaOperationsSchema(connection);
      if (mode === 'commercial_validation') await prepareValidationCashSchema(connection);
      await seedQaOperations(connection, config);
      if (schemaDigest(schema) === coreModelUpgrade.targetDigest) await prepareCoreModelRuntime(connection);
      await prepareOffsiteJournal(connection,'xenia_pms');await prepareRecoverySchema(connection);
      await connection.query("COMMIT");
      return { alreadyInitialized: true };
    }
    const tables = await connection.query(
      "SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%' LIMIT 1",
    );
    if (tables.rows.length)
      throw new Error(
        "El PMS de pruebas requiere una base nueva y exclusiva; se conservaron los datos existentes.",
      );
    await connection.query(schema);
    await connection.query(`CREATE SCHEMA xenia_pms;
      CREATE TABLE xenia_pms.installation(singleton boolean PRIMARY KEY CHECK(singleton),property_id uuid NOT NULL,client_id uuid NOT NULL,template text NOT NULL,schema_digest text NOT NULL,database_instance_id uuid NOT NULL,mode text NOT NULL CHECK(mode IN ('qa','commercial_setup','commercial_validation')),created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE xenia_pms.principal_links(principal_id uuid PRIMARY KEY,user_id varchar UNIQUE NOT NULL REFERENCES public.system_users(id));
      CREATE TABLE xenia_pms.login_requests(state_hash text PRIMARY KEY,flow_hash text NOT NULL,verifier text NOT NULL,expires_at timestamptz NOT NULL);
      CREATE TABLE public.sessions(sid varchar PRIMARY KEY,sess json NOT NULL,expire timestamp(6) NOT NULL);
      CREATE INDEX sessions_expire_idx ON public.sessions(expire);`);
    await connection.query(
      "INSERT INTO xenia_pms.installation(singleton,property_id,client_id,template,schema_digest,database_instance_id,mode) VALUES(true,$1,$2,$3,$4,$5,$6)",
      [
        config.propertyId,
        config.clientId,
        config.template,
        schemaDigest(schema),
        randomUUID(),
        mode,
      ],
    );
    if (config.template !== "custom") {
      await connection.query(
        "INSERT INTO room_types(id,code,name,description,base_occupancy,max_occupancy) VALUES('xenia-qa-type','QA','Doble de prueba','Datos ficticios de '||$1,2,2)",
        [config.propertyName],
      );
      for (const number of ["101", "102", "103"])
        await connection.query(
          "INSERT INTO rooms(id,room_number,room_type_id,floor,status,max_occupancy) VALUES($1,$2,'xenia-qa-type',1,'available',2)",
          ["xenia-qa-room-" + number, number],
        );
      await connection.query(
        "INSERT INTO rate_plans(id,name,room_type_id,base_rate,rate_1pax,rate_2pax,currency) VALUES('xenia-qa-rate','Tarifa de prueba','xenia-qa-type',50000,50000,50000,'ARS')",
      );
      await connection.query(
        "INSERT INTO guests(id,first_name,last_name,nationality,active) VALUES('xenia-qa-guest-1',$1,'Prueba','Argentina',true)",
        [config.template === "aurora" ? "Aurora" : "Brisa"],
      );
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Argentina/Buenos_Aires",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const plus = (days: number) =>
        new Date(new Date(today + "T12:00:00Z").getTime() + days * 86400000)
          .toISOString()
          .slice(0, 10);
      await connection.query(
        `INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,rate_plan_id,check_in_date,check_out_date,nights,base_rate_per_night,final_rate_per_night,total_room_amount,status,number_of_guests,created_at)
        VALUES('xenia-qa-reservation-1','QA-001','xenia-qa-guest-1','xenia-qa-type','xenia-qa-room-101','xenia-qa-rate',$1,$2,2,50000,50000,100000,'confirmed',2,now())`,
        [plus(1), plus(3)],
      );
    }
    for (const [key, value] of Object.entries({
      hotel_name: config.propertyName,
      hotel_email: mode === 'qa' ? "pruebas@xenia.invalid" : '',
      hotel_phone: "",
      hotel_address: mode === 'qa' ? "Instalación ficticia" : '',
      xenia_qa_mode: mode === 'qa' ? "true" : 'false',
      xenia_installation_mode: mode,
    }))
      await connection.query(
        "INSERT INTO system_settings(id,key,value,category,updated_at,updated_by) VALUES($1,$2,$3,'general',now(),$4)",
        ["xenia-" + mode + '-' + key, key, value, 'xenia-' + mode + '-setup'],
      );
    for (const role of ["admin", "manager", "reception", "xenia_viewer"]) {
      for (const resource of mode === 'commercial_setup' ? (role === 'admin' ? XENIA_COMMERCIAL_SETUP_RESOURCES : []) : role === "xenia_viewer"
        ? XENIA_QA_READ_RESOURCES
        : XENIA_QA_WRITE_RESOURCES) {
        if(mode==='commercial_validation'&&role!=='admin'&&['api:rooms:write','api:rates:write'].includes(resource))continue;
        await connection.query(
          "INSERT INTO role_permissions(role,resource_key) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [role, resource],
        );
      }
    }
    await seedAccommodationPermission(connection);
    await seedReceptionPreparation(connection, mode);
    if (config.operationsEnabled) await prepareQaOperationsSchema(connection);
    if (mode === 'commercial_validation') await prepareValidationCashSchema(connection);
    await seedQaOperations(connection, config);
    await connection.query(
      "INSERT INTO bed_types(id,code,name,is_active,display_order) VALUES($1,'matrimonial',$2,true,1)",
      [mode === 'qa' ? 'xenia-qa-bed' : 'xenia-standard-bed', config.template === "custom" ? "Matrimonial" : "Matrimonial de prueba"],
    );
    if (schemaDigest(schema) === coreModelUpgrade.targetDigest) await prepareCoreModelRuntime(connection);
    if (config.commercialModulesEnabled) await prepareCommercialSchema(connection);
    if (config.dailyReportEnabled) await prepareDailyReportSchema(connection);
    for(const module of OPERATIONAL_MODULES)if(operationalModuleEnabled(config,module))await prepareOperationalModuleSchema(connection,module);
    if(config.operationalProfilesEnabled)await prepareOperationalProfiles(connection,config);
    if(config.commercialReportsEnabled)await prepareCommercialReports(connection,config);
    if(config.commercialFollowupEnabled)await prepareCommercialFollowup(connection,config);
    await prepareOffsiteJournal(connection,'xenia_pms');await prepareRecoverySchema(connection);
    await connection.query("COMMIT");
    return { alreadyInitialized: false };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const config = readXeniaPmsConfig();
  if (!config)
    throw new Error(
      "Esta preparación requiere XENIA_PMS_MODE y la ficha completa de su instalación.",
    );
  const schema = await readFile(resolve("dist/xenia-pms/schema.sql"), "utf8");
  const result = await setupXeniaPms(config, schema);
  console.log(
    result.alreadyInitialized
      ? "PMS ya preparado; se conservaron su modo, sus cuentas y datos."
      : pmsInstallationMode(config) === 'commercial_setup' ? 'Preparación comercial creada en una base exclusiva, sin operaciones ni datos de prueba.' : "PMS de pruebas preparado con datos ficticios y una base exclusiva.",
  );
}
