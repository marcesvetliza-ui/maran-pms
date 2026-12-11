import { onlinePaymentsAvailable } from "./runtime";
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, pool, withDatabaseTransaction } from "../db";
import { storage } from "../db-storage";
import { withReservationFinancialLocks } from "../nightlyPricingGuard";
import { parseReservationPaymentRequest } from "../reservationPaymentRequest";
import { onlineLinkInput, type OnlineLink } from "@shared/onlinePayments";

import {
  amountString,
  decryptPaymentSecret,
  encryptPaymentSecret,
  MercadoPagoClient,
  OnlinePaymentError,
  paymentCents,
  verifiedCheckoutUrl,
} from "./provider";

export const paymentPublicOrigin = "https://maranpms.com.ar";
const unverifiedLiveModeReview =
  "Mercado Pago no confirmó que el pago corresponda a cobros reales. Requiere revisión.";
export const paymentWebhookUrl = (id: string) =>
  `${paymentPublicOrigin}/api/public/online-payments/mercadopago/${id}?source_news=webhooks`;
const query = async (text: string, values: any[] = []) =>
  (await pool.query(text, values)).rows;
const active = () =>
  query("SELECT * FROM maran_online_payment_configs WHERE enabled").then(
    (r) => r[0],
  );
const client = (config: any) =>
  new MercadoPagoClient(
    decryptPaymentSecret(config.token_encrypted, `${config.id}:token`),
  );
const accountConfig = async (id: string) => {
  const config = (
    await query("SELECT * FROM maran_online_payment_configs WHERE id=$1", [id])
  )[0];
  if (!config)
    throw new OnlinePaymentError(
      "La configuración del enlace no está disponible.",
      503,
    );
  return config;
};
export async function paymentStatus() {
  return { configured: !!(await active()), mode: "production" as const };
}
export async function paymentSettings() {
  const config = await active();
  return {
    mode: "production",
    configured: !!config,
    collectorId: config?.collector_id ?? null,
    webhookUrl: paymentPublicOrigin + "/api/public/online-payments/mercadopago",
    createdAt: config?.created_at ?? null,
  };
}
export async function inspectPaymentAccount() {
  const config = await active();
  if (!config)
    throw new OnlinePaymentError(
      "Todavía no hay credenciales guardadas para revisar.",
      409,
    );
  const account = await client(config).inspectAccount();
  if (account.collectorId !== config.collector_id)
    throw new OnlinePaymentError(
      "Las credenciales guardadas responden por otra cuenta receptora. Se conservan los enlaces y sus cobros para revisar.",
    );
  return { ...account, checkedAt: new Date().toISOString() };
}
export async function configurePayments(
  token: string,
  secret: string,
  actor: string,
) {
  const id = randomUUID();
  const encryptedToken = encryptPaymentSecret(token, `${id}:token`),
    encryptedSignature = encryptPaymentSecret(secret, `${id}:signature`);
  const collector = await new MercadoPagoClient(token).productionAccount();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtext('maran-online-payment-config'))",
    );
    await c.query(
      "UPDATE maran_online_payment_configs SET enabled=false WHERE enabled",
    );
    // Old credentials stay bound to old links and notifications; changing the
    // account never reattributes an existing provider payment to the new one.
    await c.query(
      "INSERT INTO maran_online_payment_configs(id,collector_id,token_encrypted,signature_encrypted,created_by) VALUES($1,$2,$3,$4,$5)",
      [id, collector, encryptedToken, encryptedSignature, actor],
    );
    await c.query("COMMIT");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
  return paymentSettings();
}
async function reservationForLink(reservationId: string) {
  const r = (
    await query(
      `SELECT r.id,r.status,r.reservation_code,
    EXISTS(SELECT 1 FROM group_reservation_links l WHERE l.reservation_id=r.id) AS grouped
    FROM reservations r WHERE r.id=$1`,
      [reservationId],
    )
  )[0];
  if (!r) throw new OnlinePaymentError("Reserva no encontrada.", 404);
  if (r.grouped)
    throw new OnlinePaymentError(
      "Los enlaces de seña están disponibles para reservas individuales. El cobro habitual del grupo sigue disponible.",
    );
  if (
    ![
      "tentative",
      "pending",
      "reserved",
      "confirmed",
      "web_checkin",
      "checked_in",
    ].includes(r.status)
  )
    throw new OnlinePaymentError(
      "La reserva ya no está disponible para generar una seña. Sus cobros habituales siguen disponibles.",
    );
  return r;
}
async function linkRow(id: string) {
  const row = (
    await query("SELECT * FROM maran_online_payment_links WHERE id=$1", [id])
  )[0];
  if (!row) throw new OnlinePaymentError("Enlace no encontrado.", 404);
  return row;
}
export async function readPaymentLinks(
  reservationId: string,
): Promise<OnlineLink[]> {
  const rows = await query(
    "SELECT * FROM maran_online_payment_links WHERE reservation_id=$1 ORDER BY created_at DESC LIMIT 50",
    [reservationId],
  );
  if (!rows.length) return [];
  const receipts = await query(
    `SELECT e.*,p.status AS local_status FROM maran_online_payment_receipts e LEFT JOIN payments p ON p.id=e.payment_id WHERE e.link_id=ANY($1::uuid[]) ORDER BY e.updated_at DESC`,
    [rows.map((r) => r.id)],
  );
  return rows.map((row) => {
    const events = receipts.filter((e) => e.link_id === row.id);
    const review = events.find(
      (e) => e.posting_status === "review" || e.local_status === "anulado",
    );
    const posted = events.find((e) => e.payment_id);
    const approved = events.find((e) => e.provider_status === "approved");
    const pending = events.find((e) =>
      ["pending", "in_process", "authorized"].includes(e.provider_status),
    );
    const status = review
      ? "review"
      : posted
        ? "posted"
        : approved
          ? "approved"
          : pending?.provider_status ||
            (row.status === "ready" &&
            new Date(row.expires_at).getTime() < Date.now()
              ? "expired"
              : events[0]?.provider_status || row.status);
    let checkoutUrl: string | null = null;
    try {
      checkoutUrl = verifiedCheckoutUrl(row.checkout_url, row.preference_id);
    } catch {
      /* Legacy sandbox URLs stay stored, but must not be reopened. */
    }
    return {
      id: row.id,
      reservationId: row.reservation_id,
      amount: amountString(Number(row.amount_cents)),
      expiresAt: row.expires_at,
      status,
      checkoutUrl,
      createdAt: row.created_at,
      message:
        review?.review_reason ||
        (review?.local_status === "anulado"
          ? "El pago fue anulado en el PMS. Revisá la operación antes de volver a cobrar."
          : null) ||
        (approved && !posted
          ? "Mercado Pago aprobó el pago. Su registro en el PMS está pendiente; no vuelvas a cobrar."
          : row.last_error) ||
        (row.checkout_url && !checkoutUrl
          ? "El enlace anterior necesita revisión de Checkout Pro. Consultá su pago antes de crear otro."
          : null),
      receipts: events.map((e) => ({
        id: e.provider_payment_id,
        status: e.provider_status,
        posting: e.posting_status,
        paymentId: e.payment_id,
        message: e.review_reason,
      })),
    };
  });
}
function validatePreferenceIdentity(link: any, config: any, p: any) {
  if (
    typeof p?.id !== "string" ||
    !/^[\w-]{1,180}$/.test(p.id) ||
    String(p.collector_id) !== config.collector_id ||
    p.external_reference !== link.id ||
    p.expires !== true ||
    new Date(p.expiration_date_to).getTime() !==
      new Date(link.expires_at).getTime() ||
    !Array.isArray(p.items) ||
    p.items.length !== 1 ||
    p.items[0].id !== link.id ||
    p.items[0].currency_id !== "ARS" ||
    p.items[0].quantity !== 1 ||
    paymentCents(p.items[0].unit_price) !== Number(link.amount_cents)
  )
    throw new OnlinePaymentError(
      "La respuesta de Mercado Pago no coincide con el enlace solicitado. Se conserva el intento para revisar.",
    );
}
async function savePreferenceIdentity(link: any, config: any, p: any) {
  validatePreferenceIdentity(link, config, p);
  const rows = await query(
    "UPDATE maran_online_payment_links SET preference_id=$2 WHERE id=$1 AND (preference_id IS NULL OR preference_id=$2) RETURNING id",
    [link.id, p.id],
  );
  if (!rows.length)
    throw new OnlinePaymentError(
      "El enlace ya tiene otra preferencia vinculada. Se conserva para revisar.",
    );
}
async function savePreference(link: any, config: any, p: any) {
  validatePreferenceIdentity(link, config, p);
  let collector: string;
  try {
    collector = await client(config).productionAccount();
  } catch (error) {
    // A preference response already exists: failure of this follow-up GET
    // cannot prove that the preceding POST did not create the preference.
    if (error instanceof OnlinePaymentError && error.status === 422)
      throw new OnlinePaymentError(error.message, 409);
    throw error;
  }
  const checkoutUrl = verifiedCheckoutUrl(p.init_point, p.id);
  if (collector !== config.collector_id)
    throw new OnlinePaymentError(
      "La cuenta receptora no coincide con la configuración guardada.",
    );
  await query(
    "UPDATE maran_online_payment_links SET preference_id=$2,checkout_url=$3,status='ready',last_error=NULL WHERE id=$1 AND (preference_id IS NULL OR preference_id=$2)",
    [link.id, p.id, checkoutUrl],
  );
}
async function recoverPreference(link: any, config: any, evidenceOnly = false) {
  if (link.preference_id || link.status === "failed") return;
  const api = client(config),
    found = await api.call(
      `/checkout/preferences/search?external_reference=${link.id}&limit=20`,
    );
  if (
    !Array.isArray(found.elements) ||
    found.total !== found.elements.length ||
    found.elements.length !== 1
  )
    throw new OnlinePaymentError(
      "El proveedor todavía no confirmó un único enlace. Consultá nuevamente este mismo intento.",
    );
  const id = found.elements[0]?.id;
  if (typeof id !== "string" || !/^[\w-]{1,180}$/.test(id))
    throw new OnlinePaymentError(
      "El proveedor no devolvió una referencia válida.",
    );
  const preference = await api.call(`/checkout/preferences/${id}`);
  if (evidenceOnly) await savePreferenceIdentity(link, config, preference);
  else await savePreference(link, config, preference);
  link.preference_id = id;
}
export async function createPaymentLink(raw: unknown, actor: string) {
  const input = onlineLinkInput.parse(raw),
    cents = paymentCents(input.amount)!;
  const expires = new Date(input.expiresAt).toISOString();
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        reservation: input.reservationId,
        cents,
        expires,
        actor,
      }),
    )
    .digest("hex");
  let link = (
    await query("SELECT * FROM maran_online_payment_links WHERE id=$1", [
      input.id,
    ])
  )[0];
  if (link && link.request_hash !== hash)
    throw new OnlinePaymentError(
      "Este intento pertenece a otros datos. Conservá el intento original para consultarlo.",
    );
  if (link) {
    await recoverPreference(link, await accountConfig(link.config_id));
    return (await readPaymentLinks(input.reservationId)).find(
      (l) => l.id === link.id,
    )!;
  }
  const notCreated = (error: OnlinePaymentError) =>
    Object.assign(error, { notCreated: true });
  if (
    Date.parse(expires) < Date.now() + 60000 ||
    Date.parse(expires) > Date.now() + 30 * 86400000
  )
    throw notCreated(
      new OnlinePaymentError(
        "Elegí un vencimiento entre un minuto y treinta días.",
        400,
      ),
    );
  let reservation;
  try {
    reservation = await reservationForLink(input.reservationId);
  } catch (error) {
    if (error instanceof OnlinePaymentError) throw notCreated(error);
    throw error;
  }
  const config = await active();
  if (!config)
    throw notCreated(
      new OnlinePaymentError(
        "Primero configurá la cuenta de Mercado Pago desde Administración.",
      ),
    );
  try {
    if ((await client(config).productionAccount()) !== config.collector_id)
      throw new OnlinePaymentError(
        "La cuenta receptora no coincide con la configuración guardada.",
      );
  } catch (error) {
    if (error instanceof OnlinePaymentError) throw notCreated(error);
    throw error;
  }
  const rows = await query(
    `INSERT INTO maran_online_payment_links(id,config_id,reservation_id,amount_cents,expires_at,request_hash,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING *`,
    [input.id, config.id, input.reservationId, cents, expires, hash, actor],
  );
  if (!rows.length) return createPaymentLink(input, actor);
  link = rows[0];
  const resultUrl = paymentPublicOrigin + "/api/public/online-payments/result";
  try {
    const p = await client(config).call(
      "/checkout/preferences",
      "POST",
      {
        items: [
          {
            id: link.id,
            title: `Seña ${reservation.reservation_code}`,
            quantity: 1,
            currency_id: "ARS",
            unit_price: Number(amountString(cents)),
          },
        ],
        external_reference: link.id,
        metadata: { maran_link_id: link.id, environment: "production" },
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: expires,
        notification_url: paymentWebhookUrl(config.id),
        back_urls: {
          success: resultUrl,
          pending: resultUrl,
          failure: resultUrl,
        },
      },
      link.id,
    );
    await savePreference(link, config, p);
  } catch (error) {
    // Even a lost response may have created a preference. Never blindly POST again.
    await query(
      "UPDATE maran_online_payment_links SET status=$3,last_error=$2 WHERE id=$1 AND preference_id IS NULL",
      [
        link.id,
        error instanceof OnlinePaymentError
          ? error.message
          : "No se confirmó la creación. Consultá el mismo intento.",
        error instanceof OnlinePaymentError && error.status === 422
          ? "failed"
          : "uncertain",
      ],
    );
  }
  return (await readPaymentLinks(input.reservationId)).find(
    (l) => l.id === link.id,
  )!;
}
const providerId = (id: unknown) =>
  typeof id === "number" && !Number.isSafeInteger(id)
    ? null
    : /^\d{1,30}$/.test(String(id))
      ? String(id)
      : null;
export async function postApprovedReceipt(
  collector: string,
  paymentId: string,
) {
  if (!onlinePaymentsAvailable())
    throw new OnlinePaymentError(
      "Los pagos online no están habilitados en este entorno.",
    );
  const initial = (
    await query(
      "SELECT * FROM maran_online_payment_receipts WHERE collector_id=$1 AND provider_payment_id=$2",
      [collector, paymentId],
    )
  )[0];
  if (
    !initial ||
    initial.payment_id ||
    initial.posting_status !== "pending" ||
    initial.provider_status !== "approved"
  )
    return;
  const initialLink = await linkRow(initial.link_id);
  try {
    await withReservationFinancialLocks([initialLink.reservation_id], () =>
      withDatabaseTransaction(async () => {
        const link = (
          await db.execute(
            sql`SELECT * FROM maran_online_payment_links WHERE id=${initial.link_id} FOR UPDATE`,
          )
        ).rows[0] as any;
        const receipt = (
          await db.execute(
            sql`SELECT * FROM maran_online_payment_receipts WHERE collector_id=${collector} AND provider_payment_id=${paymentId} FOR UPDATE`,
          )
        ).rows[0] as any;
        if (
          receipt.payment_id ||
          receipt.posting_status !== "pending" ||
          receipt.provider_status !== "approved"
        )
          return;
        const another = await db.execute(
          sql`SELECT 1 FROM maran_online_payment_receipts WHERE link_id=${link.id} AND payment_id IS NOT NULL`,
        );
        if (another.rows.length) {
          await db.execute(
            sql`UPDATE maran_online_payment_receipts SET posting_status='review',review_reason='Hay otro pago confirmado para el mismo enlace. Revisar ambos pagos sin volver a cobrar.' WHERE collector_id=${collector} AND provider_payment_id=${paymentId}`,
          );
          return;
        }
        await db.execute(
          sql`SELECT id FROM reservations WHERE id=${link.reservation_id} FOR UPDATE`,
        );
        const reservation = await reservationForLink(link.reservation_id);
        const amount = amountString(Number(link.amount_cents));
        const reference = `MP:${collector}:${paymentId}`;
        const manuallyRegistered = await db.execute(
          sql`SELECT id FROM payments WHERE reference=${reference} AND payment_request_id IS DISTINCT FROM ${link.id}`,
        );
        if (manuallyRegistered.rows.length) {
          await db.execute(
            sql`UPDATE maran_online_payment_receipts SET posting_status='review',review_reason='La referencia de Mercado Pago ya tiene un registro manual. Revisar ese cobro antes de aplicar otro.' WHERE collector_id=${collector} AND provider_payment_id=${paymentId}`,
          );
          return;
        }
        const body = {
          paymentRequestId: link.id,
          reservationId: link.reservation_id,
          amount,
          method: "mercadopago",
          providerPaymentId: paymentId,
        };
        const paymentRequest = parseReservationPaymentRequest(
          body,
          `mercadopago:${collector}`,
        )!;
        const payment = await storage.createReservationPaymentWithLedger({
          paymentRequest,
          expectedReservationStatus: reservation.status,
          payment: {
            reservationId: link.reservation_id,
            amount,
            method: "mercadopago",
            date: new Date(receipt.approved_at).toLocaleDateString("en-CA", {
              timeZone: "America/Argentina/Buenos_Aires",
            }),
            reference,
            notes: `[Mercado Pago] Seña ${reservation.reservation_code}`,
            billingTarget: "guest",
          },
          sourceLabel: `[Mercado Pago] Seña ${reservation.reservation_code}`,
          registeredBy: "Mercado Pago",
          receiptType: "none",
        });
        await db.execute(
          sql`UPDATE maran_online_payment_receipts SET payment_id=${payment.id},posting_status='posted',review_reason=NULL,updated_at=now() WHERE collector_id=${collector} AND provider_payment_id=${paymentId}`,
        );
        await db.execute(
          sql`UPDATE maran_online_payment_links SET reconcile_next_at='infinity',reconcile_leased_until='-infinity',reconcile_claim_id=NULL WHERE id=${link.id}`,
        );
        await db.execute(sql`INSERT INTO audit_logs(id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
        VALUES(${randomUUID()},'Mercado Pago','create','payments','payment',${payment.id},'Anticipo confirmado por Mercado Pago',${JSON.stringify({ linkId: link.id, providerPaymentId: paymentId, collector, amount })},now())`);
      }),
    );
  } catch (error) {
    const message =
      error instanceof OnlinePaymentError
        ? error.message
        : "Pago aprobado. Su registro en el PMS sigue pendiente; no vuelvas a cobrar.";
    await query(
      "UPDATE maran_online_payment_receipts SET review_reason=$3,posting_status=CASE WHEN $4 THEN 'review' ELSE posting_status END WHERE collector_id=$1 AND provider_payment_id=$2 AND payment_id IS NULL",
      [collector, paymentId, message, error instanceof OnlinePaymentError],
    );
  }
}
export async function processProviderPayment(
  configId: string,
  id: string,
  expectedLinkId?: string,
) {
  if (!onlinePaymentsAvailable())
    throw new OnlinePaymentError(
      "Los pagos online no están habilitados en este entorno.",
    );
  const config = await accountConfig(configId),
    api = client(config),
    p = await api.call(`/v1/payments/${id}`);
  if (providerId(p.id) !== id || typeof p.external_reference !== "string")
    throw new OnlinePaymentError(
      "Mercado Pago devolvió un pago con otra identidad.",
    );
  if (expectedLinkId && p.external_reference !== expectedLinkId)
    throw new OnlinePaymentError(
      "Ese pago no corresponde al enlace de esta reserva.",
    );
  const link = (
    await query(
      "SELECT * FROM maran_online_payment_links WHERE id::text=$1 AND config_id=$2",
      [p.external_reference, config.id],
    )
  )[0];
  if (!link) return; // This account can also receive payments outside the PMS.
  let reason: string | null = null;
  if (
    config.environment !== "production" ||
    !(await api.paymentIsProduction(p.live_mode, config.collector_id))
  )
    reason = unverifiedLiveModeReview;
  if (
    String(p.collector_id) !== config.collector_id ||
    p.currency_id !== "ARS" ||
    paymentCents(p.transaction_amount) !== Number(link.amount_cents)
  )
    reason =
      "El importe, la moneda o la cuenta receptora no coincide con el enlace. Requiere revisión.";
  const orderId = providerId(p.order?.id);
  if (!orderId)
    reason =
      "No se pudo vincular el pago con la orden del enlace. Requiere revisión.";
  else {
    let order;
    let preferenceVerified = false;
    try {
      order = await api.call(`/merchant_orders/${orderId}`);
    } catch (error) {
      if (
        !(error instanceof OnlinePaymentError) ||
        error.providerStatus !== 403
      )
        throw error;
      // Some real Checkout Pro accounts cannot read the legacy merchant-order
      // resource. Bind the independently fetched payment to the ORIGINAL saved
      // preference through the server-generated nonce in both metadata objects.
      // A forbidden legacy endpoint alone is never evidence of a valid payment.
      if (
        !link.preference_id ||
        p.order?.type !== "mercadopago" ||
        p.metadata?.maran_link_id !== link.id ||
        p.metadata?.environment !== "production"
      ) {
        reason =
          "No se pudo verificar el vínculo del pago con el enlace original. Requiere revisión.";
      } else {
        const preference = await api.call(
          `/checkout/preferences/${link.preference_id}`,
        );
        try {
          validatePreferenceIdentity(link, config, preference);
          if (
            preference.id !== link.preference_id ||
            preference.metadata?.maran_link_id !== link.id ||
            preference.metadata?.environment !== "production"
          )
            throw new OnlinePaymentError(
              "La preferencia no coincide con el enlace original.",
            );
          preferenceVerified = true;
        } catch (validationError) {
          if (!(validationError instanceof OnlinePaymentError))
            throw validationError;
          reason =
            "Los datos del pago y de la preferencia original no coinciden. Requiere revisión.";
        }
      }
    }
    if (!order && !preferenceVerified)
      reason =
        reason ||
        "No se pudo verificar la orden ni la preferencia original del pago. Requiere revisión.";
    if (order) {
      if (
        !link.preference_id &&
        order.external_reference === link.id &&
        String(order.collector?.id) === config.collector_id &&
        typeof order.preference_id === "string" &&
        /^[\w-]{1,180}$/.test(order.preference_id)
      ) {
        // Financial evidence for an old attempt must remain recoverable even
        // when its original credential no longer enables a new checkout URL.
        await savePreferenceIdentity(
          link,
          config,
          await api.call(`/checkout/preferences/${order.preference_id}`),
        );
        link.preference_id = order.preference_id;
      }
      if (
        order.preference_id !== link.preference_id ||
        order.external_reference !== link.id ||
        String(order.collector?.id) !== config.collector_id ||
        !Array.isArray(order.payments) ||
        !order.payments.some((v: any) => providerId(v.id) === id)
      )
        reason =
          "El pago no corresponde a la orden del enlace. Requiere revisión.";
    }
  }
  const approvedAt =
    typeof p.date_approved === "string" &&
    Number.isFinite(Date.parse(p.date_approved))
      ? p.date_approved
      : null;
  if (
    p.status === "approved" &&
    (!approvedAt ||
      Date.parse(approvedAt) > new Date(link.expires_at).getTime() ||
      Date.parse(approvedAt) < new Date(link.created_at).getTime() - 300000 ||
      Date.parse(approvedAt) > Date.now() + 300000)
  )
    reason =
      "El pago se aprobó después del vencimiento o sin fecha verificable. Requiere revisión.";
  if (
    ["refunded", "charged_back"].includes(p.status) ||
    Number(p.transaction_amount_refunded || 0) > 0
  )
    reason =
      "Mercado Pago informa una devolución o un contracargo. Revisar su tratamiento en el PMS; se conserva el cobro original.";
  const status = [
    "approved",
    "pending",
    "in_process",
    "authorized",
    "rejected",
    "cancelled",
    "refunded",
    "charged_back",
  ].includes(p.status)
    ? p.status
    : "unknown";
  if (status === "unknown")
    reason = "Mercado Pago informó un estado que requiere revisión.";
  const saved = await query(
    `INSERT INTO maran_online_payment_receipts(collector_id,provider_payment_id,link_id,provider_status,amount_cents,currency,approved_at,posting_status,review_reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT(collector_id,provider_payment_id) DO UPDATE SET provider_status=EXCLUDED.provider_status,amount_cents=EXCLUDED.amount_cents,
      currency=EXCLUDED.currency,approved_at=COALESCE(EXCLUDED.approved_at,maran_online_payment_receipts.approved_at),posting_status=CASE
        WHEN EXCLUDED.posting_status='review' THEN 'review'
        ELSE maran_online_payment_receipts.posting_status END,
      review_reason=CASE WHEN EXCLUDED.posting_status='review' THEN EXCLUDED.review_reason
        ELSE maran_online_payment_receipts.review_reason END,updated_at=now()
    WHERE maran_online_payment_receipts.link_id=EXCLUDED.link_id RETURNING link_id`,
    [
      config.collector_id,
      id,
      link.id,
      status,
      paymentCents(p.transaction_amount),
      typeof p.currency_id === "string" ? p.currency_id.slice(0, 8) : null,
      approvedAt,
      reason ? "review" : "pending",
      reason,
    ],
  );
  if (!saved.length) {
    await query(
      "UPDATE maran_online_payment_receipts SET posting_status='review',review_reason='El mismo pago aparece asociado a otro enlace. Revisar su identidad antes de registrar dinero.' WHERE collector_id=$1 AND provider_payment_id=$2",
      [config.collector_id, id],
    );
    return;
  }
  if (!reason && status === "approved")
    await postApprovedReceipt(config.collector_id, id);
}
export async function lookupPaymentForLink(id: string, paymentId: string) {
  const link = await linkRow(id);
  // Verify using the original wallet. An ID from another link cannot credit
  // either reservation through this action.
  await processProviderPayment(link.config_id, paymentId, link.id);
  return (await readPaymentLinks(link.reservation_id)).find(
    (l) => l.id === id,
  )!;
}
export async function refreshPaymentLink(id: string) {
  const link = await linkRow(id),
    config = await accountConfig(link.config_id),
    api = client(config);
  await recoverPreference(link, config, true);
  const result = await api.call(
    `/v1/payments/search?external_reference=${id}&limit=20&sort=date_created&criteria=desc`,
  );
  if (
    !Array.isArray(result.results) ||
    !Number.isSafeInteger(result.paging?.total) ||
    result.paging.total > 20 ||
    result.paging.total !== result.results.length
  )
    throw new OnlinePaymentError(
      "La consulta tiene más pagos de los que podemos verificar en esta vista. Requiere revisión.",
    );
  for (const payment of result.results) {
    const pid = providerId(payment.id);
    if (!pid)
      throw new OnlinePaymentError(
        "El proveedor devolvió una referencia inválida.",
      );
    await processProviderPayment(config.id, pid);
  }
  // Reuse the same preference through GET. Never replace its host by hand or
  // create another preference to repair an unavailable checkout URL. Payment
  // lookup remains tied to the original account and preference.
  if (
    result.results.length === 0 &&
    link.preference_id &&
    (!link.checkout_url ||
      link.checkout_url.startsWith("https://sandbox.mercadopago.com.ar/"))
  ) {
    try {
      await savePreference(
        link,
        config,
        await api.call(`/checkout/preferences/${link.preference_id}`),
      );
    } catch (error) {
      await query(
        "UPDATE maran_online_payment_links SET last_error=$2 WHERE id=$1",
        [
          link.id,
          error instanceof OnlinePaymentError
            ? error.message
            : "No se confirmó el enlace de Checkout Pro. Se conserva la preferencia anterior para consultar su pago.",
        ],
      );
    }
  }
  return (await readPaymentLinks(link.reservation_id)).find(
    (l) => l.id === link.id,
  )!;
}
export async function queuePaymentNotification(configId: string, id: string) {
  await query(
    `INSERT INTO maran_online_payment_notifications(config_id,provider_payment_id) VALUES($1,$2)
    ON CONFLICT(config_id,provider_payment_id) DO UPDATE SET requested=maran_online_payment_notifications.requested+1,next_attempt=now()`,
    [configId, id],
  );
}
export async function consumePaymentNotification() {
  const jobs =
    await query(`UPDATE maran_online_payment_notifications SET leased_until=now()+interval '2 minutes'
    WHERE (config_id,provider_payment_id) IN (SELECT config_id,provider_payment_id FROM maran_online_payment_notifications
      WHERE requested>processed AND leased_until<now() AND next_attempt<=now() ORDER BY next_attempt LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (!jobs.length) return false;
  const job = jobs[0];
  try {
    await processProviderPayment(job.config_id, job.provider_payment_id);
    await query(
      "UPDATE maran_online_payment_notifications SET processed=GREATEST(processed,$3),leased_until='-infinity' WHERE config_id=$1 AND provider_payment_id=$2",
      [job.config_id, job.provider_payment_id, job.requested],
    );
  } catch {
    await query(
      "UPDATE maran_online_payment_notifications SET leased_until='-infinity',next_attempt=now()+interval '1 minute' WHERE config_id=$1 AND provider_payment_id=$2",
      [job.config_id, job.provider_payment_id],
    );
  }
  return true;
}
export async function requeuePendingPaymentReceipts() {
  // Financial reviews remain manual. Only unposted, verified approvals retry.
  const pending =
    await query(`SELECT l.config_id,e.provider_payment_id FROM maran_online_payment_receipts e JOIN maran_online_payment_links l ON l.id=e.link_id
    WHERE e.provider_status='approved' AND e.payment_id IS NULL AND e.posting_status='pending'
    ORDER BY e.updated_at LIMIT 5`);
  for (const row of pending)
    await queuePaymentNotification(row.config_id, row.provider_payment_id);
}

/** A lost first webhook cannot enter the payment-ID queue. Discover payment
 * IDs with one bounded GET, then let the existing queue verify and post them.
 * No preference or payment is created at the provider by this recovery. */
export async function discoverUnnotifiedPayment() {
  if (!onlinePaymentsAvailable()) return false;
  const claim = randomUUID();
  const rows = await query(
    `UPDATE maran_online_payment_links SET reconcile_claim_id=$1,
    reconcile_leased_until=now()+interval '2 minutes'
    WHERE id=(SELECT l.id FROM maran_online_payment_links l
      WHERE l.status IN ('creating','uncertain','ready')
        AND l.reconcile_next_at<=now() AND l.reconcile_leased_until<now()
        AND l.expires_at>=now()-interval '7 days'
        AND NOT EXISTS(SELECT 1 FROM maran_online_payment_receipts e WHERE e.link_id=l.id
          AND (e.payment_id IS NOT NULL OR e.posting_status='review'))
      ORDER BY l.reconcile_next_at,l.created_at,l.id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id,config_id`,
    [claim],
  );
  if (!rows.length) return false;
  const link = rows[0];
  try {
    const api = client(await accountConfig(link.config_id));
    const result = await api.call(
      `/v1/payments/search?external_reference=${link.id}&limit=20&sort=date_created&criteria=desc`,
    );
    if (
      !Array.isArray(result?.results) ||
      !Number.isSafeInteger(result.paging?.total) ||
      result.paging.total < 0 ||
      result.paging.total > 20 ||
      result.paging.total !== result.results.length ||
      result.results.some(
        (p: any) => !providerId(p?.id) || p.external_reference !== link.id,
      ) ||
      new Set(result.results.map((p: any) => providerId(p.id))).size !==
        result.results.length
    )
      throw new OnlinePaymentError(
        "La búsqueda del proveedor necesita revisión.",
      );
    for (const payment of result.results)
      await queuePaymentNotification(link.config_id, providerId(payment.id)!);
    await query(
      `UPDATE maran_online_payment_links SET reconcile_checked_at=now(),reconcile_failures=0,
      reconcile_next_at=now()+interval '5 minutes',reconcile_leased_until='-infinity',reconcile_claim_id=NULL
      WHERE id=$1 AND reconcile_claim_id=$2`,
      [link.id, claim],
    );
  } catch {
    // Failure of one old account must not stop processing other signed jobs.
    // A stale worker cannot release or reschedule a newer worker's lease.
    await query(
      `UPDATE maran_online_payment_links SET reconcile_failures=reconcile_failures+1,
      reconcile_next_at=now()+LEAST(60,power(2,LEAST(reconcile_failures+1,6))) * interval '1 minute',
      reconcile_leased_until='-infinity',reconcile_claim_id=NULL WHERE id=$1 AND reconcile_claim_id=$2`,
      [link.id, claim],
    );
  }
  return true;
}
export function startOnlinePaymentWorker() {
  if (!onlinePaymentsAvailable()) return () => {};
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      // A closed shift or another temporary local failure must not lose an
      // approved payment. Refetch the provider before retrying the posting.
      await requeuePendingPaymentReceipts();
      await discoverUnnotifiedPayment();
      for (let n = 0; n < 5; n++)
        if (!(await consumePaymentNotification())) break;
    } catch {
      /* Readiness or provider failures leave durable jobs for the next pass. */
    } finally {
      busy = false;
    }
  }, 30000);
  timer.unref();
  return () => clearInterval(timer);
}
export async function webhookConfig(id?: string) {
  const config = id ? await accountConfig(id) : await active();
  if (!config)
    throw new OnlinePaymentError(
      "La cuenta de Mercado Pago todavía no está configurada.",
      503,
    );
  return {
    id: config.id,
    secret: decryptPaymentSecret(
      config.signature_encrypted,
      `${config.id}:signature`,
    ),
  };
}
