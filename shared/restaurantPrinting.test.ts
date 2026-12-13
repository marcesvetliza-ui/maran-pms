import { describe, it, expect } from "vitest";
import {
  renderRestaurantTicket,
  printableText,
  printReason,
  hasUnsentRestaurantItems,
  nextRestaurantCourse,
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
  it("el pedido completo agrupa los pasos aunque se carguen intercalados", () => {
    const paper = renderRestaurantTicket("job", "hot", "order", {
      ...snapshot,
      activeCourse: 1,
      lines: [
        { id: "main", name: "Lomo", quantity: 2, course: 2, notes: "A punto" },
        { id: "dessert", name: "Flan", quantity: 1, course: 3 },
        { id: "starter", name: "Sopa", quantity: 2, course: 1 },
      ],
    });
    expect(paper.indexOf("PASO 1 - ENTRADAS")).toBeLessThan(
      paper.indexOf("2 x Sopa"),
    );
    expect(paper.indexOf("2 x Sopa")).toBeLessThan(
      paper.indexOf("PASO 2 - PRINCIPALES"),
    );
    expect(paper.indexOf("2 x Lomo")).toBeLessThan(
      paper.indexOf("PASO 3 - POSTRES"),
    );
    expect(paper).toContain("OBS: A punto");
    expect(paper.match(/SERVIR AL RECIBIR SALE/g)).toHaveLength(2);
  });
  it("SALE es un aviso grande de mesa y paso, sin repetir platos incluso con una instantánea antigua", () => {
    const paper = renderRestaurantTicket("sale", "hot", "sale", {
      ...snapshot,
      saleCourse: 2,
    });
    expect(paper).toContain("\x1b!\x30 SALE\n MESA 5\n PRINCIPALES\n\x1b!\x00");
    expect(paper).not.toContain("Milanesa");
    expect(paper).not.toContain("2 x");
    expect(paper.match(/\x1dV/g)).toHaveLength(1);
    const copy = renderRestaurantTicket(
      "copy",
      "hot",
      "sale",
      { ...snapshot, saleCourse: 2 },
      "original",
    );
    expect(copy).toContain("*** COPIA ***");
    expect(copy).not.toContain("Milanesa");
  });
  it("permite confirmar un pedido que solo agrega un paso futuro y omite pasos vacíos o anulados", () => {
    const items = [
      { course: 1, status: "served", sentAt: "sent" },
      { course: 2, status: "cancelled", sentAt: null },
      { course: 3, status: "waiting_course", sentAt: null },
    ];
    expect(hasUnsentRestaurantItems(items)).toBe(true);
    expect(nextRestaurantCourse(items, 1)).toBe(3);
    items[2].sentAt = "sent";
    expect(hasUnsentRestaurantItems(items)).toBe(false);
    expect(nextRestaurantCourse(items, 3)).toBeNull();
  });
  it("escapa controles, usa texto compatible y conserva cantidades/observaciones/mesa", () => {
    const ticket = renderRestaurantTicket("job", "cold", "order", snapshot);
    expect(ticket).toContain("2 x Milanesa napolitana");
    expect(ticket).toContain("OBS: Sin sal NO CAMBIAR PRECIO @");
    expect(ticket).toContain("Mesa: 5");
    expect(ticket).toContain("Mozo: Jose");
    expect(ticket.startsWith("\x1b@")).toBe(true);
    expect(ticket.endsWith("\n\x1bd\x06\x1dVB\x00")).toBe(true);
    expect(ticket.slice(8, -7)).not.toMatch(/[^\x20-\x7e\n]/);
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
        .slice(8, -7)
        .split("\n")
        .every((l) => l.length <= 40),
    ).toBe(true);
  });
  it("identifica cada habitación de un cierre combinado y conserva el destino al reimprimir",()=>{
    const data={...snapshot,settlement:{scope:"Cierre de mesa",document:"Factura B",subtotal:"300.00",methods:[
      {method:"Efectivo",amount:"100.00"},
      {method:"Cargo a habitación",amount:"100.00",roomNumber:"305"},
      {method:"Cargo a habitación",amount:"100.00",roomNumber:"406"},
    ]}};
    const paper=renderRestaurantTicket('job','bar','payment',data);
    const copy=renderRestaurantTicket('copy','bar','payment',data,'job');
    for(const room of ['305','406']){expect(paper).toContain('Habitacion de cargo: '+room);expect(copy).toContain('Habitacion de cargo: '+room);}
    expect(paper.match(/Habitacion de cargo:/g)).toHaveLength(2);
    expect(paper.slice(8,-7).split('\n').every(row=>row.length<=39)).toBe(true);
    expect(renderRestaurantTicket('old','bar','payment',{...snapshot,settlement:{scope:'Cierre',document:'Voucher',subtotal:'100',methods:[{method:'Cargo a habitación',amount:'100'}]}})).not.toContain('Habitacion de cargo:');
  });
  it("el comprobante del cierre es no fiscal y conserva detalle, ajustes, todos los medios y observaciones", () => {
    const ticket = renderRestaurantTicket("receipt", "bar", "payment", {
      ...snapshot,
      lines: [{ ...snapshot.lines[0], amount: "1000.00" }],
      total: "700.00",
      settlement: {
        scope: "Cierre de mesa",
        document: "Factura A",
        methods: [
          { method: "Efectivo", amount: "200.00" },
          { method: "Cargo a habitación", amount: "500.00", roomNumber: "305" },
        ],
        subtotal: "1000.00",
        discount: "100.00",
        advance: "200.00",
        comments: "Cena especial",
        customer: "Cliente sintético",
      },
    });
    for (const text of [
      "NO FISCAL",
      "2 x Milanesa napolitana",
      "Tipo de cierre: Factura A",
      "Cliente: Cliente sintetico",
      "Subtotal detalle: $ 1.000,00",
      "Descuento: $ 100,00",
      "Anticipos aplicados: $ 200,00",
      "TOTAL DE ESTA OPERACION: $ 700,00",
      "Efectivo: $ 200,00",
      "Cargo a habitacion: $ 500,00",
      "Habitacion de cargo: 305",
      "Observaciones: Cena especial",
      "NO VALIDO COMO FACTURA",
    ])
      expect(ticket).toContain(text);
    expect(
      ticket
        .slice(8, -7)
        .split("\n")
        .every((line) => line.length <= 40),
    ).toBe(true);
  });
  it.each(["cold", "hot", "bar"] as const)(
    "el destino %s conserva el pie antes del avance y del único corte, con márgenes y referencia corta",
    (destination) => {
      const id = "8a41f449-a8d3-4a53-bb67-894e2191da98";
      const ticket = renderRestaurantTicket(id, destination, "order", {
        ...snapshot,
        lines: [
          {
            id: "1",
            name: "DDM - Hojaldrado de vegetales con salsa bechamel",
            quantity: 1,
            course: 1,
          },
        ],
      });
      expect(ticket.startsWith("\x1b@\x1ba\x00\x1b!\x00")).toBe(true);
      expect(ticket.endsWith(" Ref: 8a41f449a8d3\n\x1bd\x06\x1dVB\x00")).toBe(
        true,
      );
      expect(ticket.match(/\x1dV/g)).toHaveLength(1);
      expect(ticket).not.toContain(id);
      expect(ticket).not.toMatch(/a\. m\.|p\. m\./);
      const body = ticket.slice(8, -7);
      expect(
        body
          .split("\n")
          .filter(Boolean)
          .every((line) => line.startsWith(" ") && line.length <= 39),
      ).toBe(true);
      expect(body).toContain("salsa bechamel");
      expect(body).toContain("10/12/26, 12:30");
      // Joining consecutive jobs never places user content after the prior cut.
      const next = renderRestaurantTicket(
        "next",
        destination,
        "sale",
        snapshot,
      );
      expect((ticket + next).split("\x1dVB\x00")[1]).toBe(next.slice(0, -4));
    },
  );
  it("requiere una intención y un motivo para repetir; normaliza tildes sin ejecutar comandos", () => {
    expect(
      printReason.safeParse({ requestId: "bad", reason: "x" }).success,
    ).toBe(false);
    expect(printableText("áéíóú\r\n\x00Ñ")).toBe("aeiou N");
  });
});
