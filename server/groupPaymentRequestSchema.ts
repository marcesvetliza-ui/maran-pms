/** Receipt retry identities are separate from receipts, so reversing a receipt
 * cannot let a delayed original request collect the money a second time. */
export const GROUP_PAYMENT_REQUEST_SCHEMA_SQL = `
 CREATE TABLE IF NOT EXISTS group_account_operations (
   id varchar PRIMARY KEY,
   fingerprint text NOT NULL,
   group_id varchar NOT NULL,
   group_payment_id varchar NOT NULL,
   created_at timestamp NOT NULL DEFAULT now()
 );
`;
