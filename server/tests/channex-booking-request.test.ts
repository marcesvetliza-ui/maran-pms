import { describe, expect, it } from "vitest";
import { channelBookingRequest } from "../channex/bookingRequest";
import { displayOtaOccupancy } from "../../shared/otaBookingRequest";

const room = (id: string, adults = 1) => ({
  booking_room_id: id,
  room_type_id: "double",
  occupancy: { adults },
  guests: [{ name: id, surname: "Guest" }],
  meta: { room_remarks: ["BED PREFERENCE: 2 singoli"] },
});
const payload = (rooms: unknown[]) => ({
  attributes: {
    rooms,
    customer: { name: "Booker", surname: "Test", mail: "private@example.test" },
    notes: "Private invoice request",
    guarantee: { number: "4111111111111111" },
  },
});

describe("pre-assignment OTA request projection", () => {
  it("keeps per-room guests, bed preferences and complete occupancy separate from commercial and private fields", () => {
    const source = payload([
      room("first", 2),
      { ...room("second"), occupancy: { adults: 1, children: 2, infants: 1 } },
    ]);
    const before = structuredClone(source);
    const request = channelBookingRequest(
      source,
      new Map([["double", "Ejecutiva"]]),
    );
    expect(request.occupancy).toEqual({
      adults: 3,
      children: 2,
      infants: 1,
      total: 6,
    });
    expect(request.rooms[0]).toMatchObject({
      key: "first",
      category: "Ejecutiva",
      occupancy: { total: 2 },
      details: {
        guestNames: ["first Guest"],
        bookerName: "Booker Test",
        bedRequest: { scope: "booking", text: "BED PREFERENCE: 2 singoli" },
      },
    });
    expect(request.rooms[1].details?.guestNames).toEqual(["second Guest"]);
    expect(JSON.stringify(request)).not.toMatch(
      /private@example|Private invoice|4111111111111111|guarantee|amount/,
    );
    expect(source).toEqual(before);
    expect(displayOtaOccupancy(request.occupancy)).toBe(
      "6 huéspedes · 3 adultos · 2 niños · 1 bebé",
    );
  });
  it("does not guess a total when one room has missing or invalid occupancy", () => {
    for (const occupancy of [
      undefined,
      { adults: "2" },
      { adults: -1 },
      { adults: 1, children: 0.5 },
      { adults: 0 },
    ]) {
      const result = channelBookingRequest(
        payload([room("first"), { ...room("second"), occupancy }]),
      );
      expect(result.occupancy).toBeNull();
      expect(result.rooms[0].occupancy?.total).toBe(1);
      expect(result.rooms[1].occupancy).toBeNull();
    }
    expect(displayOtaOccupancy(null)).toBe(
      "Cantidad no informada por el canal",
    );
  });
  it("never attaches one room's guests or beds to an ambiguous room identifier", () => {
    for (const rooms of [
      [room("duplicate"), room("duplicate")],
      [{ ...room("one"), booking_room_id: undefined }, room("two")],
    ]) {
      const result = channelBookingRequest(payload(rooms));
      expect(new Set(result.rooms.map((r) => r.key)).size).toBe(2);
      expect(result.rooms[0].details).toBeNull();
    }
  });
  it("supports a single-room source and private bed notes without returning the full private note", () => {
    const source = payload([
      { ...room("first"), booking_room_id: undefined, meta: {} },
    ]);
    const result = channelBookingRequest(
      source,
      new Map(),
      "Factura para Example SA\nBED PREFERENCE: 1 doble",
    );
    expect(result.rooms[0]).toMatchObject({
      key: "single",
      details: {
        bedRequest: { text: "BED PREFERENCE: 1 doble", scope: "room" },
      },
    });
    expect(JSON.stringify(result)).not.toContain("Example SA");
    expect(
      channelBookingRequest(
        source,
        new Map(),
        "BED PREFERENCE: card 4111111111111111",
      ).rooms[0].details?.bedRequest,
    ).toBeNull();
  });
  it("handles malformed or unbounded room lists without inventing rooms or guests", () => {
    for (const rooms of [
      null,
      [],
      [null],
      [false],
      Array.from({ length: 21 }, (_, i) => room(String(i))),
    ]) {
      expect(channelBookingRequest({ attributes: { rooms } })).toEqual({
        occupancy: null,
        rooms: [],
      });
    }
  });
});
it('conserva la descripción original y el plan de comida explícito, sin deducirlo del nombre de la tarifa',()=>{
 const raw=payload([{...room('room-a'),room_type_name:'Executive double',rate_plan_name:'Flexible',meta:{meal_plan:'breakfast'}}]);
 expect(channelBookingRequest(raw,new Map([['double','Ejecutiva doble PMS']])).rooms[0]).toMatchObject({category:'Ejecutiva doble PMS',channelCategory:'Executive double',ratePlan:'Flexible',mealPlan:'breakfast'});
 expect(channelBookingRequest(payload([{...room('room-b'),rate_plan_name:'Desayuno incluido',meta:{}}])).rooms[0].mealPlan).toBeNull();
});
