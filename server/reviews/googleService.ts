import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import type { GoogleReviewPage } from "@shared/google-reviews";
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

type ReviewSnapshot = { state: "included"; version: string; reviews: GoogleReviewPage["reviews"]; checkedAt: string } |
  { state: "not_connected" } | { state: "error"; message: string; version?: string };
let snapshotCache: { version: string; expires: number; data: ReviewSnapshot } | null = null;
let snapshotFlight: { version: string; promise: Promise<ReviewSnapshot> } | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
function clearReviewSnapshot() { snapshotCache = null; snapshotFlight = null; clearTimeout(snapshotTimer); }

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
  clearReviewSnapshot();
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
  clearReviewSnapshot();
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
  clearReviewSnapshot();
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
  clearReviewSnapshot();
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
  clearReviewSnapshot();
}
export async function listGoogleReviews(next?: string) {
  if (!next) clearReviewSnapshot();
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
  clearReviewSnapshot();
  await withDatabaseTransaction(async () => {
    await db.execute(
      sql`UPDATE google_review_connection SET version=${randomUUID()},refresh_encrypted=NULL,account_name=NULL,location_name=NULL,location_title=NULL,connected_by=NULL,connected_at=NULL,last_checked_at=NULL WHERE id=1`,
    );
    await db.execute(sql`DELETE FROM google_review_oauth_states`);
  });
  clearReviewSnapshot();
}

/** One complete, bounded, in-memory read shared by inbox and summary. Never
 * persist Google's content or return a partial download as a complete total. */
export async function googleReviewSnapshot(): Promise<ReviewSnapshot> {
  let row: any;
  try { row = await connection(); }
  catch { return { state: "error", message: "No se pudo comprobar la conexión con Google." }; }
  if (!row.refresh_encrypted || !row.account_name || !row.location_name) {
    clearReviewSnapshot();
    return { state: "not_connected" };
  }
  const version = String(row.version);
  if (snapshotCache?.version === version && snapshotCache.expires > Date.now()) return snapshotCache.data;
  if (snapshotFlight?.version === version) return snapshotFlight.promise;
  const promise = (async (): Promise<ReviewSnapshot> => {
    let result: ReviewSnapshot;
    try {
      const { token, row: current } = await access();
      if (String(current.version) !== version) throw new GoogleReviewError("La conexión de Google cambió. Actualizá la vista.");
      const unique = new Map<string, GoogleReviewPage["reviews"][number]>();
      const seenTokens = new Set<string>();
      const deadline = Date.now() + 45000;
      let next: string | undefined, expected: number | undefined, characters = 0;
      for (let page = 0; ; page++) {
        if (page >= 100 || Date.now() >= deadline) throw new GoogleReviewError("La consulta completa de Google no terminó. Las reseñas siguen disponibles en la pestaña Google.");
        const response = await googleReviews(token, current.account_name, current.location_name, next);
        if (response.totalReviewCount != null) {
          if (expected != null && expected !== response.totalReviewCount) throw new GoogleReviewError("Google cambió durante la consulta. Volvé a actualizar para completar el total.");
          expected = response.totalReviewCount;
        }
        for (const review of response.reviews) {
          const prior = unique.get(review.id);
          if (!prior || review.updatedAt > prior.updatedAt) {
            characters += JSON.stringify(review).length - (prior ? JSON.stringify(prior).length : 0);
            unique.set(review.id, review);
          }
        }
        if (unique.size > 5000 || characters > 5000000) throw new GoogleReviewError("El historial de Google supera el tamaño de esta consulta. Consultalo desde la pestaña Google.");
        next = response.nextPageToken;
        if (!next) break;
        if (seenTokens.has(next)) throw new GoogleReviewError("Google repitió una página. Volvé a actualizar para completar el total.");
        seenTokens.add(next);
      }
      if (expected != null && expected !== unique.size) throw new GoogleReviewError("Google no devolvió todas las reseñas. Volvé a actualizar para completar el total.");
      result = { state: "included", version, reviews: [...unique.values()], checkedAt: new Date().toISOString() };
    } catch (error) {
      result = { state: "error", version, message: error instanceof GoogleReviewError ? error.message : "No se pudieron sumar las reseñas de Google en esta consulta." };
    }
    let latest: any;
    try { latest = await connection(); }
    catch { return { state: "error", message: "No se pudo comprobar la conexión con Google." }; }
    if (String(latest.version) !== version || !latest.refresh_encrypted) return { state: "error", message: "La conexión de Google cambió. Actualizá la vista." };
    snapshotCache = { version, expires: Date.now() + (result.state === "included" ? 120000 : 30000), data: result };
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(() => { snapshotCache = null; }, result.state === "included" ? 120000 : 30000);
    snapshotTimer.unref?.();
    return result;
  })();
  snapshotFlight = { version, promise };
  try { return await promise; }
  finally { if (snapshotFlight?.promise === promise) snapshotFlight = null; }
}

export async function selectedGoogleConnectionVersion(): Promise<string | null> {
  const row = await connection();
  return row.refresh_encrypted && row.account_name && row.location_name ? String(row.version) : null;
}
