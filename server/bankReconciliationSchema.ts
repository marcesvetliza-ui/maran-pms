import { sql } from "drizzle-orm";
import { db } from "./db";
export async function ensureBankReconciliationSchema() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bank_statement_imports (
    id uuid PRIMARY KEY, request_id uuid NOT NULL UNIQUE, request_hash text NOT NULL,
    account_key text NOT NULL, account_label text NOT NULL, currency text NOT NULL CHECK(currency='ARS'),
    filename text NOT NULL, raw_csv text NOT NULL, layout jsonb NOT NULL, row_count integer NOT NULL,
    new_count integer NOT NULL, duplicate_count integer NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bank_statement_lines (
    id uuid PRIMARY KEY, import_id uuid NOT NULL REFERENCES bank_statement_imports(id),
    account_key text NOT NULL, currency text NOT NULL CHECK(currency='ARS'), fingerprint text NOT NULL,
    occurred_on date NOT NULL, description text NOT NULL, reference text NOT NULL, amount numeric(14,2) NOT NULL CHECK(amount<>0),
    source_row integer NOT NULL, note text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1, excluded_reason text,
    UNIQUE(account_key,currency,fingerprint)
  )`);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS bank_statement_lines_date_idx ON bank_statement_lines(occurred_on,id)`,
  );
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bank_reconciliations (
    id uuid PRIMARY KEY, request_id uuid NOT NULL UNIQUE, request_hash text NOT NULL,
    line_id uuid NOT NULL REFERENCES bank_statement_lines(id), amount numeric(14,2) NOT NULL CHECK(amount<>0), note text NOT NULL,
    created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), void_reason text, voided_by text, voided_at timestamptz
  )`);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS bank_reconciliations_line_idx ON bank_reconciliations(line_id)`,
  );
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bank_reconciliation_sources (
    reconciliation_id uuid NOT NULL REFERENCES bank_reconciliations(id), kind text NOT NULL CHECK(kind IN('cash','document')),
    source_id text NOT NULL, amount numeric(14,2) NOT NULL CHECK(amount>0), fingerprint text NOT NULL, snapshot jsonb NOT NULL,
    PRIMARY KEY(reconciliation_id,kind,source_id)
  )`);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS bank_reconciliation_sources_lookup_idx ON bank_reconciliation_sources(kind,source_id)`,
  );
}
