/** New events only: never send retrospective mail to existing reservations. */
export const BOOKING_COMMUNICATIONS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS booking_engine_communications (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 hotel_email text NOT NULL DEFAULT 'reservas@maran.com.ar',
 notify_hotel boolean NOT NULL DEFAULT true,
 notify_guest boolean NOT NULL DEFAULT true,
 cancellation_mode text NOT NULL DEFAULT 'request' CHECK(cancellation_mode IN ('request','self'))
);
INSERT INTO booking_engine_communications(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS booking_engine_guest_access (
 reservation_id varchar PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
 token text UNIQUE NOT NULL CHECK(length(token)=64),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS booking_engine_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_key uuid NOT NULL, reservation_id varchar NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
 event text NOT NULL CHECK(event IN ('received','confirmed','cancelled','cancellation_requested')),
 audience text NOT NULL CHECK(audience IN ('guest','hotel')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','sent','failed','unknown','skipped')),
 attempts integer NOT NULL DEFAULT 0,
 recipient text, provider_id text, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(event_key,audience)
);
CREATE INDEX IF NOT EXISTS booking_engine_messages_queue_idx ON booking_engine_messages(created_at) WHERE status='queued';
CREATE TABLE IF NOT EXISTS booking_engine_cancellation_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reservation_id varchar NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
 reason text NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS booking_engine_cancellation_pending_idx ON booking_engine_cancellation_requests(reservation_id) WHERE status='pending';
CREATE OR REPLACE FUNCTION booking_engine_queue_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_name text; owner_id varchar; event_id uuid := gen_random_uuid();
BEGIN
 IF TG_TABLE_NAME='booking_engine_receipts' THEN event_name:='received'; owner_id:=NEW.reservation_id;
 ELSE
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM booking_engine_receipts WHERE reservation_id=NEW.id) THEN RETURN NEW; END IF;
  owner_id:=NEW.id;
  IF NEW.status='cancelled' THEN event_name:='cancelled';
  ELSIF NEW.status='confirmed' THEN event_name:='confirmed';
  ELSE RETURN NEW; END IF;
  IF NEW.status='cancelled' THEN
   UPDATE booking_engine_cancellation_requests SET status='resolved' WHERE reservation_id=owner_id AND status='pending';
  END IF;
 END IF;
 IF owner_id IS NULL THEN RETURN NEW; END IF;
 INSERT INTO booking_engine_messages(event_key,reservation_id,event,audience)
  SELECT event_id,owner_id,event_name,audience FROM (VALUES('guest'),('hotel')) v(audience);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS booking_engine_received_email ON booking_engine_receipts;
CREATE TRIGGER booking_engine_received_email AFTER INSERT ON booking_engine_receipts FOR EACH ROW EXECUTE FUNCTION booking_engine_queue_event();
DROP TRIGGER IF EXISTS booking_engine_status_email ON reservations;
CREATE TRIGGER booking_engine_status_email AFTER UPDATE OF status ON reservations FOR EACH ROW EXECUTE FUNCTION booking_engine_queue_event();
`;
