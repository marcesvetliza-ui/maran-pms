import type { Pool } from "pg";
export const inboundSchemaSql = `
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS ota_room_details jsonb;
CREATE TABLE IF NOT EXISTS channex_origin_agency_mappings (
 connection_id varchar NOT NULL REFERENCES channex_connections(id) ON DELETE CASCADE,
 channel_key text NOT NULL, channel_name text NOT NULL,
 agency_id varchar REFERENCES agencies(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection_id,channel_key)
);
CREATE TABLE IF NOT EXISTS channex_inbound_settings (
 connection_id varchar PRIMARY KEY REFERENCES channex_connections(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, token_hash text,
 notification_pending boolean NOT NULL DEFAULT false, notification_version bigint NOT NULL DEFAULT 0, next_fetch_at timestamptz NOT NULL DEFAULT now(),
 fetch_attempts integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS channex_inbound_revisions (
 connection_id varchar NOT NULL REFERENCES channex_connections(id) ON DELETE CASCADE,
 revision_id text NOT NULL, payload jsonb NOT NULL, payload_hash text NOT NULL,
 booking_id text, inserted_at timestamptz,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','stale','review')),
 acked_at timestamptz, ack_attempts integer NOT NULL DEFAULT 0, next_ack_at timestamptz NOT NULL DEFAULT now(),
 review_code text, created_at timestamptz NOT NULL DEFAULT now(), applied_at timestamptz,
 PRIMARY KEY(connection_id,revision_id)
);
ALTER TABLE channex_inbound_revisions ADD COLUMN IF NOT EXISTS private_notes_encrypted text;
ALTER TABLE channex_inbound_revisions ADD COLUMN IF NOT EXISTS source_captured boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS channex_inbound_bookings (
 connection_id varchar NOT NULL REFERENCES channex_connections(id) ON DELETE CASCADE,
 booking_id text NOT NULL, last_revision_id text, last_inserted_at timestamptz, guest_hash text, cancelled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(connection_id,booking_id)
);
ALTER TABLE channex_inbound_bookings ADD COLUMN IF NOT EXISTS guest_hash text;
ALTER TABLE channex_inbound_settings ADD COLUMN IF NOT EXISTS settlement_exchange_rate numeric(12,6) CHECK(settlement_exchange_rate>0);
ALTER TABLE channex_inbound_settings ADD COLUMN IF NOT EXISTS exchange_rate_updated_at timestamptz;
ALTER TABLE channex_inbound_bookings ADD COLUMN IF NOT EXISTS source_currency text;
ALTER TABLE channex_inbound_bookings ADD COLUMN IF NOT EXISTS settlement_exchange_rate numeric(12,6) CHECK(settlement_exchange_rate>0);
CREATE TABLE IF NOT EXISTS channex_settlement_rate_edits (
 id bigserial PRIMARY KEY, connection_id varchar NOT NULL REFERENCES channex_connections(id) ON DELETE CASCADE,
 previous_rate numeric(12,6), new_rate numeric(12,6), reason text NOT NULL, actor text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE channex_inbound_bookings ADD COLUMN IF NOT EXISTS manual_scope_override boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS channex_inbound_rooms (
 connection_id varchar NOT NULL, booking_id text NOT NULL, remote_room_id text NOT NULL,
 reservation_id varchar NOT NULL UNIQUE REFERENCES reservations(id), local_hash text,
 PRIMARY KEY(connection_id,booking_id,remote_room_id),
 FOREIGN KEY(connection_id,booking_id) REFERENCES channex_inbound_bookings(connection_id,booking_id)
);
ALTER TABLE channex_inbound_rooms ADD COLUMN IF NOT EXISTS guest_hash text;
CREATE TABLE IF NOT EXISTS channex_inbound_dispatch(id int PRIMARY KEY CHECK(id=1), next_request_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS channex_inbound_settlements (
 connection_id varchar NOT NULL, revision_id text NOT NULL, remote_room_id text NOT NULL,
 reservation_id varchar NOT NULL REFERENCES reservations(id), source_currency text NOT NULL CHECK(source_currency IN ('ARS','USD')),
 source_total numeric(10,2) NOT NULL, source_nights jsonb NOT NULL, source_rate_plan_id text,
 exchange_rate numeric(12,6) NOT NULL CHECK(exchange_rate>0), settlement_currency text NOT NULL DEFAULT 'ARS' CHECK(settlement_currency='ARS'),
 settlement_total numeric(10,2) NOT NULL, settlement_nights jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(connection_id,revision_id,remote_room_id),
 FOREIGN KEY(connection_id,revision_id) REFERENCES channex_inbound_revisions(connection_id,revision_id)
);
-- Historical channel bookings may not identify a rate plan; preserve that absence.
ALTER TABLE channex_inbound_settlements ALTER COLUMN source_rate_plan_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS channex_settlement_reservation ON channex_inbound_settlements(reservation_id,created_at DESC);
INSERT INTO channex_inbound_dispatch(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION channex_guard_inbound_history() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
 IF TG_OP='DELETE' AND EXISTS(SELECT 1 FROM channex_inbound_revisions WHERE connection_id=OLD.id) THEN
  RAISE EXCEPTION 'CHANNEX_INBOUND_HISTORY_REQUIRES_REVIEW';
 END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM channex_inbound_settings WHERE connection_id=OLD.id AND enabled)
  AND (OLD.environment,OLD.base_url,OLD.channex_property_id,OLD.api_key_encrypted,OLD.is_active)
   IS DISTINCT FROM (NEW.environment,NEW.base_url,NEW.channex_property_id,NEW.api_key_encrypted,NEW.is_active) THEN
  RAISE EXCEPTION 'PAUSE_CHANNEX_INBOUND_BEFORE_RECONFIGURING';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $body$;
DROP TRIGGER IF EXISTS channex_inbound_history_guard ON channex_connections;
CREATE TRIGGER channex_inbound_history_guard BEFORE DELETE OR UPDATE ON channex_connections
 FOR EACH ROW EXECUTE FUNCTION channex_guard_inbound_history();
CREATE INDEX IF NOT EXISTS channex_inbound_pending ON channex_inbound_revisions(created_at) WHERE status='pending';
`;
export async function ensureChannexInboundSchema(pool: Pool) {
  const c = await pool.connect();
  try { await c.query("BEGIN"); await c.query("SET LOCAL lock_timeout='3s'"); await c.query("SELECT pg_advisory_xact_lock(1296126535,905)"); await c.query(inboundSchemaSql); await c.query("COMMIT"); }
  catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
