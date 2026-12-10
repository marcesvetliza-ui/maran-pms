import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";

/** Additive catalog. Orders, inventory, room availability and financial ledgers keep their existing semantics. */
export async function ensureMaintenanceEquipmentSchema() {
  await withDatabaseTransaction(async () => {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('maintenance-equipment-schema-v1'))`,
    );
    await db.execute(sql`CREATE TABLE IF NOT EXISTS maintenance_equipment (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(), number bigserial UNIQUE NOT NULL,
      name text NOT NULL, room_id varchar REFERENCES rooms(id) ON DELETE RESTRICT, location text,
      category text, brand text, model text, serial_number text,
      status text NOT NULL DEFAULT 'operational' CHECK(status IN ('operational','repair','out_of_service','retired')),
      notes text, version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK(room_id IS NOT NULL OR nullif(btrim(location),'') IS NOT NULL)
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS maintenance_equipment_orders (
      work_order_id varchar PRIMARY KEY REFERENCES work_orders(id) ON DELETE CASCADE,
      equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      linked_at timestamptz NOT NULL DEFAULT now()
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS maintenance_equipment_order_requests (
      request_key uuid PRIMARY KEY, equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      work_order_id varchar REFERENCES work_orders(id) ON DELETE SET NULL, input jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS maintenance_equipment_orders_equipment_idx ON maintenance_equipment_orders(equipment_id)`,
    );
    await db.execute(sql`CREATE TABLE IF NOT EXISTS maintenance_equipment_events (
      id bigserial PRIMARY KEY, equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      kind text NOT NULL, actor text, before_data jsonb, after_data jsonb, created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS maintenance_equipment_events_equipment_idx ON maintenance_equipment_events(equipment_id,id DESC)`,
    );
    // Snapshots survive deletion of an old order and retain the location at the time of the work.
    // No financial posting occurs here. Cover every existing writer, including storage helpers.
    await db.execute(sql`CREATE OR REPLACE FUNCTION maintenance_equipment_order_history() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE equipment varchar;
      BEGIN
        SELECT equipment_id INTO equipment FROM maintenance_equipment_orders WHERE work_order_id = OLD.id;
        IF equipment IS NOT NULL THEN
          IF TG_OP = 'DELETE' THEN
            INSERT INTO maintenance_equipment_events(equipment_id,kind,before_data)
              VALUES(equipment,'order_deleted',to_jsonb(OLD));
          ELSIF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN
            INSERT INTO maintenance_equipment_events(equipment_id,kind,actor,before_data,after_data)
              VALUES(equipment,'order_updated',NULLIF(current_setting('app.maintenance_actor',true),''),to_jsonb(OLD),to_jsonb(NEW));
          END IF;
        END IF;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$`);
    await db.execute(
      sql`DROP TRIGGER IF EXISTS maintenance_equipment_order_history ON work_orders`,
    );
    await db.execute(
      sql`CREATE TRIGGER maintenance_equipment_order_history BEFORE UPDATE OR DELETE ON work_orders FOR EACH ROW EXECUTE FUNCTION maintenance_equipment_order_history()`,
    );
  });
}
