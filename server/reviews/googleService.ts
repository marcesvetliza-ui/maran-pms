import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import {
  GoogleReviewError,
  encryptGoogleToken,
  decryptGoogleToken,
  stateHash,
  googleConfiguration,
  googleAuthorization,
  googleToken,
  googleAccounts,
  googleLocations,
  googleReviews,
} from "./googleProvider";

export async function ensureGoogleReviewsSchema() {
  await db.execute(
    sql.raw(`
    CREATE TABLE IF NOT EXISTS google_review_connection (
      id integer PRIMARY KEY CHECK(id=1), version uuid NOT NULL DEFAULT gen_random_uuid(),
      refresh_encrypted text, account_name text, location_name text, location_title text,
      connected_by text, connected_at timestamptz, last_checked_at timestamptz);
    INSERT INTO google_review_connection(id) VALUES(1) ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS google_review_oauth_states (
      state_hash text PRIMARY KEY, session_hash text NOT NULL, verifier_encrypted text NOT NULL,
      version uuid NOT NULL, expires_at timestamptz NOT NULL);
  `),
  );
}
async function connection() {
  const row = (
    await db.execute(sql`SELECT * FROM google_review_connection WHERE id=1`)
  ).rows[0] as any;
  if (!row)
    throw new GoogleReviewError(
      "La conexión con Google aún no está preparada.",
      503,
    );
  return row;
}
export async function googleStatus() {
  let ready = true,
    setupMessage: string | null = null;
  try {
    googleConfiguration();
    encryptGoogleToken("readiness", "readiness");
  } catch (error) {
    ready = false;
    setupMessage =
      error instanceof GoogleReviewError
        ? error.message
        : "Revisá la configuración de Google en el servidor.";
  }
  const row = await connection();
  return {
    ready,
    setupMessage,
    connected: Boolean(row.refresh_encrypted),
    location: row.location_name
      ? {
          name: row.location_name,
          title: row.location_title,
          account: row.account_name,
        }
      : null,
    connectedAt: row.connected_at,
    lastCheckedAt: row.last_checked_at,
  };
}
export async function beginGoogleConnection(session: string) {
  googleConfiguration();
  const state = randomBytes(32).toString("base64url"),
    verifier = randomBytes(32).toString("base64url");
  const hash = stateHash(state),
    encrypted = encryptGoogleToken(verifier, hash);
  await withDatabaseTransaction(async () => {
    const version = randomUUID();
    await db.execute(
      sql`UPDATE google_review_connection SET version=${version} WHERE id=1`,
    );
    await db.execute(sql`DELETE FROM google_review_oauth_states`);
    await db.execute(sql`INSERT INTO google_review_oauth_states(state_hash,session_hash,verifier_encrypted,version,expires_at)
      VALUES(${hash},${stateHash(session)},${encrypted},${version},now()+interval '10 minutes')`);
  });
  return { url: googleAuthorization(state, verifier) };
}
export async function finishGoogleConnection(
  session: string,
  state: string,
  code: string,
  actor: string,
) {
  const hash = stateHash(state);
  const row = (
    await db.execute(sql`DELETE FROM google_review_oauth_states
    WHERE state_hash=${hash} AND session_hash=${stateHash(session)} AND expires_at>now()
    RETURNING verifier_encrypted,version`)
  ).rows[0] as any;
  if (!row)
    throw new GoogleReviewError(
      "La autorización venció o no corresponde a esta sesión. Iniciá la conexión nuevamente.",
      400,
    );
  const token = await googleToken({
    code,
    verifier: decryptGoogleToken(row.verifier_encrypted, hash),
  });
  if (!token.refresh_token)
    throw new GoogleReviewError(
      "Google no habilitó la conexión permanente. Volvé a conectar y aceptá el acceso al perfil.",
    );
  const encrypted = encryptGoogleToken(token.refresh_token, "connection:1");
  const updated =
    await db.execute(sql`UPDATE google_review_connection SET version=${randomUUID()},refresh_encrypted=${encrypted},
    account_name=NULL,location_name=NULL,location_title=NULL,connected_by=${actor},connected_at=now(),last_checked_at=NULL
    WHERE id=1 AND version=${row.version} RETURNING id`);
  if (!updated.rows.length)
    throw new GoogleReviewError(
      "La conexión cambió durante la autorización. Volvé a intentarlo.",
    );
}
async function access() {
  const row = await connection();
  if (!row.refresh_encrypted)
    throw new GoogleReviewError(
      "Conectá primero la cuenta de Google del hotel.",
    );
  const token = await googleToken({
    refreshToken: decryptGoogleToken(row.refresh_encrypted, "connection:1"),
  });
  // A concurrent disconnect/reconnect must never restore the previous token.
  const stillCurrent = (
    await db.execute(
      sql`SELECT id FROM google_review_connection WHERE id=1 AND version=${row.version} AND refresh_encrypted IS NOT NULL`,
    )
  ).rows.length;
  if (!stillCurrent)
    throw new GoogleReviewError(
      "La conexión con Google cambió. Actualizá la pantalla.",
    );
  return { row, token: token.access_token };
}
export async function listGoogleAccounts(next?: string) {
  const { token } = await access();
  return googleAccounts(token, next);
}
export async function listGoogleLocations(account: string, next?: string) {
  const { token } = await access();
  return googleLocations(token, account, next);
}
export async function selectGoogleLocation(
  account: string,
  location: string,
  page?: string,
) {
  const { row, token } = await access();
  // Verify the chosen profile in the authenticated account, rather than trust
  // a browser-provided title or infer Maran's profile from a name match.
  const result = await googleLocations(token, account, page);
  const found = result.locations.find((item) => item.name === location);
  if (!found)
    throw new GoogleReviewError(
      "El perfil elegido no está disponible en esa cuenta de Google.",
      400,
    );
  const updated =
    await db.execute(sql`UPDATE google_review_connection SET account_name=${account},location_name=${location},location_title=${found.title},version=${randomUUID()},last_checked_at=NULL
    WHERE id=1 AND version=${row.version} RETURNING id`);
  if (!updated.rows.length)
    throw new GoogleReviewError("La conexión cambió. Actualizá la pantalla.");
}
export async function listGoogleReviews(next?: string) {
  const { row, token } = await access();
  if (!row.account_name || !row.location_name)
    throw new GoogleReviewError("Elegí el Perfil de Empresa del hotel.");
  const result = await googleReviews(
    token,
    row.account_name,
    row.location_name,
    next,
  );
  const updated = await db.execute(
    sql`UPDATE google_review_connection SET last_checked_at=now() WHERE id=1 AND version=${row.version} RETURNING id`,
  );
  if (!updated.rows.length)
    throw new GoogleReviewError(
      "El perfil conectado cambió. Actualizá la pantalla.",
    );
  return {
    ...result,
    location: { title: row.location_title, name: row.location_name },
    checkedAt: new Date().toISOString(),
  };
}
export async function disconnectGoogle() {
  await withDatabaseTransaction(async () => {
    await db.execute(
      sql`UPDATE google_review_connection SET version=${randomUUID()},refresh_encrypted=NULL,account_name=NULL,location_name=NULL,location_title=NULL,connected_by=NULL,connected_at=NULL,last_checked_at=NULL WHERE id=1`,
    );
    await db.execute(sql`DELETE FROM google_review_oauth_states`);
  });
}
