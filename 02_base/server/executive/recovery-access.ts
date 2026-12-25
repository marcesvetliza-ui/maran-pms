// Explicit laboratory steps. Neither the PMS nor the shared recovery flow imports this file.
import type pg from "pg";
import { executiveIdentity, validateSchema, type Context } from "./base";
import { captureTables, requireFixture, verifyCapture } from "./capture-schema";
import { assertXeniaPmsBinding } from "../xenia-pms/binding";
import { RECOVERY_LOCK, recoveryState } from "../xenia-pms/recovery-state";

type Client = pg.PoolClient;
const worker = "executive_lab_worker";
const tables = ["executive_identity", "executive_control", "executive_permissions", ...captureTables];
const relations = tables.map(name => "public." + name).join(", ");
const record = "public.executive_record(text,uuid,uuid,date,timestamptz,text,jsonb)";

async function within<T>(pool: pg.Pool, readOnly: boolean, action: (c: Client) => Promise<T>) {
  requireFixture(pool.options.connectionString);
  const c = await pool.connect();
  let broken = false;
  try {
    await c.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'");
    await c.query("SELECT pg_advisory_xact_lock_shared($1)", [RECOVERY_LOCK]);
    if (!readOnly) await c.query("SELECT pg_advisory_xact_lock(87934230)");
    const value = await action(c);
    await c.query("COMMIT");
    return value;
  } catch (error) {
    try { await c.query("ROLLBACK"); } catch { broken = true; }
    throw error;
  } finally { c.release(broken); }
}

async function inspect(c: Client, ctx: Context) {
  if (ctx.environment !== "synthetic" || ctx.hotel.kind !== "xenia" ||
      ctx.hotel.config.production || ctx.hotel.config.template !== "custom") throw Error("lab only");
  await assertXeniaPmsBinding(c, ctx.hotel.config);
  const state = await recoveryState(c);
  await validateSchema(c, true);
  await verifyCapture(c, true);
  const { rows: [row] } = await c.query(`SELECT d.oid::text AS oid, i.dataset, a.origin::text, a.allowed, e.enabled
    FROM pg_database d CROSS JOIN public.executive_identity i CROSS JOIN public.executive_control e
    LEFT JOIN public.executive_capture_access a ON a.principal=$4
    WHERE d.datname=current_database() AND inet_server_addr() IS NULL AND i.kind='xenia'
    AND i.property=$1 AND i.installation=$2 AND i.dataset=$3 AND i.environment='synthetic'`,
    [ctx.hotel.config.propertyId, ctx.hotel.config.clientId, ctx.dataset, worker]);
  if (!row || !state.point_id || !state.archive_digest || !state.source_runtime_id) throw Error("recovery identity");
  return { state, row };
}

// Require an exact owner-only or owner + worker policy. Reject column grants,
// unexpected principals and role inheritance instead of expanding/replacing them.
async function verifyPolicy(c: Client, active: boolean) {
  const { rows: [policy] } = await c.query(`
    WITH w AS (
      SELECT oid FROM pg_roles WHERE rolname=$1 AND NOT rolsuper AND NOT rolcreaterole
      AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid OR roleid=pg_roles.oid)
    ), objects AS (
      SELECT oid,relowner AS owner,coalesce(relacl,acldefault('r',relowner)) acl,'SELECT' AS required
      FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($2)
      UNION ALL
      SELECT oid,proowner,coalesce(proacl,acldefault('f',proowner)),'EXECUTE'
      FROM pg_proc WHERE oid=$3::regprocedure
    )
    SELECT (SELECT count(*) FROM objects)=$4
      AND (EXISTS(SELECT FROM w) OR (NOT $5 AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname=$1)))
      AND NOT EXISTS(
      SELECT FROM objects o LEFT JOIN w ON true WHERE o.owner<>current_user::regrole OR o.owner=w.oid
      OR EXISTS(SELECT FROM aclexplode(o.acl) a WHERE grantee<>o.owner
        AND (NOT $5 OR grantee<>w.oid OR privilege_type<>o.required OR is_grantable))
      OR (w.oid IS NOT NULL AND $5 IS DISTINCT FROM (CASE WHEN o.required='SELECT' THEN has_table_privilege(w.oid,o.oid,'SELECT')
        ELSE has_function_privilege(w.oid,o.oid,'EXECUTE') END))
      OR (o.required='SELECT' AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=o.oid AND attacl IS NOT NULL))
    ) AS ok`, [worker, tables, record, tables.length + 1, active]);
  if (policy.ok !== true) throw Error("Executive ACL");
}

// Run in isolation immediately after restoreRecovery. No data writes through the fence.
export function restrictRestoredExecutive(pool: pg.Pool, ctx: Context) {
  return within(pool, false, async c => {
    const { state } = await inspect(c, ctx);
    if (state.state !== "restored" || state.runtime_id === state.source_runtime_id) throw Error("not restored");
    const exists = await c.query("SELECT FROM pg_roles WHERE rolname=$1", [worker]);
    const principals = exists.rowCount ? "PUBLIC, " + worker : "PUBLIC";
    await c.query(`REVOKE ALL ON FUNCTION ${record} FROM ${principals}`);
    await c.query(`REVOKE ALL ON TABLE ${relations} FROM ${principals}`);
    await verifyPolicy(c, false);
  });
}

type Approval = {
  runtime: string; databaseOid: string; point: string; digest: string; dataset: string;
  property: string; installation: string;
};

// The trusted lab operator supplies an independent decision for this exact handoff.
// A missing source, a revoked permission or a second invocation never creates grants.
export function reauthorizeExecutive(source: pg.Pool, destination: pg.Pool, ctx: Context,
  approveCapture: (target: Readonly<Approval>) => Promise<boolean>) {
  requireFixture(destination.options.connectionString);
  requireFixture(source.options.connectionString);
  const src = new URL(source.options.connectionString!);
  const dst = new URL(destination.options.connectionString!);
  if (src.searchParams.get("host") !== dst.searchParams.get("host") || src.pathname === dst.pathname)
    throw Error("separate databases in one fixture required");
  return within(source, true, async from => {
    const old = await inspect(from, ctx);
    if (old.state.state !== "frozen" || old.state.runtime_id !== old.state.source_runtime_id ||
        !old.row.enabled || !old.row.allowed || old.row.origin !== old.row.oid) throw Error("source denied");
    await verifyPolicy(from, true);
    return within(destination, false, async to => {
      const { state, row } = await inspect(to, ctx);
      if (state.state !== "ready" || state.source_runtime_id !== old.state.runtime_id ||
          state.runtime_id === state.source_runtime_id || state.point_id !== old.state.point_id ||
          state.archive_digest !== old.state.archive_digest || row.origin !== old.row.oid ||
          row.oid === old.row.oid || !row.enabled || !row.allowed) throw Error("target denied");
      await verifyPolicy(to, false);
      const { id } = await executiveIdentity(to, ctx);
      const target = Object.freeze({ runtime: state.runtime_id, databaseOid: row.oid,
        point: state.point_id!, digest: state.archive_digest!, dataset: id.dataset,
        property: id.property, installation: id.installation });
      if (await approveCapture(target) !== true) throw Error("approval denied");
      await verifyPolicy(from, true);
      // The frozen origin may have revoked inspection after the online backup.
      // Do not modify application permissions or allow an older copy to expand them.
      await to.query("LOCK TABLE public.executive_permissions IN SHARE MODE");
      const visible = "SELECT principal FROM public.executive_permissions WHERE can_inspect";
      const current = new Set((await from.query(visible)).rows.map(r => r.principal));
      if ((await to.query(visible)).rows.some(r => !current.has(r.principal))) throw Error("inspection revoked");
      // Recheck under row locks after the independent decision. Do not resurrect revocations.
      const changed = await to.query(`UPDATE public.executive_capture_access SET origin=$1
        WHERE principal=$2 AND allowed AND origin=$3 AND EXISTS
        (SELECT FROM public.executive_control WHERE singleton AND enabled FOR SHARE)`,
        [row.oid, worker, old.row.oid]);
      if (changed.rowCount !== 1) throw Error("target revoked");
      await to.query(`GRANT SELECT ON TABLE ${relations} TO ${worker}`);
      await to.query(`GRANT EXECUTE ON FUNCTION ${record} TO ${worker}`);
      await verifyPolicy(to, true);
    });
  });
}
