import type pg from "pg";
import { createHash } from "node:crypto";
import { assertXeniaPmsBinding } from "../xenia-pms/binding";
import { isUuid, type XeniaPmsConfig } from "../xenia-pms/config";
import { RECOVERY_LOCK, requireReadyInstance } from "../xenia-pms/recovery-state";

type Client = pg.PoolClient;
type Hotel = { kind: "xenia"; config: XeniaPmsConfig } |
  { kind: "maran"; property: string; installation: string };
type Identity = {
  property: string; installation: string; dataset: string; environment: string;
  kind: Hotel["kind"];
};

// Supplied exclusively by trusted server code, never by a request or a restored row.
// No live authority or operational source is installed in 1A.
export interface Context {
  hotel: Hotel;
  dataset: string;
  environment: "synthetic";
  authorizeInstance: (target: Identity & {
    database: string; oid: string; runtime: string | null;
  }) => Promise<boolean>;
}
export interface SourceV1 {
  version: 1;
  describe(identity: Readonly<Identity>): Promise<{ synthetic: true; version: 1 }>;
}

const tables = {
  executive_identity: `singleton boolean PRIMARY KEY CHECK(singleton),
    kind text NOT NULL CHECK(kind IN ('maran','xenia')),
    property text NOT NULL CHECK(property <> ''),
    installation text NOT NULL CHECK(installation <> ''),
    dataset uuid NOT NULL, environment text NOT NULL CHECK(environment='synthetic')`,
  executive_control: `singleton boolean PRIMARY KEY CHECK(singleton),
    version integer NOT NULL CHECK(version=1), digest text NOT NULL,
    enabled boolean NOT NULL DEFAULT false`,
  executive_permissions: `principal text PRIMARY KEY CHECK(principal <> ''),
    can_inspect boolean NOT NULL DEFAULT false`,
};
const digest = createHash("sha256").update(JSON.stringify(tables)).digest("hex");
const names = Object.keys(tables);

async function transaction<T>(pool: pg.Pool, action: (db: Client) => Promise<T>) {
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL search_path = pg_catalog, public");
    await db.query("SET LOCAL lock_timeout = '3s'");
    const value = await action(db);
    await db.query("COMMIT");
    return value;
  } catch (error) {
    try { await db.query("ROLLBACK"); } catch { broken = true; }
    throw error;
  } finally { db.release(broken); }
}

async function resolve(db: Client, context: Context): Promise<Identity> {
  const { hotel, dataset, environment } = context;
  if (environment !== "synthetic" || !isUuid(dataset)) throw Error("Conjunto incompatible");
  const { rows: [target] } = await db.query(`SELECT datname AS database, oid::text AS oid,
    to_regnamespace('xenia_pms') IS NOT NULL AS xenia
    FROM pg_database WHERE datname=current_database()`);
  if (target.xenia !== (hotel.kind === "xenia")) throw Error("Instalación incompatible");
  let runtime: string | null = null;
  if (hotel.kind === "xenia") {
    await db.query("SELECT pg_advisory_xact_lock_shared($1)", [RECOVERY_LOCK]);
    await assertXeniaPmsBinding(db, hotel.config);
    runtime = (await requireReadyInstance(db)).runtime_id;
  }
  const id = {
    kind: hotel.kind, dataset, environment,
    property: hotel.kind === "xenia" ? hotel.config.propertyId : hotel.property,
    installation: hotel.kind === "xenia" ? hotel.config.clientId : hotel.installation,
  };
  if (!id.property?.trim() || !id.installation?.trim() ||
      await context.authorizeInstance({ ...id, database: target.database, oid: target.oid, runtime }) !== true)
    throw Error("Continuidad no autorizada");
  return id;
}

// Physical signatures of the v1 DDL above, obtained from PostgreSQL 17's
// catalog on fresh reference tables. An empty installation also has to match
// these pins. Never learn a reference from the installation being inspected.
const physicalV1: Record<keyof typeof tables, string> = {
  executive_identity: "e6df91d3b91c5909c5f46105f9e50aa0b312cd947171ff19ffd0ed0ab7a2926e",
  executive_control: "91e99ad0fa5485f9c7e4d90a87c6d262872ef793fa7da38d1604f7eeb16dd2c3",
  executive_permissions: "1c68e2727688d3f116999e70b9d9b7d84d836819faa57695ed35b364049bcceb",
};

export async function validateSchema(db: Client, xenia: boolean, signatures:Readonly<Record<string,string>>=physicalV1) {
  const names = Object.keys(signatures);
  if (!names.every(name=>/^executive_[a-z_]+$/.test(name))) throw Error("Invalid table");
  // Hold ordinary read locks until transaction end, including during describe.
  await db.query(`LOCK TABLE ${names.map(name => "public." + name).join(", ")} IN ACCESS SHARE MODE`);
  for (const name of names) {
    const { rows } = await db.query(`SELECT c.relpersistence, c.relkind,
      (SELECT jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.attnotnull,
        a.atttypmod,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
       WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS fields,
      (SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY pg_get_constraintdef(oid) COLLATE "C")
       FROM pg_constraint WHERE conrelid=c.oid AND (contype <> 'n' OR NOT convalidated)) AS rules,
      (SELECT count(*)::int FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal) AS triggers,
      EXISTS(SELECT FROM pg_trigger WHERE tgrelid=c.oid AND tgname='xenia_write_fence'
        AND tgtype=62 AND tgenabled IN ('O','A') AND tgqual IS NULL
        AND tgfoid=to_regprocedure('xenia_pms.require_writable()')) AS protected
      FROM pg_class c WHERE c.oid=$1::regclass`, ['public.' + name]);
    const [actual] = rows;
    const signature = actual && createHash("sha256").update(JSON.stringify([actual.fields, actual.rules])).digest("hex");
    if (!actual || actual.relpersistence !== "p" || actual.relkind !== "r" ||
        signature !== signatures[name] ||
        actual.triggers !== Number(xenia) || actual.protected !== xenia)
      throw Error("Estructura incompatible: " + name);
  }
}

async function check(db: Client, id: Identity): Promise<boolean> {
  const { rows } = await db.query(`SELECT c.enabled FROM public.executive_identity i
    CROSS JOIN public.executive_control c WHERE i.singleton AND c.singleton AND c.version=1
    AND c.digest=$1 AND i.kind=$2 AND i.property=$3 AND i.installation=$4
    AND i.dataset=$5 AND i.environment=$6`,
    [digest, id.kind, id.property, id.installation, id.dataset, id.environment]);
  if (rows.length !== 1) throw Error("Identidad o versión incompatible");
  return rows[0].enabled;
}

export function prepareExecutive(pool: pg.Pool, context: Context) {
  return transaction(pool, async db => {
    await db.query("SELECT pg_advisory_xact_lock(87934230)");
    const id = await resolve(db, context);
    const xenia = id.kind === "xenia";
    const { rows } = await db.query(`SELECT relname FROM pg_class
      WHERE relnamespace='public'::regnamespace AND relname=ANY($1)`, [names]);
    if (rows.length && rows.length !== names.length) throw Error("Preparación incompleta");
    if (!rows.length) {
      for (const [name, definition] of Object.entries(tables)) {
        await db.query(`CREATE TABLE public.${name} (${definition})`);
        await db.query(`REVOKE ALL ON public.${name} FROM PUBLIC`);
        if (xenia) await db.query(`CREATE TRIGGER xenia_write_fence
          BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${name}
          FOR EACH STATEMENT EXECUTE FUNCTION xenia_pms.require_writable()`);
      }
      await db.query("INSERT INTO public.executive_identity VALUES(true,$1,$2,$3,$4,$5)",
        [id.kind, id.property, id.installation, id.dataset, id.environment]);
      await db.query("INSERT INTO public.executive_control(singleton,version,digest) VALUES(true,1,$1)", [digest]);
    }
    await validateSchema(db, xenia);
    return { created: !rows.length, enabled: await check(db, id) };
  });
}

// No route or job. The caller supplies an authenticated server principal.
export async function inspectExecutive(pool: pg.Pool, context: Context, principal: string,
  source: SourceV1, enabled = false) {
  if (enabled !== true) return null;
  return transaction(pool, async db => {
    await db.query("SET TRANSACTION READ ONLY");
    const id = await resolve(db, context);
    await validateSchema(db, id.kind === "xenia");
    if (!await check(db, id)) return null;
    const grant = await db.query(`SELECT 1 FROM public.executive_permissions
      WHERE principal=$1 AND can_inspect IS TRUE`, [principal]);
    if (!grant.rowCount || source.version !== 1) throw Error("Acceso denegado");
    return source.describe(Object.freeze(id));
  });
}

// Internal boundary shared by the explicit synthetic capture preparation and worker.
export async function executiveIdentity(db: Client, context: Context) {
  const id = await resolve(db, context);
  await validateSchema(db, id.kind === "xenia");
  return { id, enabled: await check(db, id) };
}
