import { sql } from "drizzle-orm";
import { db } from "./db";
export async function ensureReceptionHandoverSchema() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS reception_handover_notes(
      id varchar PRIMARY KEY, request_id uuid NOT NULL UNIQUE, payload_hash text NOT NULL,
      title text NOT NULL, description text NOT NULL DEFAULT '', priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','critical')),
      is_resolved boolean NOT NULL DEFAULT false, resolved_by text, resolved_at timestamptz,
      created_by varchar NOT NULL, created_by_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS internal_news_metadata(
      source_type text NOT NULL CHECK(source_type IN ('general','alert','stay_note')), source_id varchar NOT NULL,
      entry_type text NOT NULL CHECK(entry_type IN ('notice','task','board')), areas text[] NOT NULL CHECK(cardinality(areas)>0),
      starts_on date NOT NULL, ends_on date, date_mode text NOT NULL DEFAULT 'fixed' CHECK(date_mode IN ('fixed','arrival')),
      reservation_id varchar REFERENCES reservations(id) ON DELETE SET NULL, room_id varchar REFERENCES rooms(id) ON DELETE SET NULL,
      withdrawn boolean NOT NULL DEFAULT false, withdrawn_by varchar, withdrawn_at timestamptz,
      version integer NOT NULL DEFAULT 1, PRIMARY KEY(source_type,source_id), CHECK(ends_on IS NULL OR ends_on>=starts_on)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS internal_news_board_area_idx ON internal_news_metadata(areas) WHERE entry_type='board' AND NOT withdrawn;
    CREATE INDEX IF NOT EXISTS internal_news_audience_idx ON internal_news_metadata USING gin(areas);
    CREATE TABLE IF NOT EXISTS reception_handover_followups(
      source_type text NOT NULL CHECK(source_type IN ('alert','stay_note','general')), source_id varchar NOT NULL,
      owner_id varchar, due_on date, version integer NOT NULL DEFAULT 0, updated_by varchar NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(source_type,source_id)
    );
    CREATE TABLE IF NOT EXISTS reception_handovers(
      id varchar PRIMARY KEY, request_id uuid NOT NULL UNIQUE, payload_hash text NOT NULL, data jsonb NOT NULL,
      recipient_id varchar, recipient_name text, created_by varchar NOT NULL, created_by_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS reception_handovers_created_idx ON reception_handovers(created_at DESC,id);
    CREATE TABLE IF NOT EXISTS reception_handover_receipts(
      handover_id varchar NOT NULL REFERENCES reception_handovers(id), user_id varchar NOT NULL, user_name text NOT NULL,
      message text NOT NULL DEFAULT '', received_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(handover_id,user_id)
    );
  `);
}
