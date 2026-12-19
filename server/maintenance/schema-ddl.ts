/** Shared additive schema statements. No connection, historical seeds or provider configuration. */
export const MAINTENANCE_EQUIPMENT_SQL = [
  `SELECT pg_advisory_xact_lock(hashtext('maintenance-equipment-schema-v1'))`,
  `CREATE TABLE IF NOT EXISTS maintenance_equipment (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(), number bigserial UNIQUE NOT NULL,
      name text NOT NULL, room_id varchar REFERENCES rooms(id) ON DELETE RESTRICT, location text,
      category text, brand text, model text, serial_number text,
      status text NOT NULL DEFAULT 'operational' CHECK(status IN ('operational','repair','out_of_service','retired')),
      notes text, version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK(room_id IS NOT NULL OR nullif(btrim(location),'') IS NOT NULL)
    )`,
  `CREATE TABLE IF NOT EXISTS maintenance_equipment_orders (
      work_order_id varchar PRIMARY KEY REFERENCES work_orders(id) ON DELETE CASCADE,
      equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      linked_at timestamptz NOT NULL DEFAULT now()
    )`,
  `CREATE TABLE IF NOT EXISTS maintenance_equipment_order_requests (
      request_key uuid PRIMARY KEY, equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      work_order_id varchar REFERENCES work_orders(id) ON DELETE SET NULL, input jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`,
  `CREATE INDEX IF NOT EXISTS maintenance_equipment_orders_equipment_idx ON maintenance_equipment_orders(equipment_id)`,
  `CREATE TABLE IF NOT EXISTS maintenance_equipment_events (
      id bigserial PRIMARY KEY, equipment_id varchar NOT NULL REFERENCES maintenance_equipment(id) ON DELETE RESTRICT,
      kind text NOT NULL, actor text, before_data jsonb, after_data jsonb, created_at timestamptz NOT NULL DEFAULT now()
    )`,
  `CREATE INDEX IF NOT EXISTS maintenance_equipment_events_equipment_idx ON maintenance_equipment_events(equipment_id,id DESC)`,
  `CREATE OR REPLACE FUNCTION maintenance_equipment_order_history() RETURNS trigger LANGUAGE plpgsql AS $$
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
      END $$`,
  `DROP TRIGGER IF EXISTS maintenance_equipment_order_history ON work_orders`,
  `CREATE TRIGGER maintenance_equipment_order_history BEFORE UPDATE OR DELETE ON work_orders FOR EACH ROW EXECUTE FUNCTION maintenance_equipment_order_history()`
] as const;
export const ROOM_PREVENTIVE_SQL = [
  `ALTER TABLE preventive_tasks ADD COLUMN IF NOT EXISTS room_interval_months integer NOT NULL DEFAULT 1 CHECK (room_interval_months IN (1, 2, 3, 6, 12))`,
  `
    CREATE TABLE IF NOT EXISTS preventive_room_slots (
      task_id varchar NOT NULL REFERENCES preventive_tasks(id) ON DELETE RESTRICT,
      room_id varchar NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (task_id, room_id)
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS preventive_room_completions (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id varchar NOT NULL,
      room_id varchar NOT NULL,
      period date NOT NULL,
      performed_at date NOT NULL,
      performed_by varchar,
      notes text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (task_id, room_id, period),
      FOREIGN KEY (task_id, room_id) REFERENCES preventive_room_slots(task_id, room_id) ON DELETE RESTRICT
    )
  `,
  `CREATE INDEX IF NOT EXISTS preventive_room_completions_room_date_idx ON preventive_room_completions (task_id, room_id, performed_at DESC)`,
  `ALTER TABLE preventive_tasks ADD COLUMN IF NOT EXISTS last_overdue_days integer`
] as const;
