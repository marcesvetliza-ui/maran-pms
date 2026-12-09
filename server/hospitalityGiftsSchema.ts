import { sql } from "drizzle-orm";
import { db } from "./db";
export async function ensureHospitalityGiftsSchema() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hospitality_gifts (
      id uuid PRIMARY KEY, name text NOT NULL, location text NOT NULL DEFAULT '',
      inventory_item_id varchar NOT NULL REFERENCES inventory_items(id),
      warehouse_id varchar NOT NULL REFERENCES inventory_warehouses(id),
      created_by varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(inventory_item_id,warehouse_id)
    );
    ALTER TABLE hospitality_gifts ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
    CREATE TABLE IF NOT EXISTS hospitality_gift_plans (
      id uuid PRIMARY KEY, gift_id uuid NOT NULL REFERENCES hospitality_gifts(id),
      gift_name text NOT NULL, quantity numeric(10,3) NOT NULL CHECK(quantity>0), unit text NOT NULL,
      planned_on date NOT NULL, recipient text NOT NULL,
      guest_id varchar REFERENCES guests(id) ON DELETE SET NULL,
      occasion text NOT NULL, link_type text, link_id varchar, link_label text NOT NULL DEFAULT '',
      notes text NOT NULL DEFAULT '', created_by varchar NOT NULL, created_by_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1,
      cancelled_at timestamptz, cancelled_by_name text, cancel_reason text NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS hospitality_gift_plans_date_idx ON hospitality_gift_plans(planned_on,id);
    CREATE TABLE IF NOT EXISTS hospitality_gift_records (
      id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('acquisition','delivery')),
      gift_id uuid NOT NULL REFERENCES hospitality_gifts(id), gift_name text NOT NULL,
      quantity numeric(10,3) NOT NULL CHECK(quantity>0), unit text NOT NULL, occurred_on date NOT NULL,
      recipient text NOT NULL DEFAULT '', guest_id varchar REFERENCES guests(id) ON DELETE SET NULL,
      occasion text NOT NULL DEFAULT 'hospitality', link_type text, link_id varchar, link_label text NOT NULL DEFAULT '',
      notes text NOT NULL DEFAULT '', provenance text NOT NULL DEFAULT '', total_cost numeric(12,2),
      reference text NOT NULL DEFAULT '', existing_stock boolean NOT NULL DEFAULT false,
      plan_id uuid REFERENCES hospitality_gift_plans(id), delivered_by text NOT NULL DEFAULT '',
      created_by varchar NOT NULL, created_by_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      version integer NOT NULL DEFAULT 1, voided_at timestamptz, voided_by_name text, void_reason text NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS hospitality_gift_records_date_idx ON hospitality_gift_records(occurred_on DESC,id);
    CREATE INDEX IF NOT EXISTS hospitality_gift_records_plan_idx ON hospitality_gift_records(plan_id) WHERE plan_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS hospitality_gift_operations (
      request_id uuid PRIMARY KEY, request_hash text NOT NULL, action text NOT NULL,
      actor_id varchar NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}
