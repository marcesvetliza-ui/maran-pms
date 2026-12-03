import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { db } from "./db";
const reviewed = new AsyncLocalStorage<ReadonlySet<string>>();
export const withReviewedGroupRestore = <T>(
  ids: string[],
  action: () => Promise<T>,
) => reviewed.run(new Set(ids), action);
export async function assertGroupRestoreReviewed(id: string) {
  if (reviewed.getStore()?.has(id)) return;
  if (
    !(
      await db.execute(
        sql`SELECT 1 FROM group_reservation_links WHERE reservation_id=${id} LIMIT 1`,
      )
    ).rows.length
  )
    return;
  const error =
    "Usá Restaurar desde las reservas canceladas del grupo para revisar el cupo y la disponibilidad antes de recuperarla.";
  throw Object.assign(new Error(error), {
    statusCode: 409,
    response: { error, code: "GROUP_RESTORE_REVIEW_REQUIRED" },
  });
}
