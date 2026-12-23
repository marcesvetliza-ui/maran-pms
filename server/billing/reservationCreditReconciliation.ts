import { assertReservationInvoiceRecoverable } from "./reservationRecoveryState";
import { checkoutDiscountFromInvoice } from "@shared/checkoutDiscount";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { getAvailableReservationAdvancePayments, parseReservationInvoiceRef } from "@shared/reservationFolio";
import { applyTourismVatWaiver } from './tourismVat';

export type ReservationCreditAllocation = {
  paymentId: string;
  amount: number;
};

export type ReservationCreditIntent = {
  operationId: string;
  invoiceTotal: number;
  payments: ReservationCreditAllocation[];
  ordinaryAdvances?: ReservationCreditAllocation[];
  status: "pending" | "completed";
  [key: string]: unknown;
};

type Transaction = any;

function money(value: unknown): number {
  return Number(Number(value).toFixed(2));
}

export function findUniqueWholeAdvanceAllocation<T extends { amount?: unknown }>(
  advances: T[],
  requiredAmount: number,
  maxCandidates = 20,
): T[] | null {
  if (advances.length > maxCandidates) throw new Error("Demasiados anticipos para una asignación automática segura");
  const target = Math.round(requiredAmount * 100);
  const matches: T[][] = [];
  for (let mask = 0; mask < (1 << advances.length) && matches.length < 2; mask++) {
    const selected = advances.filter((_row, index) => mask & (1 << index));
    const cents = selected.reduce((sum, row) => sum + Math.round(Number(row.amount || 0) * 100), 0);
    if (cents === target) matches.push(selected);
  }
  if (matches.length > 1) throw new Error("La asignación de anticipos es ambigua");
  return matches.length === 1 ? matches[0] : null;
}

const NUMERIC_SNAPSHOT_FIELDS = new Set([
  "amount", "invoiceTotal", "cantidad", "precioUnitario", "subtotalNeto", "subtotal",
]);

export function normalizeCreditSnapshot(value: any, field = ""): any {
  if (Array.isArray(value)) {
    const normalized = value.map((entry) => normalizeCreditSnapshot(entry, field));
    if (normalized.every((row) => row && typeof row === "object" && "paymentId" in row)) {
      return normalized.sort((a, b) => String(a.paymentId).localeCompare(String(b.paymentId)));
    }
    if (field === "sourceChargeIds") return normalized.sort();
    return normalized;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).filter((key) =>
        key !== "status" && key !== "operationId" && key !== "error" &&
        !(key === "ordinaryAdvanceAmount" && money(value[key]) === 0)
      ).sort()
        .map((key) => [key, normalizeCreditSnapshot(value[key], key)]),
    );
  }
  if (typeof value === "number" || (NUMERIC_SNAPSHOT_FIELDS.has(field) && value !== "")) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? money(numeric) : value;
  }
  return value;
}

export function equalCreditSnapshots(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeCreditSnapshot(left)) === JSON.stringify(normalizeCreditSnapshot(right));
}

export function getUncoveredReservationSettlement(
  invoiceTotal: unknown,
  allocations: Array<{ amount?: unknown }> = [],
): number {
  const total = Number(invoiceTotal);
  const applied = allocations.reduce((sum, row) => sum + (Number(row?.amount) || 0), 0);
  return Number(Math.max(0, (Number.isFinite(total) ? total : 0) - applied).toFixed(2));
}

function invoiceIdsForPayment(payment: any): number[] {
  const ref = parseReservationInvoiceRef(payment.invoice_ref);
  if (!ref) return [];
  return [ref.id, ...(Array.isArray(ref.reapplications) ? ref.reapplications.map((row: any) => row?.invoiceId) : [])]
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
}

function originalInvoiceIdForPayment(payment: any): number | null {
  const id = Number(parseReservationInvoiceRef(payment.invoice_ref)?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Builds the invoice draft hook which takes the durable credit hold. All
 * availability checks and the insert commit (or roll back) as one operation.
 */
export function prepareReservationCreditIntent(
  reservationId: string,
  intent: ReservationCreditIntent,
) {
  return async (tx: Transaction, draft: any): Promise<void> => {
    const allocations = intent.payments
      .map((row) => ({ paymentId: String(row.paymentId), amount: money(row.amount) }))
      .sort((a, b) => a.paymentId.localeCompare(b.paymentId));
    const ordinaryAllocations = (intent.ordinaryAdvances || [])
      .map((row) => ({ paymentId: String(row.paymentId), amount: money(row.amount) }))
      .sort((a, b) => a.paymentId.localeCompare(b.paymentId));
    if (ordinaryAllocations.some(row => !row.paymentId || row.amount <= 0) ||
        new Set(ordinaryAllocations.map(row => row.paymentId)).size !== ordinaryAllocations.length) {
      throw new Error("Selección de anticipos ordinarios inválida");
    }
    const settlement = intent.settlement as { destination?: unknown; amount?: unknown } | undefined;
    const hasSettlementWork = !!settlement &&
      settlement.destination !== "none" &&
      money(settlement.amount) > 0;
    if ((!allocations.length && !ordinaryAllocations.length && !hasSettlementWork) ||
        allocations.some((row) => !row.paymentId || !Number.isFinite(row.amount) || row.amount <= 0) ||
        new Set(allocations.map((row) => row.paymentId)).size !== allocations.length) {
      throw new Error("Selección de crédito inválida");
    }
    const draftTotal = money(draft.montoTotal);
    const aggregate = money([...allocations, ...ordinaryAllocations].reduce((sum, row) => sum + row.amount, 0));
    if (!Number.isFinite(draftTotal) || aggregate > draftTotal) {
      throw new Error("El crédito supera el total persistido de la factura");
    }

    const locked: any[] = [];
    for (const allocation of allocations) {
      const result = await tx.execute(sql`
        SELECT id, reservation_id, method, status, amount, invoice_ref, invoice_link_failed
        FROM payments WHERE id = ${allocation.paymentId} FOR UPDATE
      `);
      const payment = result.rows[0] as any;
      if (!payment || String(payment.reservation_id) !== reservationId ||
          payment.status !== "active" || payment.invoice_link_failed ||
          ["cuenta_corriente", "current_account"].includes(String(payment.method))) {
        throw new Error("El crédito no pertenece a la reserva o no está disponible");
      }
      if (!originalInvoiceIdForPayment(payment)) {
        throw new Error("El pago no conserva una factura original válida con crédito liberado");
      }
      locked.push(payment);
    }
    for (const allocation of ordinaryAllocations) {
      const result = await tx.execute(sql`SELECT * FROM payments WHERE id = ${allocation.paymentId} FOR UPDATE`);
      const payment = result.rows[0] as any;
      if (!payment || String(payment.reservation_id) !== reservationId ||
          ![null, "active"].includes(payment.status) || payment.invoice_ref ||
          money(payment.amount) !== allocation.amount) {
        throw new Error("Un anticipo ordinario ya no está disponible");
      }
      const held = await tx.execute(sql`
        SELECT 1 FROM sales_invoices
        WHERE reserva_id = ${reservationId}
          AND estado IN ('autorizacion_pendiente','emitida')
          AND reconciliation_status IN ('pendiente','error','requiere_revision')
          AND credit_reapplication_intent->>'operationId' <> ${intent.operationId}
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(credit_reapplication_intent->'ordinaryAdvances','[]'::jsonb)) a
            WHERE a->>'paymentId' = ${allocation.paymentId}
          )
        LIMIT 1
      `);
      if (held.rows.length) throw new Error("Un anticipo ordinario ya está reservado por otra factura");
    }

    const unresolved = await tx.execute(sql`
      SELECT credit_reapplication_intent
      FROM sales_invoices
      WHERE reserva_id = ${reservationId}
        AND estado IN ('autorizacion_pendiente', 'emitida')
        AND reconciliation_status IN ('pendiente', 'error', 'requiere_revision')
        AND credit_reapplication_intent IS NOT NULL
        AND credit_reapplication_intent->>'operationId' <> ${intent.operationId}
      FOR UPDATE
    `);
    const sourceIds = [...new Set(locked.flatMap(invoiceIdsForPayment))];
    // Un JS array interpolado directo en `sql` no se serializa como literal de
    // array de Postgres (falla con "malformed array literal"/"cannot cast type
    // record" según el tamaño) — hay que unirlo como lista IN(...).
    const sources = sourceIds.length
      ? await tx.execute(sql`
          SELECT id, reserva_id, tipo_comprobante, punto_venta, numero, monto_total, monto_acreditado, estado
          FROM sales_invoices WHERE id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}) ORDER BY id FOR UPDATE
        `)
      : { rows: [] };

    for (let index = 0; index < allocations.length; index++) {
      const allocation = allocations[index];
      const originalId = originalInvoiceIdForPayment(locked[index]);
      const original = (sources.rows as any[]).find((row) => Number(row.id) === originalId);
      if (!original || String(original.reserva_id) !== reservationId ||
          !["FA", "FB", "FC", "FT", "FM", "FMB"].includes(String(original.tipo_comprobante)) ||
          !(original.estado === "anulada" || Number(original.monto_acreditado) > 0)) {
        throw new Error("El pago no referencia una factura de venta acreditada de la reserva");
      }
      const authoritative = getAvailableReservationAdvancePayments([locked[index]], sources.rows as any[])[0]
        ?.availableAdvanceAmount || 0;
      const held = (unresolved.rows as any[]).reduce((sum, row) => {
        const match = row.credit_reapplication_intent?.payments?.find(
          (candidate: any) => String(candidate?.paymentId) === allocation.paymentId,
        );
        return sum + (Number(match?.amount) || 0);
      }, 0);
      if (allocation.amount > money(Math.max(0, authoritative - held))) {
        throw new Error("El crédito solicitado supera el saldo disponible");
      }
    }

    draft.creditReapplicationIntent = { ...intent, payments: allocations, invoiceTotal: draftTotal, status: "pending" };
  };
}

/** Reconciles only the immutable intent already held by the persisted draft. */
export async function reconcileReservationCreditInvoice(invoiceId: number): Promise<any> {
  try {
    return await db.transaction(async (tx) => {
      const invoiceResult = await tx.execute(sql`
        SELECT * FROM sales_invoices WHERE id = ${invoiceId} FOR UPDATE
      `);
      const invoice = invoiceResult.rows[0] as any;
      const intent = invoice?.credit_reapplication_intent as ReservationCreditIntent | undefined;
      if (!invoice || !intent || !Array.isArray(intent.payments)) {
        throw new Error("La factura no tiene un intento de crédito recuperable");
      }
      assertReservationInvoiceRecoverable(invoice);
      await applyTourismVatWaiver(invoice, invoice.operador, tx);
      if (intent.status === "completed" && invoice.reconciliation_status === "conciliada") return invoice;
      if (money(intent.invoiceTotal) !== money(invoice.monto_total)) {
        throw new Error("El total emitido no coincide con el intento de crédito");
      }
      const allocations = intent.payments
        .map((row) => ({ paymentId: String(row.paymentId), amount: money(row.amount) }))
        .sort((a, b) => a.paymentId.localeCompare(b.paymentId));
      const lockedPayments: any[] = [];
      for (const allocation of allocations) {
        const result = await tx.execute(sql`SELECT * FROM payments WHERE id = ${allocation.paymentId} FOR UPDATE`);
        const payment = result.rows[0] as any;
        if (!payment || String(payment.reservation_id) !== String(invoice.reserva_id) ||
            payment.status !== "active" || payment.invoice_link_failed ||
            ["cuenta_corriente", "current_account"].includes(String(payment.method))) {
          throw new Error("Un pago del intento ya no está disponible");
        }
        lockedPayments.push(payment);
      }
      const ordinaryAllocations = (intent.ordinaryAdvances || [])
        .map(row => ({ paymentId: String(row.paymentId), amount: money(row.amount) }))
        .sort((a, b) => a.paymentId.localeCompare(b.paymentId));
      if (money([...allocations, ...ordinaryAllocations].reduce((sum, row) => sum + row.amount, 0)) >
          money(invoice.monto_total)) {
        throw new Error("Las aplicaciones conciliadas superan el total emitido");
      }
      for (const allocation of ordinaryAllocations) {
        const result = await tx.execute(sql`SELECT * FROM payments WHERE id = ${allocation.paymentId} FOR UPDATE`);
        const payment = result.rows[0] as any;
        const existingRef = parseReservationInvoiceRef(payment?.invoice_ref);
        if (!payment || String(payment.reservation_id) !== String(invoice.reserva_id) ||
            ![null, "active"].includes(payment.status) ||
            money(payment.amount) !== allocation.amount ||
            (existingRef && Number(existingRef.id) !== invoiceId)) {
          throw new Error("Un anticipo ordinario reservado ya no está disponible");
        }
        if (!existingRef) {
          await tx.execute(sql`
            UPDATE payments
            SET invoice_ref = ${JSON.stringify({
              id: invoiceId,
              tipoComprobante: invoice.tipo_comprobante,
              puntoVenta: invoice.punto_venta,
              numero: invoice.numero,
              total: invoice.monto_total,
            })}, invoice_link_failed = false
            WHERE id = ${allocation.paymentId}
          `);
        }
      }
      const sourceIds = [...new Set(lockedPayments.flatMap(invoiceIdsForPayment))];
      const sourceRows = sourceIds.length
        ? await tx.execute(sql`
            SELECT id, tipo_comprobante, punto_venta, numero, monto_total, monto_acreditado, estado
            FROM sales_invoices WHERE id IN (${sql.join(sourceIds.map((id) => sql`${id}`), sql`, `)}) ORDER BY id FOR UPDATE
          `)
        : { rows: [] };
      for (let index = 0; index < allocations.length; index++) {
        const allocation = allocations[index];
        const payment = lockedPayments[index];
        const ref = parseReservationInvoiceRef(payment.invoice_ref);
        if (!ref) throw new Error("Un pago no conserva su comprobante de origen");
        const existing = (Array.isArray(ref.reapplications) ? ref.reapplications : [])
          .find((row: any) => Number(row?.invoiceId) === invoiceId);
        if (existing) {
          if (money(existing.amount) !== allocation.amount) {
            throw new Error("La reaplicación existente tiene un importe distinto");
          }
          continue;
        }
        const available = getAvailableReservationAdvancePayments([payment], sourceRows.rows as any[])[0]
          ?.availableAdvanceAmount || 0;
        if (allocation.amount > money(available)) {
          throw new Error("El crédito del intento supera el saldo disponible");
        }
        const entry = {
          invoiceId,
          tipoComprobante: invoice.tipo_comprobante,
          amount: allocation.amount,
        };
        await tx.execute(sql`
          UPDATE payments
          SET invoice_ref = jsonb_set(
            invoice_ref::jsonb, '{reapplications}',
            COALESCE(invoice_ref::jsonb->'reapplications', '[]'::jsonb) || ${JSON.stringify(entry)}::jsonb
          )::text
          WHERE id = ${allocation.paymentId}
        `);
      }
      const discount = checkoutDiscountFromInvoice(invoice);
      if (discount) {
        if (!invoice.folio_id || discount.amount <= 0 || !Number.isFinite(discount.amount)) throw new Error("El descuento no tiene un folio válido");
        const folio = await tx.execute(sql`SELECT id FROM folios WHERE id = ${String(invoice.folio_id)} AND entity_type = 'reservation' AND entity_id = ${String(invoice.reserva_id)} FOR UPDATE`);
        if (folio.rows.length !== 1) throw new Error("El folio del descuento no pertenece a la reserva");
        // Invoice row lock plus deterministic keys makes recovery exactly once.
        const chargeId = `checkout-discount:${invoiceId}`;
        const description = `Descuento en prefactura: ${discount.reason} [descuento:${invoiceId}]`;
        await tx.execute(sql`INSERT INTO charges (id, reservation_id, description, amount, date, category, status)
          VALUES (${chargeId}, ${String(invoice.reserva_id)}, ${description}, ${(-discount.amount).toFixed(2)}, CURRENT_DATE, 'adjustment', 'active')
          ON CONFLICT (id) DO NOTHING`);
        await tx.execute(sql`INSERT INTO folio_movements (id, folio_id, type, amount, description, source_type, source_id, registered_by)
          VALUES (${chargeId}, ${String(invoice.folio_id)}, 'discount', ${discount.amount.toFixed(2)}, ${description}, 'checkout_discount', ${String(invoiceId)}, ${invoice.operador || null})
          ON CONFLICT (id) DO NOTHING`);
        await tx.execute(sql`UPDATE folios SET
          total_charges = (SELECT COALESCE(SUM(amount::numeric) FILTER (WHERE type IN ('charge','transfer_in')),0) FROM folio_movements WHERE folio_id = ${String(invoice.folio_id)}),
          total_payments = (SELECT COALESCE(SUM(amount::numeric) FILTER (WHERE type IN ('payment','advance','discount','transfer_out','void')),0) FROM folio_movements WHERE folio_id = ${String(invoice.folio_id)}),
          balance = (SELECT COALESCE(SUM(CASE WHEN type IN ('charge','transfer_in') THEN amount::numeric WHEN type IN ('payment','advance','discount','transfer_out','void') THEN -amount::numeric ELSE 0 END),0) FROM folio_movements WHERE folio_id = ${String(invoice.folio_id)})
          WHERE id = ${String(invoice.folio_id)}`);
      }
      const completed = { ...intent, payments: allocations, status: "completed" };
      const updated = await tx.execute(sql`
        UPDATE sales_invoices
        SET reconciliation_status = 'conciliada', reconciliation_error = NULL,
            reconciliation_updated_at = now(), credit_reapplication_intent = ${JSON.stringify(completed)}::jsonb
        WHERE id = ${invoiceId}
        RETURNING *
      `);
      return updated.rows[0];
    });
  } catch (error: any) {
    await db.execute(sql`
      UPDATE sales_invoices
      SET reconciliation_status = 'pendiente',
          reconciliation_error = ${String(error?.message || error)},
          reconciliation_updated_at = now()
      WHERE id = ${invoiceId}
    `).catch(() => undefined);
    throw error;
  }
}

export async function assertPaymentHasNoUnresolvedCreditHold(paymentId: string): Promise<void> {
  const held = await db.execute(sql`
    SELECT 1 FROM sales_invoices
    WHERE estado IN ('autorizacion_pendiente', 'emitida')
      AND reconciliation_status IN ('pendiente', 'error', 'requiere_revision')
      AND credit_reapplication_intent IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          COALESCE(credit_reapplication_intent->'payments','[]'::jsonb) ||
          COALESCE(credit_reapplication_intent->'ordinaryAdvances','[]'::jsonb)
        ) allocation
        WHERE allocation->>'paymentId' = ${paymentId}
      )
    LIMIT 1
  `);
  if (held.rows.length) {
    const error: any = new Error("El pago participa en una factura con reaplicación de crédito pendiente");
    error.statusCode = 409;
    throw error;
  }
}
