import { createHash } from "node:crypto";
import type pg from "pg";
import { prepareTwoFactorSchema, TWO_FACTOR_SCHEMA_SQL } from "./two-factor-schema";
import {PROPERTY_ROLE_SCHEMA_DIGEST,PROPERTY_ROLE_SCHEMA_SQL} from './property-role-schema';
export const TWO_FACTOR_SCHEMA_DIGEST = createHash("sha256").update(TWO_FACTOR_SCHEMA_SQL).digest("hex");

// Applied only by setupControl, inside initializeCentral's transaction and lock.
const migration = `
  CREATE TABLE xenia_control.organization_administrators (
    organization_id uuid NOT NULL REFERENCES xenia_control.organizations(id),
    principal_id uuid NOT NULL REFERENCES xenia_control.principals(id),
    created_by uuid REFERENCES xenia_control.principals(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(organization_id,principal_id));
  CREATE TABLE xenia_control.organization_people (
    organization_id uuid NOT NULL REFERENCES xenia_control.organizations(id),
    principal_id uuid NOT NULL REFERENCES xenia_control.principals(id),
    active boolean NOT NULL DEFAULT true,
    creation_request uuid,creation_digest text,
    created_by uuid REFERENCES xenia_control.principals(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(organization_id,principal_id),
    UNIQUE(organization_id,creation_request));
  ALTER TABLE xenia_control.audit ADD COLUMN organization_id uuid REFERENCES xenia_control.organizations(id);
  ALTER TABLE xenia_control.audit ADD COLUMN details jsonb;
  ALTER TABLE xenia_control.properties ADD COLUMN storage_kind text NOT NULL DEFAULT 'demo'
    CHECK(storage_kind IN ('demo','pms'));
  ALTER TABLE xenia_control.properties ALTER COLUMN database_key DROP NOT NULL;
  ALTER TABLE xenia_control.properties ADD CONSTRAINT property_storage_binding CHECK (
    (storage_kind='demo' AND database_key IS NOT NULL) OR
    (storage_kind='pms' AND database_key IS NULL));
  ALTER TABLE xenia_control.properties ADD COLUMN creation_request uuid UNIQUE;
  ALTER TABLE xenia_control.properties ADD COLUMN creation_digest text;
  ALTER TABLE xenia_control.pms_installations ADD COLUMN template text;
  ALTER TABLE xenia_control.pms_installations ADD COLUMN verified_revision text;
  ALTER TABLE xenia_control.pms_installations ADD COLUMN database_binding_id uuid;
`;
export const CUSTOMER_SCHEMA_DIGEST = createHash("sha256").update(migration).digest("hex");
const preparationMigration = `
  ALTER TABLE xenia_control.pms_installations ADD COLUMN mode text NOT NULL DEFAULT 'qa'
    CHECK(mode IN ('qa','commercial_setup'));
  ALTER TABLE xenia_control.pms_installations ADD CONSTRAINT commercial_preparation_template
    CHECK(mode='qa' OR template='custom');
  CREATE UNIQUE INDEX pms_database_instance_unique ON xenia_control.pms_installations(database_binding_id)
    WHERE database_binding_id IS NOT NULL;
`;
export const PREPARATION_SCHEMA_DIGEST = createHash('sha256').update(preparationMigration).digest('hex');
const validationMigration = `
  ALTER TABLE xenia_control.pms_installations DROP CONSTRAINT pms_installations_mode_check;
  ALTER TABLE xenia_control.pms_installations ADD CONSTRAINT pms_installations_mode_check
    CHECK(mode IN ('qa','commercial_setup','commercial_validation'));
`;
export const VALIDATION_SCHEMA_DIGEST = createHash('sha256').update(validationMigration).digest('hex');
const recoveryMigration = `
  ALTER TABLE xenia_control.pms_installations ADD COLUMN active_runtime_id uuid;
  CREATE TABLE xenia_control.pms_recovery_points (
    point_id uuid PRIMARY KEY,
    client_id uuid NOT NULL REFERENCES xenia_control.pms_installations(client_id),
    database_id uuid NOT NULL, source_runtime_id uuid NOT NULL,
    archive_digest text NOT NULL CHECK(archive_digest ~ '^[a-f0-9]{64}$'),
    source_credential text NOT NULL, revision text NOT NULL,
    restored_runtime_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
    activated_at timestamptz, cancelled_at timestamptz);
`;
export const RECOVERY_CONTROL_DIGEST = createHash('sha256').update(recoveryMigration).digest('hex');
const supervisionMigration = `
  CREATE TABLE xenia_control.supervision_signals (
    client_id uuid PRIMARY KEY REFERENCES xenia_control.pms_installations(client_id),
    credential_hash text NOT NULL, database_id uuid NOT NULL, runtime_id uuid NOT NULL,
    revision text NOT NULL, observed_at timestamptz NOT NULL, received_at timestamptz NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'));
`;
export const SUPERVISION_SCHEMA_DIGEST = createHash('sha256').update(supervisionMigration).digest('hex');
const operationsMigration = `
  CREATE TABLE xenia_control.operations_signals (
    source text PRIMARY KEY CHECK(source IN ('maran','assistant')),
    credential_hash text NOT NULL, central_runtime_id uuid NOT NULL,
    observed_at timestamptz NOT NULL, received_at timestamptz NOT NULL,
    payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'));
`;
export const OPERATIONS_SCHEMA_DIGEST = createHash('sha256').update(operationsMigration).digest('hex');
type Connection = Pick<pg.PoolClient, "query">;

export async function prepareCustomerSchema(connection: Connection) {
  await connection.query(`CREATE TABLE IF NOT EXISTS xenia_control.customer_schema_migrations (
    version integer PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`);
  const row = (await connection.query("SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=1")).rows[0];
  if (row) {
    if (row.digest !== CUSTOMER_SCHEMA_DIGEST) throw Error("El esquema de clientes requiere una migración explícita nueva.");
  } else {
    await connection.query(migration);
    await connection.query("INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(1,$1)", [CUSTOMER_SCHEMA_DIGEST]);
  }
  const preparation = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=2')).rows[0];
  if (preparation) {
    if (preparation.digest !== PREPARATION_SCHEMA_DIGEST) throw Error('La preparación comercial requiere una migración explícita nueva.');
  } else {
    await connection.query(preparationMigration);
    await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(2,$1)', [PREPARATION_SCHEMA_DIGEST]);
  }
  const validation = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=3')).rows[0];
  if (validation) {
    if (validation.digest !== VALIDATION_SCHEMA_DIGEST) throw Error('La validación comercial requiere una migración explícita nueva.');
  } else {
    await connection.query(validationMigration);
    await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(3,$1)',[VALIDATION_SCHEMA_DIGEST]);
  }
  const recovery = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=4')).rows[0];
  if (recovery) {
    if (recovery.digest !== RECOVERY_CONTROL_DIGEST) throw Error('La recuperación requiere una migración explícita nueva.');
  } else {
    await connection.query(recoveryMigration);
    await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(4,$1)', [RECOVERY_CONTROL_DIGEST]);
  }
  const supervision = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=5')).rows[0];
  if (supervision) {
    if (supervision.digest !== SUPERVISION_SCHEMA_DIGEST) throw Error('La supervisión requiere una migración explícita nueva.');
  } else {
    await connection.query(supervisionMigration);
    await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(5,$1)', [SUPERVISION_SCHEMA_DIGEST]);
  }
  const operations = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=6')).rows[0];
  if (operations) {
    if (operations.digest !== OPERATIONS_SCHEMA_DIGEST) throw Error('La supervisión principal requiere una migración explícita nueva.');
  } else {
    await connection.query(operationsMigration);
    await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(6,$1)', [OPERATIONS_SCHEMA_DIGEST]);
  }
  const twoFactor = (await connection.query("SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=7")).rows[0];
  if (twoFactor) {
    if (twoFactor.digest !== TWO_FACTOR_SCHEMA_DIGEST) throw Error("El segundo factor requiere una migración explícita nueva.");
  } else {
    await prepareTwoFactorSchema(connection);
    await connection.query("INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(7,$1)", [TWO_FACTOR_SCHEMA_DIGEST]);
  }
  const profiles=(await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=8')).rows[0];
  if(profiles){if(profiles.digest!==PROPERTY_ROLE_SCHEMA_DIGEST)throw Error('Los perfiles del establecimiento requieren una migración explícita nueva.');}
  else{await connection.query(PROPERTY_ROLE_SCHEMA_SQL);await connection.query('INSERT INTO xenia_control.customer_schema_migrations(version,digest) VALUES(8,$1)',[PROPERTY_ROLE_SCHEMA_DIGEST]);}
}

export async function assertCustomerSchema(connection: Connection) {
  const profiles=(await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=8')).rows[0];
  if(profiles?.digest!==PROPERTY_ROLE_SCHEMA_DIGEST)throw Error('Ejecutá la preparación explícita de Xenia-Control para los perfiles operativos.');
  const row = (await connection.query("SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=1")).rows[0];
  if (row?.digest !== CUSTOMER_SCHEMA_DIGEST) throw Error("Ejecutá la preparación explícita de Xenia-Control para esta versión de clientes.");
  const preparation = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=2')).rows[0];
  if (preparation?.digest !== PREPARATION_SCHEMA_DIGEST) throw Error('Ejecutá la preparación explícita de Xenia-Control para esta versión comercial.');
  const validation = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=3')).rows[0];
  if (validation?.digest !== VALIDATION_SCHEMA_DIGEST) throw Error('Ejecutá la preparación explícita de Xenia-Control para la validación comercial.');
  const recovery = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=4')).rows[0];
  if (recovery?.digest !== RECOVERY_CONTROL_DIGEST) throw Error('Ejecutá la preparación explícita de Xenia-Control para la recuperación.');
  const supervision = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=5')).rows[0];
  if (supervision?.digest !== SUPERVISION_SCHEMA_DIGEST) throw Error('Ejecutá la preparación explícita de Xenia-Control para la supervisión.');
  const operations = (await connection.query('SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=6')).rows[0];
  if (operations?.digest !== OPERATIONS_SCHEMA_DIGEST) throw Error('Ejecutá la preparación explícita de Xenia-Control para la supervisión principal.');
  const twoFactor = (await connection.query("SELECT digest FROM xenia_control.customer_schema_migrations WHERE version=7")).rows[0];
  if (twoFactor?.digest !== TWO_FACTOR_SCHEMA_DIGEST) throw Error("Ejecutá la preparación explícita de Xenia-Control para el segundo factor.");
}
