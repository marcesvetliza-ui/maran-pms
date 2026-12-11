import { describe, it, expect } from "vitest";
import {
  closedReservationReissueInvoiceId,
  validCorrectionPaymentChoice,
} from "./closedCorrectionPayment";
const credited = (id: number, parent?: number) => ({
  id,
  tipo_comprobante: "FA",
  estado: "anulada",
  monto_total: "399000.00",
  monto_acreditado: "399000.00",
  credit_reapplication_intent: parent
    ? { correctionOriginalInvoiceId: parent }
    : null,
});
describe("closed invoice correction choice and continuation", () => {
  it("opens the latest credited replacement after two NCs instead of its consumed ancestor", () =>
    expect(
      closedReservationReissueInvoiceId([credited(1), credited(3, 1)]),
    ).toBe(3));
  it("does not offer a credited ancestor when its replacement is active or pending", () => {
    for (const estado of ["emitida", "autorizacion_pendiente", "parcial"])
      expect(
        closedReservationReissueInvoiceId([
          credited(1),
          { ...credited(3, 1), estado, monto_acreditado: 0 },
        ]),
      ).toBeUndefined();
  });
  it("allows retry after a discarded attempt but excludes partial NCs and specialized documents", () => {
    expect(
      closedReservationReissueInvoiceId([
        credited(1),
        { ...credited(3, 1), estado: "descartada" },
      ]),
    ).toBe(1);
    expect(
      closedReservationReissueInvoiceId([
        { ...credited(1), monto_acreditado: 300 },
        { ...credited(2), tipo_comprobante: "FT" },
      ]),
    ).toBeUndefined();
  });
  it.each([
    { condition: "original" },
    { condition: "cuenta_corriente" },
    { condition: "contado", method: "transferencia" },
  ])("accepts an explicit supported choice %o", (choice) =>
    expect(validCorrectionPaymentChoice(choice)).toBe(true),
  );
  it.each([
    null,
    {},
    "efectivo",
    { condition: "contado" },
    { condition: "contado", method: "cuenta_corriente" },
    { condition: "contado", method: "otro" },
    { condition: "cuenta_corriente", method: "efectivo" },
  ])("rejects ambiguous or unknown declarations %o", (choice) =>
    expect(validCorrectionPaymentChoice(choice)).toBe(false),
  );
});
