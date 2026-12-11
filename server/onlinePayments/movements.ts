import { pool } from "../db";
import {
  onlineMovementFilters,
  type OnlinePaymentMovements,
} from "@shared/onlinePaymentMovements";

/** Read only, one row per provider receipt (or per link without any receipt).
 * Paging, totals and summaries share a single PostgreSQL statement snapshot.
 * No wallet credentials, provider requests, queue writes or posting calls. */
export async function readOnlinePaymentMovements(
  raw: unknown,
): Promise<OnlinePaymentMovements> {
  const f = onlineMovementFilters.parse(raw);
  const search = `%${f.search.replace(/[\\%_]/g, "\\$&")}%`;
  const result = await pool.query(
    `
    WITH movements AS (
      SELECT l.id AS "linkId", l.reservation_id AS "reservationId",
        r.reservation_code AS "reservationCode", r.status AS "reservationStatus",
        COALESCE(NULLIF(trim(concat_ws(' ',g.first_name,g.last_name)),''),'Huésped sin ficha') AS "guestName",
        l.created_at AS "createdAt", l.expires_at AS "expiresAt",
        COALESCE(e.approved_at,l.created_at) AS date,
        CASE WHEN l.status='ready' AND l.expires_at<now() THEN 'expired' ELSE l.status END AS "linkStatus",
        (l.amount_cents::numeric/100)::numeric(12,2)::text AS "expectedAmount",
        l.id::text||':'||COALESCE(e.collector_id||':'||e.provider_payment_id,'link') AS "rowId",
        e.provider_payment_id AS "providerPaymentId",
        COALESCE(e.provider_status,'no_payment') AS "providerStatus",
        (e.amount_cents::numeric/100)::numeric(12,2)::text AS "providerAmount",
        e.currency AS "providerCurrency", e.approved_at AS "approvedAt",
        p.id AS "paymentId", p.amount::text AS "registeredAmount",
        CASE WHEN p.status='anulado' THEN 'annulled'
          WHEN e.posting_status='review' THEN 'review'
          WHEN p.id IS NOT NULL THEN 'registered'
          WHEN e.provider_status='approved' AND e.posting_status='pending' THEN 'approved_pending'
          WHEN e.provider_payment_id IS NULL THEN 'no_payment'
          ELSE 'not_registered' END AS registration,
        CASE WHEN p.status='anulado' THEN 'El cobro fue anulado en el PMS. Revisar su tratamiento antes de volver a cobrar.'
          ELSE COALESCE(e.review_reason,l.last_error) END AS message,
        CASE WHEN p.id IS NOT NULL AND p.status<>'anulado' THEN p.amount ELSE 0 END AS registered_amount
      FROM maran_online_payment_links l
      JOIN reservations r ON r.id=l.reservation_id
      LEFT JOIN guests g ON g.id=r.guest_id
      LEFT JOIN maran_online_payment_receipts e ON e.link_id=l.id
      LEFT JOIN payments p ON p.id=e.payment_id
    ), filtered AS (
      SELECT * FROM movements WHERE
        ($1::date IS NULL OR date >= ($1::date::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires'))
        AND ($2::date IS NULL OR date < (($2::date+1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires'))
        AND ($3='' OR "guestName" ILIKE $4 ESCAPE '\\' OR "reservationCode" ILIKE $4 ESCAPE '\\'
          OR "providerPaymentId" ILIKE $4 ESCAPE '\\' OR "linkId"::text ILIKE $4 ESCAPE '\\')
        AND ($5='all' OR "providerStatus"=$5)
        AND ($6='all' OR registration=$6)
    ), page AS (
      SELECT "rowId","linkId","reservationId","reservationCode","reservationStatus","guestName",date,
        "createdAt","expiresAt","linkStatus","expectedAmount","providerPaymentId","providerStatus",
        "providerAmount","providerCurrency","approvedAt",registration,"paymentId","registeredAmount",message
      FROM filtered ORDER BY date DESC,"linkId" DESC,"providerPaymentId" DESC NULLS LAST LIMIT $7 OFFSET $8
    )
    SELECT (SELECT count(*)::integer FROM filtered) AS total,
      COALESCE((SELECT jsonb_agg(page ORDER BY date DESC,"linkId" DESC,"providerPaymentId" DESC NULLS LAST) FROM page),'[]'::jsonb) AS rows,
      (SELECT jsonb_build_object(
        'registeredAmount',COALESCE(sum(registered_amount),0)::text,
        'registeredCount',count(*) FILTER(WHERE "paymentId" IS NOT NULL AND registration<>'annulled'),
        'approvedPending',count(*) FILTER(WHERE registration='approved_pending'),
        'review',count(*) FILTER(WHERE registration IN ('review','annulled')),
        'withoutPayment',count(*) FILTER(WHERE registration='no_payment')
      ) FROM filtered) AS summary
  `,
    [
      f.from ?? null,
      f.to ?? null,
      f.search,
      search,
      f.provider,
      f.registration,
      f.pageSize,
      (f.page - 1) * f.pageSize,
    ],
  );
  return result.rows[0];
}
