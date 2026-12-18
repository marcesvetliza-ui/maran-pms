import { sql } from "drizzle-orm";
import { db } from "../db";
import { parseReservationInvoiceRef } from "@shared/reservationFolio";
import { canonicalInvoiceReference } from "./invoiceLinkIntegrity";

type Payment = { invoiceRef?: unknown; invoice_ref?: unknown; invoiceLinkFailed?: boolean | null };
type Executor = { execute: (query: any) => Promise<{ rows: any[] }> };

/** Read-only hydration of legacy ID-only links. Never infer by room, amount or name. */
export async function hydrateReservationPaymentInvoiceReferences<T extends Payment>(
  reservationId: string, payments: T[], executor: Executor = db,
): Promise<(T & Payment)[]> {
  const refs = payments.map(payment => parseReservationInvoiceRef(payment.invoiceRef ?? payment.invoice_ref));
  const ids = [...new Set(refs.map(ref => Number(ref?.id)).filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647))];
  const invoices = ids.length ? (await executor.execute(sql`
    SELECT id, reserva_id, tipo_comprobante, punto_venta, numero, estado,
           cae, cae_fecha_vto, monto_total, monto_acreditado
    FROM sales_invoices
    WHERE reserva_id = ${reservationId}
      AND id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})
      AND tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion')
      AND estado IN ('emitida','parcial','anulada','autorizacion_pendiente')
  `)).rows : [];
  const byId = new Map(invoices.map(invoice => [Number(invoice.id), invoice]));
  return payments.map((payment, index) => {
    const raw = payment.invoiceRef ?? payment.invoice_ref;
    if (!raw) return payment;
    const ref = refs[index];
    const invoice = byId.get(Number(ref?.id));
    if (!invoice || String(invoice.reserva_id) !== reservationId) {
      return { ...payment, invoiceLinkFailed: true };
    }
    const canonical = canonicalInvoiceReference(invoice);
    return {
      ...payment,
      invoiceRef: JSON.stringify({ ...ref, ...canonical }),
      invoiceDisplay: { ...canonical, montoAcreditado: invoice.monto_acreditado },
      ...(invoice.estado === "autorizacion_pendiente" ? { pendingAuthorization: canonical } : {}),
    };
  });
}
