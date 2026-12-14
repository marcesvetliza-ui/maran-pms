import { sql } from "drizzle-orm";
import { db } from "../db";
export async function ensureRestaurantPrintingSchema() {
  await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS print_in_kitchen boolean`);
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS kitchen_print_control(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,enabled_at timestamptz)`,
  );
  await db.execute(
    sql`INSERT INTO kitchen_print_control(id)VALUES(true)ON CONFLICT DO NOTHING`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS kitchen_print_pairings(code_hash text PRIMARY KEY,created_by text NOT NULL,expires_at timestamptz NOT NULL,used_at timestamptz)`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS kitchen_print_agents(id uuid PRIMARY KEY,name text NOT NULL,token_hash text NOT NULL UNIQUE,created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),last_seen timestamptz,printers jsonb NOT NULL DEFAULT '[]',revoked_at timestamptz)`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS kitchen_print_agent_active_idx ON kitchen_print_agents((true)) WHERE revoked_at IS NULL`,
  );
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS kitchen_print_jobs(id uuid PRIMARY KEY,sequence bigserial,origin text NOT NULL DEFAULT 'restaurant' CHECK(origin IN('restaurant','spaJusto')),order_id text NOT NULL,event_key text NOT NULL,destination text NOT NULL CHECK(destination IN('cold','hot','bar')),kind text NOT NULL,snapshot jsonb NOT NULL,item_ids jsonb NOT NULL DEFAULT '[]',status text NOT NULL DEFAULT 'queued' CHECK(status IN('queued','claimed','sending','spooled','uncertain','confirmed','cancelled')),created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),agent_id uuid REFERENCES kitchen_print_agents(id),claim_id uuid UNIQUE,claimed_at timestamptz,started_at timestamptz,finished_at timestamptz,spool_id integer,detail text,copy_of uuid REFERENCES kitchen_print_jobs(id),UNIQUE(event_key,destination))`,
  );
  await db.execute(
    sql`ALTER TABLE kitchen_print_jobs ADD COLUMN IF NOT EXISTS sequence bigserial`,
  );
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS kitchen_print_jobs_sequence_idx ON kitchen_print_jobs(sequence)`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS kitchen_print_jobs_order_idx ON kitchen_print_jobs(order_id,created_at)`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS kitchen_print_jobs_queued_idx ON kitchen_print_jobs(created_at,id) WHERE status='queued'`,
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS kitchen_print_jobs_unresolved_idx ON kitchen_print_jobs(status,sequence) WHERE status IN('queued','claimed','sending','uncertain')`,
  );
}
