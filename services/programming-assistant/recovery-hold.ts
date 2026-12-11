import type pg from "pg";

/** A restored review database must never start workers, providers or mail. */
export async function assertAssistantRecoveryClear(db: Pick<pg.Pool, "query">) {
  const row = await db.query(
    "SELECT to_regclass('public.support_recovery_hold') IS NOT NULL AS held",
  );
  if (row.rows[0]?.held !== false)
    throw Error("La base restaurada del asistente requiere revisión aislada; el servicio sigue bloqueado.");
}
