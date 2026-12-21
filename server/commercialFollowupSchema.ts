import { sql } from "drizzle-orm";
import { db } from "./db";
import { COMMERCIAL_FOLLOWUP_SCHEMA_SQL } from "./commercialFollowupSql";
export async function ensureCommercialFollowupSchema() {
  await db.execute(sql.raw(COMMERCIAL_FOLLOWUP_SCHEMA_SQL));
}
