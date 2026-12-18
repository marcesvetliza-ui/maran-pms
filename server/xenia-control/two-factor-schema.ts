import type pg from "pg";

/** Additive migration; the old application can run while these columns are added. */
export const TWO_FACTOR_SCHEMA_SQL = `ALTER TABLE xenia_control.principals
    ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS totp_secret_encrypted text,
    ADD COLUMN IF NOT EXISTS totp_backup_hashes text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS totp_last_step bigint,
    ADD COLUMN IF NOT EXISTS totp_failed_attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS totp_locked_until timestamptz;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='xenia_control.principals'::regclass AND conname='principals_totp_state') THEN
        ALTER TABLE xenia_control.principals ADD CONSTRAINT principals_totp_state CHECK (
          totp_failed_attempts>=0 AND cardinality(totp_backup_hashes)<=10 AND
          ((NOT totp_enabled AND totp_secret_encrypted IS NULL AND totp_last_step IS NULL AND cardinality(totp_backup_hashes)=0) OR
           (totp_enabled AND totp_secret_encrypted IS NOT NULL AND totp_last_step IS NOT NULL AND totp_last_step>=0))
        );
      END IF;
    END $$;`;
export async function prepareTwoFactorSchema(c: Pick<pg.PoolClient, "query">) {
  await c.query(TWO_FACTOR_SCHEMA_SQL);
}
export async function assertTwoFactorSchema(c: Pick<pg.PoolClient, "query">) {
  await c.query(`SELECT totp_enabled,totp_secret_encrypted,totp_backup_hashes,totp_last_step,totp_failed_attempts,totp_locked_until
    FROM xenia_control.principals LIMIT 0`);
}
