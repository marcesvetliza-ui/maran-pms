/** Operational fields only; this type never contains payment instruments or card data. */
export type OtaChannelInfo = {
  bookingPayment?: "prepaid" | "pay_at_property" | null;
  hotelPayment?:
    | "current_account"
    | "bank_transfer"
    | "virtual_card"
    | "cash"
    | null;
  pricing?: import("./otaSourcePricing").OtaSourcePricing | null;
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

export const otaBookingPaymentLabels = {
  prepaid: "Prepago",
  pay_at_property: "Pago en el alojamiento",
} as const;
export const otaHotelPaymentLabels = {
  current_account: "Cuenta corriente",
  bank_transfer: "Transferencia bancaria",
  virtual_card: "Tarjeta virtual",
  cash: "Efectivo",
} as const;
