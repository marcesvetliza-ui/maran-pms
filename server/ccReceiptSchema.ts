// Pure runtime dependencies shared by standalone startup and explicit Xenia
// preparation. No historical movements, balances or provider data are seeded.
export const CC_TRACKING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cc_manual_tracking(
 id serial PRIMARY KEY,request_id uuid UNIQUE NOT NULL,sales_invoice_id integer UNIQUE REFERENCES sales_invoices(id),
 entity_name text NOT NULL,reference text NOT NULL DEFAULT '',fecha date NOT NULL,motivo text NOT NULL,
 monto numeric(14,2),estado text NOT NULL DEFAULT 'pendiente',observaciones text,updated_by text,
 updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE cc_manual_tracking ADD COLUMN IF NOT EXISTS account_movement_id varchar REFERENCES account_movements(id);
CREATE UNIQUE INDEX IF NOT EXISTS cc_manual_tracking_movement_unique ON cc_manual_tracking(account_movement_id) WHERE account_movement_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS cc_movement_tracking (
 account_movement_id varchar PRIMARY KEY REFERENCES account_movements(id),
 estado text NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','enviada','reclamada','pagada','cargada_extranet')),
 observaciones text,updated_by text,updated_at timestamptz NOT NULL DEFAULT now());
`;

export const CC_RECEIPT_OPERATION_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cc_receipt_operations (
 request_id uuid PRIMARY KEY, actor_id varchar NOT NULL,
 entity_type varchar NOT NULL CHECK(entity_type IN ('company','agency','guest')),
 entity_id varchar NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
`;
