export const CASH_TENDER_RECTIFICATIONS_SQL = `
CREATE TABLE IF NOT EXISTS cash_tender_rectifications (
 operation_id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('apply','undo')),
 reverses_operation_id uuid UNIQUE REFERENCES cash_tender_rectifications(operation_id),
 invoice_id integer NOT NULL, reservation_id varchar NOT NULL, payment_id varchar NOT NULL,
 cash_movement_id varchar NOT NULL, shift_id varchar NOT NULL, revision integer NOT NULL,
 fingerprint text NOT NULL, original_summary jsonb NOT NULL, original_state jsonb NOT NULL,
 after_state jsonb NOT NULL, expected_before jsonb NOT NULL, expected_after jsonb NOT NULL,
 old_method text NOT NULL, new_method text NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0),
 remaining_amount numeric(12,2) NOT NULL CHECK(remaining_amount>=0), reason text NOT NULL, evidence_ref text NOT NULL,
 actor_id varchar NOT NULL, operator text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), reversed_at timestamptz,
 UNIQUE(shift_id,revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS cash_tender_rectifications_invoice_active
 ON cash_tender_rectifications(invoice_id) WHERE kind='apply' AND reversed_at IS NULL;
`;
