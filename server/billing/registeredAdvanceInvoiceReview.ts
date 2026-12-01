import type { Express } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { requireAuth, requirePermission } from "../auth";
import { normalizeToSpanishPaymentMethod } from "../payment-method";
import { explainArcaRejection } from "@shared/arcaRejection";
import type { RegisteredAdvanceInvoiceReview } from "@shared/registeredAdvanceInvoice";

/** Read-only, payment-scoped status. Never authorizes or releases a fiscal claim. */
export async function registeredAdvanceInvoiceReview(
  reservationId: string,
  paymentId: string,
  database: Pick<typeof db, "execute"> = db,
): Promise<RegisteredAdvanceInvoiceReview> {
  const payment = (
    await database.execute(sql`SELECT id,reservation_id,status,amount,method,invoice_ref
    FROM payments WHERE id=${paymentId} AND reservation_id=${reservationId}`)
  ).rows[0] as any;
  if (!payment)
    throw Object.assign(new Error("El anticipo no pertenece a esta reserva."), {
      statusCode: 404,
    });
  const invoice = (
    await database.execute(sql`SELECT id,reserva_id,payment_id,estado,cae,modo_ficticio,monto_total,
    cash_forma_pago,tipo_comprobante,punto_venta,numero,reconciliation_error,fiscal_identity
    FROM sales_invoices WHERE payment_id=${paymentId} ORDER BY created_at DESC,id DESC LIMIT 1`)
  ).rows[0] as any;
  const operation = (
    await database.execute(sql`SELECT operation_id,invoice_id,stage,request_snapshot,fiscal_identity
    FROM billing_operations WHERE owner_type='reservation' AND owner_id=${reservationId}
    AND request_snapshot->>'paymentId'=${paymentId} ORDER BY created_at DESC,operation_id DESC LIMIT 1`)
  ).rows[0] as any;
  const archived =
    operation?.stage === "corrected"
      ? operation.request_snapshot?.discardedDraft
      : null;
  const rejection = explainArcaRejection(
    invoice?.reconciliation_error ?? archived?.reconciliation_error,
    invoice?.fiscal_identity?.environment ??
      operation?.fiscal_identity?.environment,
  );
  const base = {
    reservationId,
    paymentId,
    operationId: operation?.operation_id ?? null,
    canVerifyRejection: false,
    rejection,
  };
  const review = (message: string): RegisteredAdvanceInvoiceReview => ({
    ...base,
    state: "review",
    message,
  });
  if (payment.status === "anulado")
    return review("El anticipo fue anulado. Actualizá el folio.");
  if (!invoice)
    return payment.invoice_ref
      ? review(
          "El anticipo conserva un vínculo fiscal anterior. Revisá ese comprobante antes de emitir otro.",
        )
      : { ...base, state: "ready" };
  if (invoice.reserva_id !== reservationId)
    return review(
      "El vínculo fiscal del anticipo requiere conciliación. Se conserva el pago.",
    );
  const amount = Math.round(Number(payment.amount) * 100);
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    amount !== Math.round(Number(invoice.monto_total) * 100) ||
    normalizeToSpanishPaymentMethod(payment.method) !==
      normalizeToSpanishPaymentMethod(invoice.cash_forma_pago)
  )
    return review(
      "El importe o la forma de pago cambió desde el intento original. Se conservan el anticipo y el comprobante para revisión.",
    );
  if (invoice.estado === "emitida" && (invoice.cae || invoice.modo_ficticio))
    return {
      ...base,
      state: "issued",
      invoice: {
        id: Number(invoice.id),
        tipo_comprobante: invoice.tipo_comprobante,
        punto_venta: Number(invoice.punto_venta),
        numero: Number(invoice.numero),
        cae: invoice.cae,
      },
    };
  const owns =
    operation?.invoice_id === invoice.id &&
    operation?.request_snapshot?.paymentId === paymentId &&
    operation?.request_snapshot?.reservaId === reservationId;
  if (
    owns &&
    operation.stage === "rejected" &&
    invoice.estado === "autorizacion_pendiente" &&
    !invoice.cae &&
    !invoice.modo_ficticio
  )
    return { ...base, state: "rejected", canVerifyRejection: true };
  return {
    ...base,
    state: "pending",
    message:
      "El anticipo tiene una autorización en curso o un resultado fiscal sin confirmar. Se conserva el intento para evitar duplicar la factura.",
  };
}

export function registerAdvanceInvoiceReviewRoute(app: Express) {
  app.get(
    "/api/reservations/:id/payments/:paymentId/invoice-review",
    requireAuth,
    requirePermission("sidebar:/reservations"),
    async (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      try {
        res.json(
          await registeredAdvanceInvoiceReview(
            req.params.id,
            req.params.paymentId,
          ),
        );
      } catch (error: any) {
        res.status(error?.statusCode || 503).json({
          error: error?.statusCode
            ? error.message
            : "No se pudo verificar el anticipo. No se modificó su operación.",
        });
      }
    },
  );
}
