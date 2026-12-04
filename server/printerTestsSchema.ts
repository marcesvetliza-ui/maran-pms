export const printerTestsDdl = `CREATE TABLE kitchen_printer_tests (
  id uuid PRIMARY KEY,
  sequence bigserial UNIQUE NOT NULL,
  destination text NOT NULL CHECK (destination IN ('cold','hot','bar')),
  copy_of uuid REFERENCES kitchen_printer_tests(id),
  status text NOT NULL DEFAULT 'uncertain' CHECK (status IN ('uncertain','responded','printed','no_paper')),
  created_by varchar NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by varchar NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;
