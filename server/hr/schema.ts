import { sql } from "drizzle-orm";
import { db } from "../db";

// Migración incremental ejecutada por el arranque y por el bootstrap de CI.
// Las relaciones externas son referencias operativas auditadas en RRHH;
// no se agregan restricciones ni cambios a las tablas de los otros módulos.
export async function ensureHrSchema() {
  await db.execute(sql`
    CREATE SCHEMA IF NOT EXISTS hr_private;
    REVOKE ALL ON SCHEMA hr_private FROM PUBLIC;

    CREATE TABLE IF NOT EXISTS hr_private.employees (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      file_number text NOT NULL UNIQUE,
      identity_number text UNIQUE,
      cuil text UNIQUE,
      sector text NOT NULL,
      data jsonb NOT NULL,
      private_data jsonb NOT NULL DEFAULT '{}'::jsonb,
      effective_on date NOT NULL,
      ended_on date,
      version integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_employees_sector_idx ON hr_private.employees(sector);

    CREATE TABLE IF NOT EXISTS hr_private.scopes (
      user_id varchar PRIMARY KEY,
      sectors text[] NOT NULL DEFAULT '{}',
      employee_ids uuid[] NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS hr_private.links (
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      kind text NOT NULL CHECK (kind IN ('usuario','housekeeping','mantenimiento')),
      target_id varchar NOT NULL,
      PRIMARY KEY(employee_id, kind),
      UNIQUE(kind, target_id)
    );

    CREATE TABLE IF NOT EXISTS hr_private.notes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      data jsonb NOT NULL,
      confidential boolean NOT NULL,
      state text NOT NULL CHECK (state IN ('pendiente','aprobada','rechazada','registrada','cerrada')),
      review_on date,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_notes_employee_idx ON hr_private.notes(employee_id);
    CREATE INDEX IF NOT EXISTS hr_notes_review_idx ON hr_private.notes(review_on) WHERE state IN ('pendiente','registrada','aprobada');

    CREATE TABLE IF NOT EXISTS hr_private.requirements (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      data jsonb NOT NULL,
      confidential boolean NOT NULL,
      active boolean NOT NULL DEFAULT true
    );

    CREATE TABLE IF NOT EXISTS hr_private.submissions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      requirement_id uuid NOT NULL REFERENCES hr_private.requirements(id),
      data jsonb NOT NULL,
      presented_on date NOT NULL,
      expires_on date,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_submissions_employee_idx ON hr_private.submissions(employee_id, requirement_id, presented_on DESC, created_at DESC);

    CREATE TABLE IF NOT EXISTS hr_private.events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      employee_id uuid REFERENCES hr_private.employees(id),
      actor_id varchar NOT NULL,
      action text NOT NULL,
      subject_id text,
      effective_on date,
      confidential boolean NOT NULL DEFAULT false,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_events_employee_idx ON hr_private.events(employee_id,id DESC);
  `);
}
