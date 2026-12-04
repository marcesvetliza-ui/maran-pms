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
      state text NOT NULL CHECK (state IN ('pendiente','aprobada','rechazada','registrada','cerrada','anulada')),
      review_on date,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE hr_private.notes DROP CONSTRAINT IF EXISTS notes_state_check;
    ALTER TABLE hr_private.notes ADD CONSTRAINT notes_state_check CHECK(state IN ('pendiente','aprobada','rechazada','registrada','cerrada','anulada'));
    CREATE UNIQUE INDEX IF NOT EXISTS hr_notes_request_idx ON hr_private.notes ((data->>'requestId')) WHERE data ? 'requestId';
    CREATE UNIQUE INDEX IF NOT EXISTS hr_notes_vacation_source_idx ON hr_private.notes ((data->'vacation'->>'sourceRef')) WHERE data->'vacation' ? 'sourceRef';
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

    CREATE TABLE IF NOT EXISTS hr_private.contracts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      data jsonb NOT NULL, version integer NOT NULL DEFAULT 0,
      active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_contracts_employee_idx ON hr_private.contracts(employee_id);
    CREATE TABLE IF NOT EXISTS hr_private.shifts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
      note text NOT NULL DEFAULT '', cancelled boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hr_shifts_employee_idx ON hr_private.shifts(employee_id,starts_at);
    CREATE TABLE IF NOT EXISTS hr_private.vacation_accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      period integer NOT NULL, data jsonb NOT NULL, version integer NOT NULL DEFAULT 0,
      UNIQUE(employee_id,period)
    );
    CREATE TABLE IF NOT EXISTS hr_private.pay_scales (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), effective_on date NOT NULL UNIQUE,
      data jsonb NOT NULL, version integer NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS hr_private.employee_compensation (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      effective_on date NOT NULL, data jsonb NOT NULL, version integer NOT NULL DEFAULT 0,
      UNIQUE(employee_id,effective_on)
    );
    CREATE TABLE IF NOT EXISTS hr_private.clock_sources (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
      token_hash text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT true,
      last_received_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hr_private.clock_identities (
      source_id uuid NOT NULL REFERENCES hr_private.clock_sources(id),
      external_code text NOT NULL, employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      PRIMARY KEY(source_id,external_code), UNIQUE(source_id,employee_id)
    );
    CREATE TABLE IF NOT EXISTS hr_private.clock_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source_id uuid NOT NULL REFERENCES hr_private.clock_sources(id),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      external_id text NOT NULL, external_code text NOT NULL, occurred_at timestamptz NOT NULL,
      direction text NOT NULL CHECK(direction IN ('in','out')),
      received_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source_id,external_id),
      UNIQUE(source_id,external_code,occurred_at,direction)
    );
    CREATE INDEX IF NOT EXISTS hr_clock_events_employee_idx ON hr_private.clock_events(employee_id,occurred_at);
    CREATE TABLE IF NOT EXISTS hr_private.clock_adjustments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      target_id uuid REFERENCES hr_private.clock_events(id),
      occurred_at timestamptz, direction text CHECK(direction IN ('in','out')),
      reason text NOT NULL, state text NOT NULL DEFAULT 'pendiente' CHECK(state IN ('pendiente','aprobada','rechazada','revocada')),
      actor_id varchar NOT NULL, decided_by varchar, created_at timestamptz NOT NULL DEFAULT now(),
      CHECK((occurred_at IS NULL)=(direction IS NULL)), CHECK(target_id IS NOT NULL OR occurred_at IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS hr_clock_adjustments_employee_idx ON hr_private.clock_adjustments(employee_id);
    CREATE UNIQUE INDEX IF NOT EXISTS hr_clock_adjustments_target_idx ON hr_private.clock_adjustments(target_id) WHERE state IN ('pendiente','aprobada');
    CREATE TABLE IF NOT EXISTS hr_private.monthly_checks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      period text NOT NULL CHECK(period ~ '^(19|20|21)[0-9]{2}-(0[1-9]|1[0-2])$'), source_hash text NOT NULL,
      data jsonb NOT NULL, version integer NOT NULL DEFAULT 1, reviewed_by varchar NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(employee_id,period)
    );
    CREATE TABLE IF NOT EXISTS hr_private.monthly_reports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), period text NOT NULL CHECK(period ~ '^(19|20|21)[0-9]{2}-(0[1-9]|1[0-2])$'),
      revision integer NOT NULL CHECK(revision>0), request_id uuid NOT NULL UNIQUE, payload_hash text NOT NULL,
      fingerprint text NOT NULL, data jsonb NOT NULL, created_by varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(period,revision)
    );
    CREATE TABLE IF NOT EXISTS hr_private.monthly_dispatches (
      report_id uuid PRIMARY KEY REFERENCES hr_private.monthly_reports(id), actor_id varchar NOT NULL,
      sent_at timestamptz NOT NULL DEFAULT now(), note text NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS hr_private.attachments (
      id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES hr_private.employees(id),
      submission_id uuid REFERENCES hr_private.submissions(id), note_id uuid REFERENCES hr_private.notes(id),
      name text NOT NULL, content_type text NOT NULL CHECK(content_type IN ('application/pdf','image/png','image/jpeg')),
      byte_size integer NOT NULL CHECK(byte_size>0 AND byte_size<=5242880),
      sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'), confidential boolean NOT NULL DEFAULT true,
      created_by varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      request_id uuid NOT NULL UNIQUE, request_hash text NOT NULL,
      retired_at timestamptz, retired_by varchar, retire_reason text,
      CHECK(submission_id IS NULL OR note_id IS NULL)
    );
    CREATE INDEX IF NOT EXISTS hr_attachments_employee_idx ON hr_private.attachments(employee_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS hr_private.attachment_contents (
      attachment_id uuid PRIMARY KEY REFERENCES hr_private.attachments(id),
      content bytea NOT NULL CHECK(octet_length(content)>0 AND octet_length(content)<=5242880)
    );
  `);
}
