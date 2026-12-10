import { describe, it, expect } from "vitest";
import {
  renderRestaurantTicket,
  printableText,
  printReason,
} from "./restaurantPrinting";
const snapshot = {
  number: "ORD-123",
  table: "5",
  area: "Salón principal",
  waiter: "José",
  at: "2026-12-10T15:30:00Z",
  lines: [
    {
      id: "dish",
      name: "Milanesa napolitana",
      quantity: 2,
      notes: "Sin sal\nNO CAMBIAR PRECIO\x1b@",
      course: 1,
    },
  ],
  reason: "Cliente pidió el cambio",
};
describe("Tickets de Restaurant", () => {
  it("escapa controles, usa texto compatible y conserva cantidades/observaciones/mesa", () => {
    const ticket = renderRestaurantTicket("job", "cold", "order", snapshot);
    expect(ticket).toContain("2 x Milanesa napolitana");
    expect(ticket).toContain("OBS: Sin sal NO CAMBIAR PRECIO @");
    expect(ticket).toContain("Mesa: 5");
    expect(ticket).toContain("Mozo: Jose");
    expect(ticket.startsWith("\x1b@")).toBe(true);
    expect(ticket.endsWith("\x1dV\x00")).toBe(true);
    expect(ticket.slice(2, -3)).not.toMatch(/[^\x20-\x7e\n]/);
  });
  it("identifica copias y anulaciones sin confundirlas con preparaciones nuevas", () => {
    expect(
      renderRestaurantTicket("copy", "hot", "order", snapshot, "original"),
    ).toContain("*** COPIA ***");
    expect(
      renderRestaurantTicket("copy", "hot", "order", snapshot, "original"),
    ).toContain("Original: original");
    expect(
      renderRestaurantTicket("cancel", "cold", "cancel", snapshot),
    ).toContain("ANULACION - NO PREPARAR");
  });
  it("mantiene el ancho de 40 columnas aun con nombres sin espacios", () => {
    const ticket = renderRestaurantTicket("id", "bar", "bill", {
      ...snapshot,
      lines: [{ id: "1", name: "x".repeat(150), quantity: 1 }],
      total: "1234.00",
    });
    expect(
      ticket
        .slice(2, -3)
        .split("\n")
        .every((l) => l.length <= 40),
    ).toBe(true);
  });
  it("requiere una intención y un motivo para repetir; normaliza tildes sin ejecutar comandos", () => {
    expect(
      printReason.safeParse({ requestId: "bad", reason: "x" }).success,
    ).toBe(false);
    expect(printableText("áéíóú\r\n\x00Ñ")).toBe("aeiou N");
  });
});
