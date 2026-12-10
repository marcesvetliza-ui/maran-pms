/** Operational fields only; this type never contains payment instruments or card data. */
export type OtaChannelInfo = {
  reference: string | null;
  pnr: string | null;
  paymentCollect: "ota" | "property" | null;
  paymentType: "credit_card" | "bank_transfer" | "cash" | "virtual_card" | null;
};
export const otaPaymentTypes = {
  credit_card: "Tarjeta de crédito",
  bank_transfer: "Transferencia bancaria",
  cash: "Efectivo",
  virtual_card: "Tarjeta virtual",
} as const;
