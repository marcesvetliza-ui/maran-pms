import { expect, it } from "vitest";
import { eventReservationPrintModel, eventReservationsPrintHtml, type EventPrintBooking, type EventPrintDetail } from "./restaurant-event-print";

const event = { id: "party", name: "Fiesta", date: "2026-12-24", time: "21:00", endDate: "2026-12-25", endTime: "03:00", areaName: "Salón", includes: "Cena y bebida" };
const booking = (id: string, extra: Partial<EventPrintBooking> = {}): EventPrintBooking => ({
  reservation_id: id, guestName: `Familia ${id}`, status: "confirmed", adults: 2, children: 1,
  tables: [], contracted_total: "1000", advances: "250", ...extra,
});
const detail = (...bookings: EventPrintBooking[]): EventPrintDetail => ({ event, bookings });

it("includes unassigned reservations and counts a multi-table booking once, with natural table order", () => {
  const model = eventReservationPrintModel(detail(
    booking("unassigned"),
    booking("ten", { tables: [{ id: "ten", number: "10" }] }),
    booking("two", { tables: [{ id: "ten", number: "10" }, { id: "two", number: "2" }, { id: "two", number: "2" }] }),
  ));
  expect(model.rows.map(b => b.tableLabel)).toEqual(["2 + 10", "10", "Sin mesa asignada"]);
  expect(model.totals).toMatchObject({ reservations: 3, adults: 6, children: 3, persons: 9, unassigned: 3, contracted: 300000, advances: 75000, pending: 225000 });
  expect(model.assignments.find(a => a.label === "2 + 10")).toMatchObject({ persons: 3, reservations: 1 });
});

it("combines the same table assignment regardless of order and excludes cancellations and no shows", () => {
  const one = { id: "one", number: "1" }, two = { id: "two", number: "2" };
  const model = eventReservationPrintModel(detail(
    booking("a", { tables: [one, two] }), booking("b", { tables: [two, one] }),
    booking("cancelled", { status: "cancelled" }), booking("absent", { status: "no_show" }),
  ));
  expect(model.excluded).toBe(2);
  expect(model.totals).toMatchObject({ reservations: 2, persons: 6, pending: 150000 });
  expect(model.assignments).toEqual([{ label: "1 + 2", reservations: 2, adults: 4, children: 2, persons: 6 }]);
});

it("uses the open account total, keeps credits separate and does not subtract advances again after closing", () => {
  const model = eventReservationPrintModel(detail(
    booking("open", { orderId: "o", orderStatus: "open", orderTotal: "1200.35" }),
    booking("closed", { orderStatus: "closed", orderTotal: "750" }),
    booking("credit", { advances: "1200" }),
  ));
  expect(model.rows.find(b => b.reservation_id === "open")?.balance).toBe(95035);
  expect(model.rows.find(b => b.reservation_id === "closed")).toMatchObject({ balance: 0, stateLabel: "Cuenta cerrada" });
  expect(model.totals).toMatchObject({ pending: 95035, credit: 20000 });
  expect(eventReservationsPrintHtml(detail(booking("credit", { advances: "1200" })))).toContain("A favor");
});

it("preserves unused advances after an account closes, matching the reservation summary", () => {
  const model = eventReservationPrintModel(detail(booking("closed", {
    orderStatus: "closed", orderTotal: "0", serviceTotal: "1000", advanceApplied: "1000", advances: "1200",
  })));
  expect(model.rows[0].balance).toBe(-20000);
  expect(model.totals).toMatchObject({ pending: 0, credit: 20000 });
});

it("escapes all reservation and event text and formats the timestamp in hotel time", () => {
  const attack = '</script><script>alert("x")</script>';
  const html = eventReservationsPrintHtml({
    event: { ...event, name: attack, areaName: attack, includes: attack },
    bookings: [booking("a", { guestName: attack, phone: attack, email: attack, notes: `${attack}\nSegunda línea`, includes: attack + "extra", tables: [{ id: "one", number: attack }] })],
  }, new Date("2026-12-25T01:30:00Z"));
  expect(html).not.toContain(attack);
  expect(html).toContain("&lt;/script&gt;&lt;script&gt;");
  expect(html).toContain("<br>Segunda línea");
  expect(html).toContain("24/12/2026 22:30");
  expect(html).toContain("25/12/2026");
  expect(html).toContain("table-header-group");
  expect(html).toContain("A4 landscape");
});

it("shows an explicit empty worksheet", () => {
  const html = eventReservationsPrintHtml(detail(booking("a", { status: "cancelled" })));
  expect(html).toContain("No hay reservas vigentes");
  expect(html).toContain("excluidas: 1");
});

it("rejects incomplete amounts or duplicate reservations instead of printing misleading totals", () => {
  for (const value of ["", "invalid", "-1", null, undefined, Infinity]) {
    expect(() => eventReservationPrintModel(detail(booking("a", { advances: value as any })))).toThrow(/importes incompletos/);
  }
  expect(() => eventReservationPrintModel(detail(booking("a"), booking("a")))).toThrow(/repetidas/);
  expect(() => eventReservationPrintModel(detail(booking("a", { adults: -1 })))).toThrow(/incompletas/);
});
