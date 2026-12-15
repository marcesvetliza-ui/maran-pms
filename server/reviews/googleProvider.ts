import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

export class GoogleReviewError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
export const googleBusinessScope =
  "https://www.googleapis.com/auth/business.manage";
export const accountName = z.string().regex(/^accounts\/\d{1,40}$/);
export const locationName = z.string().regex(/^locations\/\d{1,40}$/);
export const pageToken = z.string().max(4096).optional();

export function googleConfiguration() {
  const clientId = process.env.GOOGLE_BUSINESS_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_BUSINESS_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_BUSINESS_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri)
    throw new GoogleReviewError(
      "Falta configurar la aplicación de Google Business Profile en el servidor.",
      503,
    );
  const url = new URL(redirectUri);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/api/reviews/google/callback"
  )
    throw new GoogleReviewError(
      "Revisá la URL de retorno de Google configurada en el servidor.",
      503,
    );
  return { clientId, clientSecret, redirectUri, origin: url.origin };
}
function key() {
  const secret =
    process.env.GOOGLE_BUSINESS_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32)
    throw new GoogleReviewError(
      "Falta preparar el almacenamiento seguro de la conexión con Google.",
      503,
    );
  return createHash("sha256")
    .update("maran:google-business:v1\0")
    .update(secret)
    .digest();
}
export function encryptGoogleToken(token: string, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64"),
  ].join(".");
}
export function decryptGoogleToken(value: string, context: string) {
  try {
    const [version, iv, tag, encrypted, extra] = value.split(".");
    if (version !== "v1" || !iv || !tag || !encrypted || extra) throw Error();
    const cipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      Buffer.from(iv, "base64"),
    );
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([
      cipher.update(Buffer.from(encrypted, "base64")),
      cipher.final(),
    ]).toString("utf8");
  } catch {
    throw new GoogleReviewError(
      "No se pudo abrir la conexión guardada con Google. Revisá el almacenamiento seguro.",
      503,
    );
  }
}
export const stateHash = (state: string) =>
  createHash("sha256").update(state).digest("hex");
export function googleAuthorization(state: string, verifier: string) {
  const config = googleConfiguration();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: googleBusinessScope,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

// Only fixed Google endpoints are accepted. Neither stored resource names nor
// pagination tokens can supply a host/path. Never return Google's raw errors.
async function jsonRequest(url: URL, init: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GoogleReviewError(
      "Google no respondió. Reintentá en unos instantes.",
      502,
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401)
      throw new GoogleReviewError(
        "Google requiere volver a autorizar la conexión.",
        409,
      );
    if (response.status === 400 && url.hostname === "oauth2.googleapis.com")
      throw new GoogleReviewError(
        "Google rechazó la autorización. Volvé a conectar la cuenta del hotel.",
        409,
      );
    if (response.status === 403)
      throw new GoogleReviewError(
        "Google no habilitó el acceso. Revisá los permisos del perfil y la aprobación de las API del proyecto.",
        409,
      );
    if (response.status === 429)
      throw new GoogleReviewError(
        "Google alcanzó el límite de consultas. Esperá antes de actualizar.",
        429,
      );
    throw new GoogleReviewError(
      "Google no pudo completar la consulta. Revisá la conexión e intentá nuevamente.",
      502,
    );
  }
  const reader = response.body?.getReader();
  if (!reader)
    throw new GoogleReviewError(
      "Google devolvió una respuesta incompleta.",
      502,
    );
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2_000_000) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new GoogleReviewError(
      "No se pudo interpretar la respuesta de Google.",
      502,
    );
  }
}
const tokenResponse = z.object({
  access_token: z.string().min(1).max(16000),
  refresh_token: z.string().min(1).max(16000).optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
  expires_in: z.number().positive().optional(),
});
export async function googleToken(
  grant: { code: string; verifier: string } | { refreshToken: string },
) {
  const config = googleConfiguration();
  const fields: Record<string, string> =
    "code" in grant
      ? {
          grant_type: "authorization_code",
          code: grant.code,
          code_verifier: grant.verifier,
          redirect_uri: config.redirectUri,
        }
      : { grant_type: "refresh_token", refresh_token: grant.refreshToken };
  const data = tokenResponse.safeParse(
    await jsonRequest(new URL("https://oauth2.googleapis.com/token"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        ...fields,
      }),
    }),
  );
  if (
    !data.success ||
    (data.data.scope &&
      !data.data.scope.split(" ").includes(googleBusinessScope))
  )
    throw new GoogleReviewError(
      "Google no concedió el permiso para consultar el perfil. Volvé a conectar.",
      409,
    );
  return data.data;
}
async function get(url: URL, token: string) {
  return jsonRequest(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
}
function checked<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new GoogleReviewError(
      "Google devolvió datos que no pudimos validar.",
      502,
    );
  return parsed.data;
}
export async function googleAccounts(token: string, next?: string) {
  const url = new URL(
    "https://mybusinessaccountmanagement.googleapis.com/v1/accounts",
  );
  url.searchParams.set("pageSize", "20");
  if (next) url.searchParams.set("pageToken", next);
  return checked(
    z.object({
      accounts: z
        .array(
          z.object({
            name: accountName,
            accountName: z.string().max(500).optional(),
          }),
        )
        .max(20)
        .default([]),
      nextPageToken: pageToken,
    }),
    await get(url, token),
  );
}
export async function googleLocations(
  token: string,
  account: string,
  next?: string,
) {
  accountName.parse(account);
  const url = new URL(
    `https://mybusinessbusinessinformation.googleapis.com/v1/${account}/locations`,
  );
  url.searchParams.set("readMask", "name,title,storeCode");
  url.searchParams.set("pageSize", "100");
  if (next) url.searchParams.set("pageToken", next);
  return checked(
    z.object({
      locations: z
        .array(
          z.object({
            name: locationName,
            title: z.string().max(500),
            storeCode: z.string().max(200).optional(),
          }),
        )
        .max(100)
        .default([]),
      nextPageToken: pageToken,
    }),
    await get(url, token),
  );
}
const stars = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 } as const;
export async function googleReviews(
  token: string,
  account: string,
  location: string,
  next?: string,
) {
  accountName.parse(account);
  locationName.parse(location);
  const url = new URL(
    `https://mybusiness.googleapis.com/v4/${account}/${location}/reviews`,
  );
  url.searchParams.set("pageSize", "50");
  url.searchParams.set("orderBy", "updateTime desc");
  if (next) url.searchParams.set("pageToken", next);
  const result = checked(
    z.object({
      reviews: z
        .array(
          z.object({
            reviewId: z.string().min(1).max(300),
            reviewer: z
              .object({
                displayName: z.string().max(500).optional(),
                isAnonymous: z.boolean().optional(),
              })
              .optional(),
            starRating: z.enum(["ONE", "TWO", "THREE", "FOUR", "FIVE"]),
            comment: z.string().max(50000).optional(),
            createTime: z.string().datetime({ offset: true }),
            updateTime: z.string().datetime({ offset: true }),
            reviewReply: z
              .object({
                comment: z.string().max(50000),
                updateTime: z.string().datetime({ offset: true }).optional(),
              })
              .optional(),
          }),
        )
        .max(50)
        .default([]),
      nextPageToken: pageToken,
      totalReviewCount: z.number().int().nonnegative().optional(),
      averageRating: z.number().min(0).max(5).optional(),
    }),
    await get(url, token),
  );
  return {
    ...result,
    reviews: result.reviews.map((r) => ({
      id: r.reviewId,
      author: r.reviewer?.isAnonymous
        ? "Usuario anónimo"
        : r.reviewer?.displayName || "Usuario de Google",
      rating: stars[r.starRating],
      comment: r.comment || "",
      createdAt: r.createTime,
      updatedAt: r.updateTime,
      reply: r.reviewReply?.comment || null,
    })),
  };
}
