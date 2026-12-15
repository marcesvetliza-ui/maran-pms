/** Read-only channel amounts, expressed in exact currency cents. */
export type OtaSourceAmounts = {
  totalCents: number | null;
  netCents: number | null;
  taxCents: number | null;
  roundingCents?: number;
  status: "reported" | "incomplete" | "review";
};
export type OtaSourceRoomPricing = OtaSourceAmounts & {
  key: string | null;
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

/** Observed channel shape: rounded net + declared exclusive VAT exceeds the
 * explicit gross total by exactly one cent. Preserve all three source amounts
 * and expose a separate -1 adjustment, without changing or inferring VAT.
 * Only callers with complete stay dates may use this. Other discrepancies,
 * included/mixed taxes and currency mismatches continue to require review. */
export function otaExclusiveVatDownwardRoundingCents(
  rates: number[], total: number | null, taxes: unknown, currency: string,
): -1 | null {
  if (total === null || !Number.isSafeInteger(total) || total <= 0 || !rates.length ||
      rates.some(rate => !Number.isSafeInteger(rate) || rate < 0) ||
      !Array.isArray(taxes) || !taxes.length || taxes.length > 50) return null;
  let vat = 0;
  for (const tax of taxes) {
    if (tax?.type !== "Value Added Tax (VAT)" || tax.is_inclusive !== false ||
        (tax.currency != null && tax.currency !== currency) ||
        !["string", "number"].includes(typeof tax.total_price) ||
        !/^\d{1,8}(?:\.\d{1,2})?$/.test(String(tax.total_price))) return null;
    const [whole, fraction = ""] = String(tax.total_price).split(".");
    vat += Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  }
  const net = rates.reduce((sum, rate) => sum + rate, 0);
  return Number.isSafeInteger(net + vat) && net > 0 && total > net && vat > 0 && total - net - vat === -1 ? -1 : null;
}
export type OtaSourcePricing = OtaSourceAmounts & {
  currency: string;
  rooms: OtaSourceRoomPricing[];
};
