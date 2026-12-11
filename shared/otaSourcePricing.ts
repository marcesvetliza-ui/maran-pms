/** Read-only channel amounts, expressed in exact currency cents. */
export type OtaSourceAmounts = {
  totalCents: number | null;
  netCents: number | null;
  taxCents: number | null;
  status: "reported" | "incomplete" | "review";
};
export type OtaSourceRoomPricing = OtaSourceAmounts & {
  key: string | null;
  nights: Array<{ date: string; amountCents: number }>;
  taxes: Array<{ name: string; amountCents: number; inclusive: boolean }>;
};
export type OtaSourcePricing = OtaSourceAmounts & {
  currency: string;
  rooms: OtaSourceRoomPricing[];
};
