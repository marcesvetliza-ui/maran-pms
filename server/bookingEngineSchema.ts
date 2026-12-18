import { BOOKING_COMMUNICATIONS_SCHEMA_SQL } from './bookingCommunicationsSchema';
export const BOOKING_BED_PREFERENCES_SCHEMA_SQL = `
ALTER TABLE booking_engine_configs ADD COLUMN IF NOT EXISTS bed_preferences jsonb CHECK(bed_preferences IS NULL OR jsonb_typeof(bed_preferences)='array');
INSERT INTO booking_engine_configs(room_type_id,bed_preferences)
 SELECT id,'["Doble matrimonial","Camas separadas"]'::jsonb FROM room_types WHERE lower(btrim(name))='ejecutiva'
 ON CONFLICT(room_type_id) DO UPDATE SET bed_preferences=excluded.bed_preferences,updated_at=now()
 WHERE booking_engine_configs.bed_preferences IS NULL;
`;

// Additive migration only: no automatic selection of commercial plans.
export const BOOKING_ENGINE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS booking_engine_sales (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO booking_engine_sales(singleton,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS booking_engine_configs (
 room_type_id varchar PRIMARY KEY REFERENCES room_types(id) ON DELETE CASCADE,
 rate_plan_id varchar REFERENCES rate_plans(id) ON DELETE RESTRICT,
 discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK(discount_percent>=0 AND discount_percent<100),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS booking_engine_photos (
 id uuid PRIMARY KEY, room_type_id varchar NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
 content_type text NOT NULL CHECK(content_type IN ('image/jpeg','image/png')),
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 32 AND 614400),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_engine_photos_room_idx ON booking_engine_photos(room_type_id);
CREATE TABLE IF NOT EXISTS booking_engine_receipts (
 id uuid PRIMARY KEY,
 reservation_id varchar UNIQUE REFERENCES reservations(id) ON DELETE SET NULL,
 reservation_code text NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 original_request jsonb NOT NULL CHECK(jsonb_typeof(original_request)='object' AND (original_request->>'version') IS NOT DISTINCT FROM '1')
);
CREATE INDEX IF NOT EXISTS booking_engine_receipts_received_idx ON booking_engine_receipts(received_at DESC);
CREATE INDEX IF NOT EXISTS reservations_booking_web_received_idx ON reservations(created_at DESC) WHERE source='web';
CREATE OR REPLACE FUNCTION booking_engine_guard_original_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.reservation_code IS DISTINCT FROM OLD.reservation_code
  OR NEW.received_at IS DISTINCT FROM OLD.received_at OR NEW.original_request IS DISTINCT FROM OLD.original_request THEN
  RAISE EXCEPTION 'La solicitud original del motor se conserva en solo lectura';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS booking_engine_original_readonly ON booking_engine_receipts;
CREATE TRIGGER booking_engine_original_readonly BEFORE UPDATE ON booking_engine_receipts
 FOR EACH ROW EXECUTE FUNCTION booking_engine_guard_original_request();
ALTER TABLE booking_engine_configs ADD COLUMN IF NOT EXISTS inherit_ota_ranges boolean NOT NULL DEFAULT false;
ALTER TABLE booking_engine_configs ADD COLUMN IF NOT EXISTS ota_adjustment_percent numeric(6,2) NOT NULL DEFAULT 0 CHECK(ota_adjustment_percent BETWEEN -99.99 AND 1000);
ALTER TABLE booking_engine_configs ADD COLUMN IF NOT EXISTS ota_reference_plans jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(ota_reference_plans)='object');
${BOOKING_BED_PREFERENCES_SCHEMA_SQL}
CREATE TABLE IF NOT EXISTS booking_engine_ota_source (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 connection_id varchar,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO booking_engine_ota_source(singleton,connection_id) VALUES(true,NULL) ON CONFLICT DO NOTHING;
${BOOKING_COMMUNICATIONS_SCHEMA_SQL}
`;

/** Additive startup/CI migration. Never enables public sales. */
export async function ensureBookingEngineSchema() {
  const { db, withDatabaseTransaction } = await import("./db");
  const { sql } = await import("drizzle-orm");
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('booking-engine-schema'))`);
    await db.execute(sql.raw(BOOKING_ENGINE_SCHEMA_SQL));
  });
}
