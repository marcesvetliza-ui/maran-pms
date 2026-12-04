import { sql } from "drizzle-orm";
import { db } from "./db";
export async function ensureMonthlyFinancialCloseSchema() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS monthly_financial_closes(
    id uuid PRIMARY KEY,period text NOT NULL CHECK(period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),version integer NOT NULL CHECK(version>0),
    fingerprint text NOT NULL,payload jsonb NOT NULL,note text NOT NULL,reason text NOT NULL,
    created_by text NOT NULL,created_by_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
    request_id uuid NOT NULL UNIQUE,request_hash text NOT NULL,UNIQUE(period,version)
  )`);
}
