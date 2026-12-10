import { sql } from "drizzle-orm";
import { db } from "./db";
export async function ensureCommercialFollowupSchema() {
  await db.execute(sql`
  CREATE TABLE IF NOT EXISTS commercial_opportunities(
   id uuid PRIMARY KEY,name text NOT NULL,email text NOT NULL DEFAULT '',phone text NOT NULL DEFAULT '',
   interest text NOT NULL,notes text NOT NULL DEFAULT '',next_action text NOT NULL DEFAULT '',next_on date,
   owner_id varchar REFERENCES system_users(id) ON DELETE SET NULL,
   source_type text CHECK(source_type IN ('guest','reservation','quote')),source_id varchar,source_label text NOT NULL DEFAULT '',
   guest_id varchar REFERENCES guests(id) ON DELETE SET NULL,
   outcome text NOT NULL DEFAULT 'open' CHECK(outcome IN ('open','won','lost','cancelled')),
   result_type text CHECK(result_type IN ('guest','reservation','quote')),result_id varchar,result_label text NOT NULL DEFAULT '',
   version integer NOT NULL DEFAULT 1,created_by varchar NOT NULL,created_by_name text NOT NULL,
   created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),last_contact_at timestamptz
  );
  CREATE INDEX IF NOT EXISTS commercial_agenda_idx ON commercial_opportunities(outcome,next_on,id);
  CREATE INDEX IF NOT EXISTS commercial_guest_idx ON commercial_opportunities(guest_id);
  CREATE TABLE IF NOT EXISTS commercial_contact_preferences(
   contact_key text PRIMARY KEY,blocked boolean NOT NULL,note text NOT NULL,updated_by varchar NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS commercial_activities(
   id uuid PRIMARY KEY,opportunity_id uuid NOT NULL REFERENCES commercial_opportunities(id),
   kind text NOT NULL,notes text NOT NULL DEFAULT '',detail jsonb NOT NULL DEFAULT '{}'::jsonb,
   actor_id varchar NOT NULL,actor_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS commercial_activity_opportunity_idx ON commercial_activities(opportunity_id,created_at,id);
  CREATE TABLE IF NOT EXISTS commercial_operations(
   request_id uuid PRIMARY KEY,request_hash text NOT NULL,actor_id varchar NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
  );
 `);
}
