import { roomGuests } from "./roomDetails";
import { createHash } from "node:crypto";
import { z } from "zod";
import { addDays, daysBetween } from "./ari";
import { otaExclusiveVatDownwardRoundingCents, otaNightlyRoundingCents } from "@shared/otaSourcePricing";

export class BookingReviewError extends Error { constructor(readonly code: string) { super(code); } }
export const review = (code: string): never => { throw new BookingReviewError(code); };
// Never persist payment-card, guarantee, document or free-text values from
// notifications. Only a fetched revision is a source for booking changes.
export function redactBooking(value: unknown): any {
  if (Array.isArray(value)) return value.map(redactBooking);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, val]) =>
    [key, /card|cvv|cvc|guarantee|password|token|document|passport|notes|message|special_requests/i.test(key) ? "[redacted]" : redactBooking(val)]));
  return value;
}
const maskedCustomerFields = new Set(["mail", "phone", "address", "city", "state", "zip", "country"]);
/** Masking is allowed only on the contact fields documented by Channex.
 * Financial values, identity, room mapping and dates must still match exactly. */
export function hasMaskedGuestData(raw: any): boolean {
  return Object.entries(raw?.attributes?.customer || {}).some(([key, value]) => maskedCustomerFields.has(key) && value === "***");
}
export function matchesMaskedReplay(saved: any, incoming: any): boolean {
  if (!hasMaskedGuestData(incoming)) return false;
  const restored = structuredClone(incoming);
  for (const field of maskedCustomerFields) {
    if (restored.attributes?.customer?.[field] === "***") {
      const prior = saved?.attributes?.customer?.[field];
      // null values remain null upstream, so they cannot legitimately be masked.
      if (typeof prior !== "string" || prior === "***") return false;
      restored.attributes.customer[field] = prior;
    }
  }
  return revisionHash(saved) === revisionHash(restored);
}
export const revisionHash = (value: unknown): string => {
  const canonical = (v: any): any => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
};
const id = z.string().min(1).max(160).refine(value => value === value.trim());
const money = z.union([z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/), z.number().finite().nonnegative().refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001)])
  .transform(value => Math.round(Number(value) * 100)).refine(value => Number.isSafeInteger(value) && value <= 9999999999);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => { try { return addDays(value, 0) === value; } catch { return false; } });
// Channex serializes UTC insertion timestamps without an offset, including
// microseconds. Add the UTC designator explicitly, never the server's timezone.
const insertedAt = z.string().transform(value =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value) ? `${value}Z` : value
).pipe(z.string().datetime({ offset: true }));
const roomSchema = z.object({
  id: id.optional(), booking_room_id: id.optional(), room_type_id: id, rate_plan_id: id.nullish().transform(value => value ?? null),
  guests: z.unknown().optional(),
  amount: money.optional(), taxes: z.array(z.unknown()).nullish(),
  days: z.record(day, money), occupancy: z.object({ adults: z.number().int().min(1).max(20), children: z.number().int().min(0).max(20).default(0), infants: z.number().int().min(0).max(20).default(0) }),
});
/** Channex can send nightly net rates and an explicit room total including VAT.
 * The tax's inclusion flag describes the room total, not necessarily `days`.
 * Reconcile declared VAT without inferring a tax percentage. Bounded rounding
 * without taxes, or the observed one-cent downward net + exclusive VAT shape,
 * is recorded separately and never changes the declared VAT. */
function roomPrices(room: z.infer<typeof roomSchema>, dates: string[], currency: string): {
  nights: { date: string; rateCents: number; discountCents: number }[];
  totalCents: number; sourceNetCents: number; sourceVatCents: number; sourceRoundingCents?: number;
} {
  const sourceNetCents = dates.reduce((sum, date) => sum + room.days[date], 0);
  const totalCents = room.amount ?? sourceNetCents;
  const sourceVatCents = totalCents - sourceNetCents;
  const prices = dates.map(date => ({ date, rateCents: room.days[date], discountCents: 0 }));
  if (sourceVatCents === 0) return { nights: prices, totalCents, sourceNetCents, sourceVatCents };
  const sourceRoundingCents = otaNightlyRoundingCents(prices.map(night => night.rateCents), room.amount ?? null, room.taxes);
  if (sourceRoundingCents !== null) {
    // Reconcile the first nonzero night deterministically. The raw revision and
    // channel total remain immutable; this is an adjustment, never invented VAT.
    prices.find(night => night.rateCents > 0)!.rateCents += sourceRoundingCents;
    return { nights: prices, totalCents, sourceNetCents, sourceVatCents: 0, sourceRoundingCents };
  }
  const taxes = z.array(z.object({ is_inclusive: z.boolean(), type: z.string(), total_price: money })).safeParse(room.taxes);
  if (sourceVatCents < 0 || !taxes.success || taxes.data.some(t => !t.is_inclusive && t.type !== 'Value Added Tax (VAT)')) {
    return review('ROOM_TAX_TOTAL_REQUIRES_REVIEW');
  }
  const exclusiveVatCents = taxes.data.filter(t => !t.is_inclusive).reduce((sum, tax) => sum + tax.total_price, 0);
  const declaredVatCents = taxes.data.reduce((sum, tax) => sum + tax.total_price, 0);
  const vatRoundingCents = otaExclusiveVatDownwardRoundingCents(
    prices.map(night => night.rateCents), room.amount ?? null, room.taxes, currency,
  );
  // Keep the existing gross-nightly + exclusive-VAT case. Booking also sends
  // net nightly rates with VAT included in `amount`; accept that shape only
  // when every declared tax is VAT and the complete VAT explains the gap.
  if (sourceVatCents !== exclusiveVatCents &&
      !(taxes.data.every(t => t.type === 'Value Added Tax (VAT)') && sourceVatCents === declaredVatCents) &&
      vatRoundingCents === null) {
    return review('ROOM_TAX_TOTAL_REQUIRES_REVIEW');
  }
  const weight = BigInt(sourceNetCents || dates.length);
  const pieces = prices.map((night, index) => {
    const numerator = BigInt(sourceVatCents) * BigInt(sourceNetCents ? night.rateCents : 1);
    return { index, cents: numerator / weight, remainder: numerator % weight };
  });
  let extra = BigInt(sourceVatCents) - pieces.reduce((sum, piece) => sum + piece.cents, 0n);
  for (const piece of [...pieces].sort((a, b) => a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1)) {
    if (extra-- > 0n) piece.cents++;
  }
  // Allocate the actual gross-minus-net amount (VAT plus any explicit cent
  // adjustment), while retaining the full declared VAT separately for review.
  return { nights: prices.map((night, i) => ({ ...night, rateCents: night.rateCents + Number(pieces[i].cents) })),
    totalCents, sourceNetCents, sourceVatCents: sourceVatCents - (vatRoundingCents ?? 0),
    ...(vatRoundingCents !== null ? { sourceRoundingCents: vatRoundingCents } : {}) };
}

export function parseBookingRevision(raw: any, property: string) {
  const head = z.object({
    id, attributes: z.object({
      booking_id: id, property_id: id,
      inserted_at: insertedAt, status: z.enum(["new", "modified", "cancelled"]),
    }).passthrough()
  }).safeParse(raw);
  if (!head.success) return review("INVALID_REVISION");
  const { attributes: a } = head.data;
  if (a.property_id !== property) return review("WRONG_PROPERTY");
  if (hasMaskedGuestData(raw)) return review("MASKED_GUEST_DATA");
  const base = { revisionId: head.data.id, bookingId: a.booking_id, insertedAt: a.inserted_at, status: a.status };
  if (a.status === "cancelled") return { ...base, currency: null, customer: null, arrival: null, departure: null, rooms: [] };
  const data = z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), arrival_date: day, departure_date: day,
    amount: money, customer: z.object({
      name: z.string().trim().min(1).max(120), surname: z.string().trim().max(120).default(""),
      mail: z.string().email().max(254).nullish(), phone: z.string().max(80).nullish()
    }),
    rooms: z.array(roomSchema).min(1).max(20),
  }).safeParse(a);
  if (!data.success) return review("INVALID_BOOKING");
  const b = data.data;
  let dates: string[];
  try { dates = daysBetween(b.arrival_date, addDays(b.departure_date, -1)); } catch { return review("INVALID_STAY"); }
  const keys = b.rooms.map(room => room.booking_room_id || room.id || (b.rooms.length === 1 ? "single" : review("MISSING_ROOM_ID")));
  if (new Set(keys).size !== keys.length) return review("DUPLICATE_ROOM_ID");
  const rooms = b.rooms.map((room, index) => {
    if (Object.keys(room.days).length !== dates.length || dates.some(date => room.days[date] === undefined)) return review("INCOMPLETE_NIGHTLY_RATES");
    return {
      guests: roomGuests(room.guests),
      key: keys[index], remoteType: room.room_type_id, remotePlan: room.rate_plan_id,
      occupancy: room.occupancy.adults + room.occupancy.children + room.occupancy.infants,
      ...roomPrices(room, dates, b.currency)
    };
  });
  if (rooms.reduce((sum, room) => sum + room.totalCents, 0) !== b.amount) return review("TOTAL_REQUIRES_REVIEW");
  return { ...base, currency: b.currency, customer: b.customer, arrival: b.arrival_date, departure: b.departure_date, rooms };
}
export type ParsedBookingRevision = ReturnType<typeof parseBookingRevision>;
