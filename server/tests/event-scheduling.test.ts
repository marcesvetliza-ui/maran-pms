import { describe, it, expect } from "vitest";
import { eventInterval, eventOccupiesDay, eventRoomNames, eventRoomResources, eventsOverlap } from "../../shared/eventPlanning";
import { prepareEventSchedule, assertEventScheduleAvailable } from "../eventScheduling";
const rooms = [{ id: "m", name: "Ala Mitre", isActive: "true" }, { id: "r", name: "Salón Rivadavia", isActive: "true" }, { id: "p", name: "Parque Urquiza", isActive: "true" }, { id: "s", name: "Rosedal", isActive: "true" }];
const event = (ids: string[], startTime = "10:00", endTime = "12:00") => ({ id: "new", eventRoomId: ids[0], eventRoomIds: ids, startDate: "2031-06-10", endDate: "2031-06-10", startTime, endTime, status: "confirmed" });
describe("event spaces and actual scheduling", () => {
  it("keeps a single event with several selected rooms and preserves legacy single-room events", () => {
    expect(prepareEventSchedule({ ...event(["m", "s"]), eventRoomId: undefined }).eventRoomIds).toEqual(["m", "s"]);
    expect(prepareEventSchedule({ ...event(["m"]), eventRoomIds: undefined }).eventRoomIds).toEqual(["m"]);
    expect(eventRoomNames({ ...event(["m", "s"]), eventRooms: rooms })).toBe("Ala Mitre · Rosedal");
  });
  it("Parque Urquiza blocks both wings, while separate wings can be used simultaneously", () => {
    expect(eventRoomResources(["p", "s"], rooms)).toEqual(["m", "r", "s"]);
    expect(eventsOverlap(event(["p"]), event(["m"]), rooms)).toBe(true);
    expect(eventsOverlap(event(["r"]), event(["p"]), rooms)).toBe(true);
    expect(eventsOverlap(event(["m"]), event(["r"]), rooms)).toBe(false);
    expect(() => assertEventScheduleAvailable(event(["p"]), rooms, [{ ...event(["m"]), id: "other", name: "Reunión" }])).toThrow("Reunión");
  });
  it("rejects composite rooms with missing, ambiguous or unavailable wings", () => {
    expect(() => eventRoomResources(["p"], rooms.filter(r => r.id !== "r"), true)).toThrow("identificar");
    expect(() => eventRoomResources(["p"], [...rooms, { id: "other", name: "Mitre" }], true)).toThrow("identificar");
    expect(() => eventRoomResources(["p"], rooms.map(r => r.id === "m" ? { ...r, status: "maintenance" } : r), true)).toThrow("mantenimiento");
  });
  it("allows adjacent hours, checks changes of time, and keeps invoiced events occupied", () => {
    expect(eventsOverlap(event(["m"]), event(["m"], "12:00", "14:00"), rooms)).toBe(false);
    expect(eventsOverlap(event(["m"]), { ...event(["m"]), status: "invoiced" }, rooms)).toBe(true);
    expect(eventsOverlap(event(["m"]), { ...event(["m"]), status: "cancelled" }, rooms)).toBe(false);
  });
  it("handles overnight events and continuous multi-day bookings", () => {
    const overnight = event(["m"], "22:00", "03:00");
    expect(eventOccupiesDay(overnight, "2031-06-11")).toBe(true);
    expect(eventsOverlap(overnight, { ...event(["m"], "02:00", "04:00"), startDate: "2031-06-11", endDate: "2031-06-11" }, rooms)).toBe(true);
    expect(eventOccupiesDay({ ...overnight, endTime: "00:00" }, "2031-06-11")).toBe(false);
    expect(eventsOverlap({ ...event(["m"], "18:00", "09:00"), endDate: "2031-06-12" }, event(["m"], "10:00", "12:00"), rooms)).toBe(false);
    expect(eventOccupiesDay({ ...event(["m"]), endDate: "2031-06-12" }, "2031-06-11")).toBe(true);
  });
  it.each([{ startDate: "2031-02-30" }, { endDate: "2031-06-09" }, { startTime: "25:10" }, { eventRoomIds: [] }, { eventRoomIds: ["m", "m"] }])("rejects invalid schedule %j", change => {
    expect(() => prepareEventSchedule({ ...event(["m"]), ...change })).toThrow();
  });
  it("leaves financial fields and the current selected rooms untouched on scheduling changes", () => {
    const current = { ...event(["m", "s"]), totalAmount: "100000", invoiceId: 15 };
    const changed = prepareEventSchedule({ startTime: "11:00" }, current);
    expect(changed).toMatchObject({ eventRoomIds: ["m", "s"], totalAmount: "100000", invoiceId: 15 });
    expect(current.startTime).toBe("10:00");
    expect(eventInterval({ ...current, startTime: null }).end).toBe(Date.parse("2031-06-11T00:00:00Z"));
  });
  it("preserves all selected rooms when an older open screen submits only the unchanged primary room", () => {
    const current = event(["m", "s"]);
    expect(prepareEventSchedule({ eventRoomId: "m", name: "Nombre editado" }, current).eventRoomIds).toEqual(["m", "s"]);
    expect(() => prepareEventSchedule({ eventRoomId: "r" }, current)).toThrow("Actualizá la pantalla");
    expect(prepareEventSchedule({ eventRoomIds: ["r"] }, current).eventRoomIds).toEqual(["r"]);
  });
});
