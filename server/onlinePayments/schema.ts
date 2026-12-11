import { pool } from "../db";
export async function ensureOnlinePaymentsSchema() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('maran-online-payments-schema'))",
    );
    await client.query(`
    CREATE TABLE IF NOT EXISTS maran_online_payment_configs(
      id uuid PRIMARY KEY, environment text NOT NULL DEFAULT 'production' CHECK(environment='production'),
      collector_id text NOT NULL, token_encrypted text NOT NULL, signature_encrypted text NOT NULL,
      enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS maran_online_payment_active_config ON maran_online_payment_configs(enabled) WHERE enabled;
    CREATE TABLE IF NOT EXISTS maran_online_payment_links(
      id uuid PRIMARY KEY, config_id uuid NOT NULL REFERENCES maran_online_payment_configs(id),
      reservation_id varchar NOT NULL REFERENCES reservations(id), amount_cents bigint NOT NULL CHECK(amount_cents>0 AND amount_cents<=9999999999),
      currency text NOT NULL DEFAULT 'ARS' CHECK(currency='ARS'), expires_at timestamptz NOT NULL,
      request_hash text NOT NULL, preference_id text UNIQUE, checkout_url text,
      status text NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','uncertain','ready','failed')),
      last_error text, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS maran_online_payment_links_reservation ON maran_online_payment_links(reservation_id,created_at);
    ALTER TABLE maran_online_payment_links ADD COLUMN IF NOT EXISTS reconcile_next_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE maran_online_payment_links ADD COLUMN IF NOT EXISTS reconcile_leased_until timestamptz NOT NULL DEFAULT '-infinity';
    ALTER TABLE maran_online_payment_links ADD COLUMN IF NOT EXISTS reconcile_claim_id uuid;
    ALTER TABLE maran_online_payment_links ADD COLUMN IF NOT EXISTS reconcile_failures integer NOT NULL DEFAULT 0;
    ALTER TABLE maran_online_payment_links ADD COLUMN IF NOT EXISTS reconcile_checked_at timestamptz;
    CREATE INDEX IF NOT EXISTS maran_online_payment_links_reconcile ON maran_online_payment_links(reconcile_next_at)
      WHERE status IN ('creating','uncertain','ready');
    CREATE TABLE IF NOT EXISTS maran_online_payment_receipts(
      collector_id text NOT NULL, provider_payment_id text NOT NULL, link_id uuid NOT NULL REFERENCES maran_online_payment_links(id),
      provider_status text NOT NULL, amount_cents bigint, currency text, approved_at timestamptz,
      posting_status text NOT NULL DEFAULT 'pending' CHECK(posting_status IN ('pending','posted','review')),
      payment_id varchar UNIQUE REFERENCES payments(id), review_reason text, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(collector_id,provider_payment_id));
    CREATE UNIQUE INDEX IF NOT EXISTS maran_online_payment_one_posted_link ON maran_online_payment_receipts(link_id) WHERE payment_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS maran_online_payment_notifications(
      config_id uuid NOT NULL REFERENCES maran_online_payment_configs(id), provider_payment_id text NOT NULL,
      requested bigint NOT NULL DEFAULT 1, processed bigint NOT NULL DEFAULT 0,
      leased_until timestamptz NOT NULL DEFAULT '-infinity', next_attempt timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(config_id,provider_payment_id));
  `);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
