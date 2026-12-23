import type {
  OtaSourcePricing,
  OtaSourceRoomPricing,
} from "@shared/otaSourcePricing";
import { addDays, daysBetween } from "./ari";
import { otaExclusiveVatDownwardRoundingCents, otaNightlyRoundingCents } from "@shared/otaSourcePricing";
const money = (v: unknown): number | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const text = String(v);
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
};
const text = (v: unknown) =>
  typeof v === "string" &&
  v.trim().length <= 200 &&
  !/[\x00-\x1f]|(?:\d[ -]?){12,19}/.test(v)
    ? v.trim()
    : null;
/** Never change a booking or infer a tax rate. Reconcile declared amounts only. */
export function channelSourcePricing(
  payload: any,
): OtaSourcePricing | undefined {
  const a = payload?.attributes;
  if (!a || typeof a.currency !== "string" || !/^[A-Z]{3}$/.test(a.currency))
    return undefined;
  const total = money(a.amount);
  if (total === null) return undefined;
  let stayDates: string[] | null = null;
  try { stayDates = daysBetween(a.arrival_date, addDays(a.departure_date, -1)); } catch {}
  const raw = Array.isArray(a.rooms) && a.rooms.length <= 20 ? a.rooms : [];
  const keys = raw.map(
    (r: any) =>
      r?.booking_room_id || r?.id || (raw.length === 1 ? "single" : null),
  );
  const rooms: OtaSourceRoomPricing[] = raw.map((r: any, index: number) => {
    const key =
      typeof keys[index] === "string" &&
      keys[index].length <= 160 &&
      keys.filter((k: any) => k === keys[index]).length === 1
        ? keys[index]
        : null;
    const amount = money(r?.amount),
      entries =
        r?.days && typeof r.days === "object" && !Array.isArray(r.days)
          ? Object.entries(r.days)
          : [];
    const nights: OtaSourceRoomPricing["nights"] = [];
    let validDays = entries.length > 0 && entries.length <= 366;
    for (const [date, value] of entries.slice(0, 366)) {
      let validDate = false;
      try {
        validDate =
          /^\d{4}-\d{2}-\d{2}$/.test(date) && addDays(date, 0) === date;
      } catch {}
      const cents = money(value);
      if (!validDate || cents === null) {
        validDays = false;
        continue;
      }
      nights.push({ date, amountCents: cents });
    }
    nights.sort((a, b) => a.date.localeCompare(b.date));
    const rawTaxes = r?.taxes,
      validTaxArray = Array.isArray(rawTaxes) && rawTaxes.length <= 50;
    const taxes: OtaSourceRoomPricing["taxes"] = [];
    // An empty list does not establish an exemption or a tax-free net price.
    let validTaxes = validTaxArray && rawTaxes.length > 0;
    if (validTaxArray)
      for (const tax of rawTaxes) {
        const cents = money(tax?.total_price);
        if (
          cents === null ||
          typeof tax?.is_inclusive !== "boolean" ||
          (tax.currency != null && tax.currency !== a.currency)
        ) {
          validTaxes = false;
          continue;
        }
        taxes.push({
          name: text(tax.name) || text(tax.type) || "Impuesto del canal",
          amountCents: cents,
          inclusive: tax.is_inclusive,
        });
      }
    const base = {
      key,
      totalCents: amount,
      netCents: null,
      taxCents: null,
      nights,
      taxes,
    };
    if (key && amount !== null && validDays && stayDates?.length === nights.length &&
        stayDates.every(date => nights.some(night => night.date === date))) {
      const roundingCents = otaNightlyRoundingCents(nights.map(night => night.amountCents), amount, rawTaxes);
      if (roundingCents !== null) return { ...base, roundingCents, status: "incomplete" };
      const vatRoundingCents = otaExclusiveVatDownwardRoundingCents(
        nights.map(night => night.amountCents), amount, rawTaxes, a.currency,
      );
      if (vatRoundingCents !== null) return {
        ...base, roundingCents: vatRoundingCents, status: "reported",
        netCents: nights.reduce((sum, night) => sum + night.amountCents, 0),
        taxCents: taxes.reduce((sum, tax) => sum + tax.amountCents, 0),
      };
    }
    if (!key || amount === null || !validDays || !validTaxes)
      return {
        ...base,
        status:
          !key || (validTaxArray && rawTaxes.length > 0 && !validTaxes) ? "review" : "incomplete",
      };
    const daySum = nights.reduce((s, n) => s + n.amountCents, 0),
      taxSum = taxes.reduce((s, t) => s + t.amountCents, 0);
    if (daySum + taxSum === amount)
      return {
        ...base,
        netCents: daySum,
        taxCents: taxSum,
        status: "reported",
      };
    if (
      daySum === amount &&
      taxes.every((t) => t.inclusive) &&
      taxSum <= amount
    )
      return {
        ...base,
        netCents: amount - taxSum,
        taxCents: taxSum,
        status: "reported",
      };
    return { ...base, status: "review" };
  });
  const complete =
    rooms.length > 0 && rooms.every((r) => r.status === "reported");
  const matchesTotal =
    rooms.reduce((s, r) => s + (r.totalCents ?? 0), 0) === total;
  const reported = complete && matchesTotal;
  return {
    currency: a.currency,
    totalCents: total,
    netCents: reported ? rooms.reduce((s, r) => s + r.netCents!, 0) : null,
    taxCents: reported ? rooms.reduce((s, r) => s + r.taxCents!, 0) : null,
    ...(reported && rooms.some(room => room.roundingCents != null)
      ? { roundingCents: rooms.reduce((sum, room) => sum + (room.roundingCents ?? 0), 0) } : {}),
    status: reported
      ? "reported"
      : complete || rooms.some((r) => r.status === "review")
        ? "review"
        : "incomplete",
    rooms,
  };
}
