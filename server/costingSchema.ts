import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "./db";
import { COSTING_STARTERS } from "@shared/costings";
export async function ensureCostingSchema() {
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(1296126535,916)`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS costing_categories(id text PRIMARY KEY,name text NOT NULL,active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now());
      CREATE UNIQUE INDEX IF NOT EXISTS costing_category_name ON costing_categories(lower(name));
      CREATE TABLE IF NOT EXISTS costing_catalog_items(id text PRIMARY KEY,category_id text NOT NULL REFERENCES costing_categories(id),fields jsonb NOT NULL,active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS costing_sheets(id uuid PRIMARY KEY,title text NOT NULL,kind text NOT NULL,is_template boolean NOT NULL DEFAULT false,status text NOT NULL DEFAULT 'draft',version integer NOT NULL,created_by varchar NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX IF NOT EXISTS costing_sheets_listing ON costing_sheets(is_template,status,updated_at DESC,id);
      CREATE TABLE IF NOT EXISTS costing_versions(sheet_id uuid NOT NULL REFERENCES costing_sheets(id),version integer NOT NULL,document jsonb NOT NULL,totals jsonb NOT NULL,actor_id varchar NOT NULL,actor_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(sheet_id,version));
      CREATE TABLE IF NOT EXISTS costing_operations(request_id uuid PRIMARY KEY,request_hash text NOT NULL,actor_id varchar NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      CREATE OR REPLACE FUNCTION costing_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN RAISE EXCEPTION 'COSTING_VERSION_IMMUTABLE'; END $body$;
      DROP TRIGGER IF EXISTS costing_version_immutable ON costing_versions;
      CREATE TRIGGER costing_version_immutable BEFORE UPDATE OR DELETE ON costing_versions FOR EACH ROW EXECUTE FUNCTION costing_version_immutable();
    `);
    // Names/modes only. No invented prices, example events or customer records.
    for (const [key, name, items] of COSTING_STARTERS) {
      const categoryId = `costing:category:${key}`;
      await db.execute(
        sql`INSERT INTO costing_categories(id,name) VALUES(${categoryId},${name}) ON CONFLICT DO NOTHING`,
      );
      for (const [itemKey, itemName, mode] of items) {
        const fields = {
          name: itemName,
          mode,
          quantity: "1",
          multiplier: "1",
          unit:
            key === "staff"
              ? "jornadas"
              : key === "lodging"
                ? "noches"
                : "unidad",
          unitCost: null,
          taxTreatment: "effective",
          costVatPercent: "21",
        };
        await db.execute(
          sql`INSERT INTO costing_catalog_items(id,category_id,fields) SELECT ${`costing:item:${itemKey}`},${categoryId},${JSON.stringify(fields)}::jsonb WHERE EXISTS(SELECT 1 FROM costing_categories WHERE id=${categoryId}) ON CONFLICT DO NOTHING`,
        );
      }
    }
  });
}
