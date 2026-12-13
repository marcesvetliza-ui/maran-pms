/** Read-only channel amounts, expressed in exact currency cents. */
export type OtaSourceAmounts = {
  totalCents: number | null;
  netCents: number | null;
  taxCents: number | null;
  status: "reported" | "incomplete" | "review";
};
export type OtaSourceRoomPricing = OtaSourceAmounts & {
  key: string | null;
  roundingCents?: number;
  nights: Array<{ date: string; amountCents: number }>;
  taxes: Array<{ name: string; amountCents: number; inclusive: boolean }>;
};

/** A room's aggregate can differ from its rounded nightly rates by one cent.
 * Only complete multi-night callers may use this, with no declared taxes.
 * Never treat a tax discrepancy, malformed tax array or larger gap as rounding. */
export function otaNightlyRoundingCents(rates: number[], total: number | null, taxes: unknown): number | null {
  if (total === null || !Number.isSafeInteger(total) || total <= 0 || rates.length < 2 ||
      rates.some(rate => !Number.isSafeInteger(rate) || rate < 0) ||
      !(taxes == null || (Array.isArray(taxes) && taxes.length === 0))) return null;
  const sum = rates.reduce((value, rate) => value + rate, 0);
  const difference = total - sum;
  return Number.isSafeInteger(sum) && sum > 0 && Math.abs(difference) === 1 ? difference : null;
}
export type OtaSourcePricing = OtaSourceAmounts & {
  currency: string;
  rooms: OtaSourceRoomPricing[];
};
