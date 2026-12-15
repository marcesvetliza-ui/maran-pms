import { describe, expect, it } from "vitest";
import { parseBookingRevision, revisionHash } from "../channex/bookingRevision";
import { channelSourcePricing } from "../channex/sourcePricing";
import { settleBooking } from "../channex/settlement";

const fixture = (): any => ({ id: "vat-rounding-revision", attributes: {
  property_id: "property", booking_id: "booking", ota_name: "BookingCom",
  inserted_at: "2026-12-15T00:00:00Z", status: "new", currency: "USD",
  arrival_date: "2026-12-19", departure_date: "2026-12-20", amount: "89.75",
  customer: { name: "Synthetic", surname: "Guest" },
  rooms: [{ id: "room", room_type_id: "type", rate_plan_id: "plan", occupancy: { adults: 2 },
    amount: "89.75", days: { "2026-12-19": "74.18" },
    taxes: [{ type: "Value Added Tax (VAT)", is_inclusive: false, total_price: "15.58" }] }],
} });

describe("one-cent downward adjustment on complete nightly net plus explicit exclusive VAT", () => {
  it.each(["USD", "ARS"])("preserves declared net, VAT and total in %s and records the cent separately", currency => {
    const raw = fixture(); raw.attributes.currency = currency;
    const before = structuredClone(raw), hash = revisionHash(raw);
    const parsed = parseBookingRevision(raw, "property");
    expect(parsed.rooms[0]).toMatchObject({ totalCents: 8975, sourceNetCents: 7418, sourceVatCents: 1558, sourceRoundingCents: -1,
      nights: [{ date: "2026-12-19", rateCents: 8975, discountCents: 0 }] });
    const settled = settleBooking(parsed, currency === "USD" ? "1545.000000" : null)[0];
    expect(settled.totalCents).toBe(currency === "USD" ? 13866375 : 8975);
    expect(settled.nights.reduce((sum, night) => sum + night.rateCents, 0)).toBe(settled.totalCents);
    expect(channelSourcePricing(raw)).toMatchObject({ status: "reported", netCents: 7418, taxCents: 1558, totalCents: 8975, roundingCents: -1,
      rooms: [{ status: "reported", netCents: 7418, taxCents: 1558, totalCents: 8975, roundingCents: -1, nights: [{ amountCents: 7418 }] }] });
    expect(raw).toEqual(before); expect(revisionHash(raw)).toBe(hash);
  });
  it.each(["two-cents", "upward-cent", "missing-tax", "malformed-tax", "non-vat", "inclusive-vat", "wrong-currency", "missing-inclusion", "zero-vat", "mixed-tax", "missing-total", "missing-night"])("keeps %s in review", problem => {
    const raw = fixture(), a = raw.attributes, room = a.rooms[0];
    if (problem === "two-cents") a.amount = room.amount = "89.74";
    if (problem === "upward-cent") a.amount = room.amount = "89.77";
    if (problem === "missing-tax") delete room.taxes;
    if (problem === "malformed-tax") room.taxes = [{}];
    if (problem === "non-vat") room.taxes[0].type = "City tax";
    if (problem === "inclusive-vat") room.taxes[0].is_inclusive = true;
    if (problem === "wrong-currency") room.taxes[0].currency = "ARS";
    if (problem === "missing-inclusion") delete room.taxes[0].is_inclusive;
    if (problem === "zero-vat") room.taxes[0].total_price = "0.00";
    if (problem === "mixed-tax") room.taxes.push({ type: "City tax", is_inclusive: false, total_price: "0.00" });
    if (problem === "missing-total") delete room.amount;
    if (problem === "missing-night") a.departure_date = "2026-12-21";
    // A missing room total keeps the existing nightly-total fallback; it still
    // cannot silently replace the booking grand total or gain a rounding flag.
    expect(() => parseBookingRevision(raw, "property")).toThrow();
    expect(channelSourcePricing(raw)?.rooms[0].roundingCents).toBeUndefined();
  });
  it("still rejects an inconsistent booking grand total after the room is reconciled", () => {
    const raw = fixture(); raw.attributes.amount = "89.76";
    expect(() => parseBookingRevision(raw, "property")).toThrow("TOTAL_REQUIRES_REVIEW");
    expect(channelSourcePricing(raw)?.status).toBe("review");
  });
  it("preserves nightly and converted sums across a complete multi-night stay", () => {
    const raw = fixture(); raw.attributes.departure_date = "2026-12-21";
    raw.attributes.rooms[0].days = { "2026-12-19": "37.09", "2026-12-20": "37.09" };
    const parsed = parseBookingRevision(raw, "property");
    expect(parsed.rooms[0].nights.map(n => n.rateCents)).toEqual([4488, 4487]);
    const settled = settleBooking(parsed, "1545.000000")[0];
    expect(settled.nights.reduce((sum, night) => sum + night.rateCents, 0)).toBe(13866375);
  });
});
