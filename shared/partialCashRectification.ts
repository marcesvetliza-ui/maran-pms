import { z } from "zod";
import { getAvailableReservationAdvanceTotal, parseReservationInvoiceRef, reservationPaymentReleasedCents } from "./reservationFolio";

export const realCashMethods = ["efectivo", "tarjeta_debito", "tarjeta_credito", "transferencia", "mercadopago"] as const;
export const tenderRectificationInput = z.object({
  method: z.enum(realCashMethods), reason: z.string().trim().min(5).max(1000), evidenceRef: z.string().trim().min(3).max(500),
}).strict();
export const applyTenderRectificationInput = tenderRectificationInput.extend({ operationId: z.string().uuid(), previewHash: z.string().regex(/^[a-f0-9]{64}$/) });
export const undoTenderRectificationInput = z.object({ operationId: z.string().uuid(), previewHash: z.string().regex(/^[a-f0-9]{64}$/), reason: z.string().trim().min(5).max(1000) }).strict();
export const tenderMethodLabels: Record<string, string> = { efectivo: "Efectivo", tarjeta_credito: "Crédito", tarjeta_debito: "Débito", transferencia: "Transferencia", mercadopago: "Mercado Pago" };
export const amountCents = (value: unknown): number => {
  const n = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(n)) throw new Error("Importe fuera del rango permitido");
  return n;
};
export const amountPesos = (value: number) => (value / 100).toFixed(2);
const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 409 });

/** Partition one explicitly identified, reconciled reapplication. Preserve all
 * document IDs and total coverage; never infer funding from equal amounts. */
export function partitionReappliedReceipt(payment: any, invoice: any, invoices: any[]) {
  const ref = parseReservationInvoiceRef(payment.invoice_ref);
  const intent = invoice.credit_reapplication_intent;
  const original = ref && invoices.find(row => String(row.id) === String(ref.id));
  const cents = amountCents, selected = cents(invoice.monto_total), total = cents(payment.amount);
  const applications = ref?.reapplications;
  const selectedApplications = Array.isArray(applications) ? applications.filter(a => String(a?.invoiceId) === String(invoice.id)) : [];
  if (!ref || !original || !["FA", "FB", "FC", "FT", "FM", "FMB"].includes(original.tipo_comprobante) ||
      !["emitida", "parcial", "anulada"].includes(original.estado) || !intent || intent.status !== "completed" ||
      !intent.operationId || invoice.reconciliation_status !== "conciliada" || cents(intent.invoiceTotal) !== selected ||
      !Array.isArray(intent.payments) || intent.payments.length !== 1 || intent.payments[0].paymentId !== payment.id ||
      cents(intent.payments[0].amount) !== selected || (intent.ordinaryAdvances?.length || 0) ||
      (intent.settlement && (intent.settlement.destination !== "none" || cents(intent.settlement.amount || 0) !== 0)) ||
      !Array.isArray(applications) || selectedApplications.length !== 1 || cents(selectedApplications[0].amount) !== selected ||
      new Set(applications.map(a => String(a?.invoiceId))).size !== applications.length ||
      payment.status !== "active" || payment.group_payment_id || selected <= 0 || total < selected ||
      cents(invoice.monto_acreditado || 0) !== 0 ||
      (invoice.payment_id && invoice.payment_id !== payment.id) ||
      invoices.some(row => row.payment_id === payment.id && ![String(original.id), String(invoice.id)].includes(String(row.id)) && row.estado !== "descartada"))
    throw invalid("La factura necesita una única aplicación de cobro conciliada y sin otras aplicaciones vigentes compartidas.");
  const assertNotes = (document: any) => {
    const notes = invoices.filter(row => String(row.nota_credito_id) === String(document.id) && String(row.tipo_comprobante).startsWith("NC"));
    if (!notes.length || notes.some(row => row.estado !== "emitida" || row.reconciliation_status !== "conciliada") ||
        notes.reduce((n, row) => n + cents(row.monto_total), 0) !== cents(document.monto_acreditado))
      throw invalid("Las notas de crédito de la cadena original requieren conciliación antes de corregir Caja.");
  };
  assertNotes(original);
  const historicalApplications = applications.filter(a => String(a.invoiceId) !== String(invoice.id));
  for (const application of historicalApplications) {
    const document = invoices.find(row => String(row.id) === String(application.invoiceId));
    if (!document || !["FA", "FB", "FC", "FT", "FM", "FMB"].includes(document.tipo_comprobante) || document.estado !== "anulada" ||
        cents(document.monto_acreditado) !== cents(document.monto_total) || cents(application.amount) <= 0 || cents(application.amount) > cents(document.monto_total) ||
        reservationPaymentReleasedCents(ref, document.id, cents(application.amount), 1) !== cents(application.amount))
      throw invalid("El cobro tiene otra factura todavía cubierta o una liberación sin conciliar. No se puede separar automáticamente.");
    assertNotes(document);
  }
  const ratio = original.estado === "anulada" ? 1 : Number(original.monto_acreditado || 0) / Number(original.monto_total);
  const released = reservationPaymentReleasedCents(ref, original.id, total, ratio);
  if (released < selected || released > total ||
      (ref.fundingReleases && (typeof ref.fundingReleases !== "object" || Array.isArray(ref.fundingReleases) ||
        Object.keys(ref.fundingReleases).some(id => id !== String(original.id) && !historicalApplications.some(a => String(a.invoiceId) === id)))))
    throw invalid("El crédito liberado no permite separar esta factura de forma unívoca.");
  const selectedRef = { ...ref, fundingReleases: { ...ref.fundingReleases, [String(original.id)]: selected,
    ...Object.fromEntries(historicalApplications.map(a => [String(a.invoiceId), cents(a.amount)])) } };
  const remainingRef: Record<string, any> = { ...ref, reapplications: [], fundingReleases: { [String(original.id)]: released - selected } };
  delete remainingRef.cashRectificationOperationId;
  const remainder = total - selected;
  const before = getAvailableReservationAdvanceTotal([payment], invoices);
  const after = getAvailableReservationAdvanceTotal([
    { ...payment, amount: amountPesos(selected), invoice_ref: JSON.stringify(selectedRef) },
    ...(remainder ? [{ ...payment, id: "partition-preview", amount: amountPesos(remainder), invoice_ref: JSON.stringify(remainingRef) }] : []),
  ], invoices);
  if (cents(before) !== cents(after)) throw invalid("El desglose cambiaría el crédito disponible. Requiere conciliación.");
  return { selected, remainder, total, selectedRef, remainingRef, availableAdvance: before };
}
