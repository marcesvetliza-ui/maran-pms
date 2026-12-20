import { describe, it, expect } from "vitest";
import { partitionReappliedReceipt } from "../../shared/partialCashRectification";
import { getAvailableReservationAdvanceTotal } from "../../shared/reservationFolio";
import { classifyCashDocument } from "../../shared/cash-document-classification";

function fixture() {
  const original = { id: 1, tipo_comprobante: "FB", monto_total: "355656.00", monto_acreditado: "49000.00", estado: "parcial" };
  const note = { id: 2, tipo_comprobante: "NCB", nota_credito_id: 1, monto_total: "49000.00", estado: "emitida", reconciliation_status: "conciliada" };
  const invoice = { id: 3, tipo_comprobante: "FB", monto_total: "49000.00", monto_acreditado: "0", estado: "emitida", reconciliation_status: "conciliada",
    credit_reapplication_intent: { operationId: "test", invoiceTotal: 49000, status: "completed", payments: [{ paymentId: "p", amount: 49000 }], ordinaryAdvances: [], settlement: { destination: "none", amount: 0 } } };
  const payment = { id: "p", amount: "355656.00", status: "active", method: "tarjeta_credito", invoice_ref: JSON.stringify({ id: 1, reapplications: [{ invoiceId: 3, amount: 49000 }], fundingReleases: { "1": 4900000 } }) };
  return { original, note, invoice, payment, invoices: [original, note, invoice] };
}
describe("partitioning an existing receipt without creating funds", () => {
  it("keeps the partially credited original fiscal document classified as issued", () => {
    expect(classifyCashDocument({ sourceType: "reservation" }, [{ id: 1, type: "FB", pointOfSale: 5, number: 907, status: "parcial" }], true))
      .toMatchObject({ documentClass: "fiscal", documentReference: "Factura B 0005-00000907" });
    expect(classifyCashDocument({ sourceType: "reservation" }, [{ id: 1, type: "FB", pointOfSale: 5, number: 907, status: "autorizacion_pendiente" }], true)).toMatchObject({ documentClass: "pending" });
  });
  it("preserves the original invoice and replacement IDs, net funding and free credit", () => {
    const f = fixture(), before = structuredClone(f), p = partitionReappliedReceipt(f.payment, f.invoice, f.invoices);
    expect(p).toMatchObject({ selected: 4900000, remainder: 30665600, total: 35565600 });
    expect(p.selectedRef).toMatchObject({ id: 1, reapplications: [{ invoiceId: 3, amount: 49000 }], fundingReleases: { "1": 4900000 } });
    expect(p.remainingRef).toMatchObject({ id: 1, reapplications: [], fundingReleases: { "1": 0 } });
    expect(f).toEqual(before);
    const pieces = [{ ...f.payment, amount: "49000.00", invoice_ref: JSON.stringify(p.selectedRef) }, { ...f.payment, id: "rest", amount: "306656.00", invoice_ref: JSON.stringify(p.remainingRef) }];
    expect(getAvailableReservationAdvanceTotal(pieces, f.invoices)).toBe(getAvailableReservationAdvanceTotal([f.payment], f.invoices));
  });
  it("also preserves unapplied credit after a full NC", () => {
    const f = fixture(); f.original.estado = "anulada"; f.original.monto_acreditado = "355656.00"; f.note.monto_total = "355656.00";
    const ref = JSON.parse(f.payment.invoice_ref); ref.fundingReleases["1"] = 35565600; f.payment.invoice_ref = JSON.stringify(ref);
    const p = partitionReappliedReceipt(f.payment, f.invoice, f.invoices);
    expect(p.availableAdvance).toBe(306656); expect(p.remainingRef.fundingReleases["1"]).toBe(30665600);
  });
  it("retains an earlier fully credited reapplication without counting it as active coverage", () => {
    const f = fixture();
    const historical = { id: 9, tipo_comprobante: "FB", monto_total: "49000.00", monto_acreditado: "49000.00", estado: "anulada" };
    const historicalNote = { ...f.note, id: 10, nota_credito_id: 9 };
    const invoices = [...f.invoices, historical, historicalNote];
    const ref = JSON.parse(f.payment.invoice_ref); ref.reapplications.unshift({ invoiceId: 9, amount: 49000 }); ref.fundingReleases["9"] = 4900000;
    f.payment.invoice_ref = JSON.stringify(ref);
    const p = partitionReappliedReceipt(f.payment, f.invoice, invoices);
    expect(p.selectedRef.reapplications).toEqual(ref.reapplications);
    expect(p.selectedRef.fundingReleases).toEqual({ "1": 4900000, "9": 4900000 });
    expect(p.remainingRef).toMatchObject({ reapplications: [], fundingReleases: { "1": 0 } });
    expect(p.availableAdvance).toBe(0);
    historical.estado = "parcial"; expect(() => partitionReappliedReceipt(f.payment, f.invoice, invoices)).toThrow("otra factura");
  });
  it.each(["wrong-payment", "unreconciled-note", "partial-application", "shared", "pending", "settlement", "missing-release"])("rejects unsafe partition: %s", kind => {
    const f = fixture();
    if (kind === "wrong-payment") f.invoice.credit_reapplication_intent.payments[0].paymentId = "other";
    if (kind === "unreconciled-note") f.note.reconciliation_status = "pendiente";
    if (kind === "partial-application") f.invoice.credit_reapplication_intent.payments[0].amount = 1;
    if (kind === "pending") f.invoice.credit_reapplication_intent.status = "pending";
    if (kind === "settlement") f.invoice.credit_reapplication_intent.settlement.destination = "cash";
    if (kind === "shared") { const ref = JSON.parse(f.payment.invoice_ref); ref.reapplications.push({ invoiceId: 9, amount: 1 }); f.payment.invoice_ref = JSON.stringify(ref); }
    if (kind === "missing-release") { const ref = JSON.parse(f.payment.invoice_ref); ref.fundingReleases["1"] = 1; f.payment.invoice_ref = JSON.stringify(ref); }
    expect(() => partitionReappliedReceipt(f.payment, f.invoice, f.invoices)).toThrow();
  });
});
