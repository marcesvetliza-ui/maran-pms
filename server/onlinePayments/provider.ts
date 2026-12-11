import { realPaymentRequestsAllowed } from "./runtime";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export class OnlinePaymentError extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly providerStatus?: number,
  ) {
    super(message);
  }
}
export function credentialKey(): Buffer {
  const secret =
    process.env.ONLINE_PAYMENTS_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32)
    throw new OnlinePaymentError(
      "Falta preparar el almacenamiento seguro de las credenciales.",
      503,
    );
  return createHash("sha256")
    .update("maran:mercadopago:production:v1\0")
    .update(secret)
    .digest();
}
export function encryptPaymentSecret(value: string, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", credentialKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    ciphertext.toString("base64"),
  ].join(".");
}
export function decryptPaymentSecret(value: string, context: string) {
  try {
    const [version, iv, tag, text, extra] = value.split(".");
    if (version !== "v1" || extra || !iv || !tag || !text) throw Error();
    const cipher = createDecipheriv(
      "aes-256-gcm",
      credentialKey(),
      Buffer.from(iv, "base64"),
    );
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([
      cipher.update(Buffer.from(text, "base64")),
      cipher.final(),
    ]).toString("utf8");
  } catch {
    throw new OnlinePaymentError(
      "No se pudieron abrir las credenciales guardadas. Revisá la configuración segura.",
      503,
    );
  }
}

/** Contract checked against Mercado Pago's official Node SDK 3.7.0,
 * docs/webhooks.md and dist/utils/webhook/index.js. Payments use numeric IDs. */
export function verifyPaymentSignature(
  signature: unknown,
  requestId: unknown,
  dataId: unknown,
  secret: string,
  now = Date.now(),
) {
  if (
    typeof signature !== "string" ||
    typeof requestId !== "string" ||
    typeof dataId !== "string" ||
    !/^\d{1,30}$/.test(dataId) ||
    !/^[\w-]{1,160}$/.test(requestId)
  )
    return false;
  const parts = signature.split(",").map((p) => p.trim().split("="));
  const times = parts.filter(([key]) => key === "ts"),
    hashes = parts.filter(([key]) => key === "v1");
  if (
    times.length !== 1 ||
    hashes.length !== 1 ||
    !/^\d{10}$/.test(times[0][1] || "") ||
    !/^[a-f0-9]{64}$/i.test(hashes[0][1] || "")
  )
    return false;
  const ts = times[0][1];
  if (Math.abs(now - Number(ts) * 1000) > 300000) return false;
  const expected = createHmac("sha256", secret)
    .update(`id:${dataId};request-id:${requestId};ts:${ts};`)
    .digest();
  return timingSafeEqual(expected, Buffer.from(hashes[0][1], "hex"));
}
export function paymentCents(value: unknown): number | null {
  const raw = String(value ?? "");
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}
export const amountString = (cents: number) =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
export class MercadoPagoClient {
  constructor(
    private token: string,
    private transport: typeof fetch = fetch,
  ) {}
  async call(
    path: string,
    method = "GET",
    body?: unknown,
    requestId?: string,
  ): Promise<any> {
    // No customer-controlled host, redirects or SDK write retries.
    if (
      !/^\/(?:users\/me|checkout\/preferences(?:[/?][\w?=&.%+-]+)?|v1\/payments(?:[/?][\w?=&.%+-]+)?|merchant_orders\/\d+)$/.test(
        path,
      )
    )
      throw new OnlinePaymentError("Consulta del proveedor inválida.");
    if (this.transport === fetch && !realPaymentRequestsAllowed())
      throw new OnlinePaymentError(
        "La consulta real de Mercado Pago está deshabilitada en pruebas locales.",
        503,
      );
    try {
      const response = await this.transport(
        "https://api.mercadopago.com" + path,
        {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
            ...(requestId ? { "X-Idempotency-Key": requestId } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );
      if (!response.ok)
        throw new OnlinePaymentError(
          response.status === 401
            ? "Mercado Pago rechazó las credenciales. Revisá la cuenta configurada."
            : response.status === 403
              ? path.startsWith("/v1/payments/search")
                ? "Mercado Pago no autorizó la búsqueda de pagos. Revisá los permisos de la aplicación; conservá el enlace y consultá por el ID del pago ya realizado."
                : "Mercado Pago no autorizó esta operación con la cuenta configurada. Revisá los permisos de la aplicación."
              : "Mercado Pago no pudo completar la consulta. Consultá nuevamente el mismo intento.",
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 429
            ? 422
            : 503,
          response.status,
        );
      return await response.json();
    } catch (error) {
      if (error instanceof OnlinePaymentError) throw error;
      throw new OnlinePaymentError(
        "No se confirmó la respuesta de Mercado Pago. Consultá el resultado del mismo intento.",
        503,
      );
    }
  }
  async inspectAccount() {
    const user = await this.call("/users/me");
    if (
      !this.token.startsWith("APP_USR-") ||
      !Number.isSafeInteger(user?.id) ||
      user.id <= 0 ||
      user.site_id !== "MLA" ||
      !Array.isArray(user.tags) ||
      user.tags.includes("test_user")
    )
      throw new OnlinePaymentError(
        "Maran necesita credenciales productivas de una cuenta real de Mercado Pago de Argentina. Las cuentas y tokens de prueba se usan en Xenia.",
        422,
      );
    return {
      collectorId: String(user.id),
      siteId: "MLA" as const,
      testUser: false as const,
      credentialKind: "live" as const,
    };
  }
  async productionAccount() {
    return (await this.inspectAccount()).collectorId;
  }
  async paymentIsProduction(liveMode: unknown, expectedCollector: string) {
    if (liveMode !== true) return false;
    try {
      return (await this.productionAccount()) === expectedCollector;
    } catch (error) {
      if (error instanceof OnlinePaymentError && error.status === 422)
        return false;
      throw error;
    }
  }
}

/** Checkout Pro's current provider guide specifies init_point, with exact preference identity. Verify the receiving account before exposing it. */
export function verifiedCheckoutUrl(value: unknown, preferenceId: unknown) {
  let url: URL;
  try {
    url = new URL(String(value));
  } catch {
    throw new OnlinePaymentError(
      "Mercado Pago no devolvió un enlace verificable de Checkout Pro.",
    );
  }
  if (
    typeof preferenceId !== "string" ||
    !/^[\w-]{1,180}$/.test(preferenceId) ||
    url.protocol !== "https:" ||
    url.hostname !== "www.mercadopago.com.ar" ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/checkout/v1/redirect" ||
    url.searchParams.getAll("pref_id").length !== 1 ||
    url.searchParams.get("pref_id") !== preferenceId
  )
    throw new OnlinePaymentError(
      "El enlace de Checkout Pro no coincide con la preferencia verificada.",
    );
  const safe = new URL("https://www.mercadopago.com.ar/checkout/v1/redirect");
  safe.searchParams.set("pref_id", preferenceId);
  return safe.toString();
}
