// These are conditions declared on a replacement invoice. They do not edit
// the method, date, status or amount of an existing receipt.
export const correctionCashMethods = [
  ["efectivo", "Efectivo"],
  ["tarjeta_credito", "Tarjeta de crédito"],
  ["tarjeta_debito", "Tarjeta de débito"],
  ["transferencia", "Transferencia"],
  ["mercadopago", "Mercado Pago"],
  ["cheque", "Cheque"],
  ["echeq", "Echeq"],
] as const;

export type CorrectionPaymentChoice =
  | { condition: "original" }
  | { condition: "contado"; method: string }
  | { condition: "cuenta_corriente" };

export function validCorrectionPaymentChoice(
  value: unknown,
): value is CorrectionPaymentChoice {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  if (row.condition === "original" || row.condition === "cuenta_corriente")
    return row.method === undefined;
  return (
    row.condition === "contado" &&
    correctionCashMethods.some(([method]) => method === row.method)
  );
}

/** Continue from the most recent credited leaf, never reuse an ancestor. */
export function closedReservationReissueInvoiceId(
  invoices: any[],
): number | undefined {
  const consumed = new Set(
    invoices
      .filter((i) => i.estado !== "descartada")
      .map((i) =>
        Number(i.credit_reapplication_intent?.correctionOriginalInvoiceId),
      ),
  );
  return invoices
    .filter(
      (i) =>
        ["FA", "FB", "FC"].includes(i.tipo_comprobante) &&
        i.estado === "anulada" &&
        Number(i.monto_total) > 0 &&
        Math.round(Number(i.monto_acreditado) * 100) ===
          Math.round(Number(i.monto_total) * 100) &&
        Number.isSafeInteger(Number(i.id)) &&
        Number(i.id) > 0 &&
        !consumed.has(Number(i.id)),
    )
    .map((i) => Number(i.id))
    .sort((a, b) => b - a)[0];
}
