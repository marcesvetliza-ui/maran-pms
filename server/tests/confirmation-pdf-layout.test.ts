import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { afterEach, expect, it, vi } from "vitest";
import type { Guest, Reservation } from "@shared/schema";

const source = vi.hoisted(() => ({ terms: "", charges: [] as any[] }));
vi.mock("../db", () => ({ db: {} }));
vi.mock("../db-storage", () => ({ storage: {
  getReservationCompanions: async () => [],
  getCharges: async () => source.charges,
  getSystemSetting: async () => ({ value: source.terms }),
} }));
import { generateReservationConfirmationPdf } from "../reservationConfirmationPdf";

const terms = [
  "La tarifa incluye desayuno buffet y gimnasio con turno previo.",
  "La cochera tiene costo adicional. El mismo se encuentra detallado en la parte superior.",
  "Nuestro horario de Check-in es a partir de las 15:00 hs y el Check-out es hasta las 10:00 hs.",
  "Early Check-in o Late Check-out tienen costo adicional del 50% del valor de una noche.",
  "Importante: En el momento de ingreso, deberá acreditar su identidad con su respectivo DNI / PASAPORTE / CÉDULA DE IDENTIDAD. En el caso de viajar con menores de edad deberá presentar su correspondiente identificación.",
  "La reserva tiene incluido el acceso al solárium y la pileta climatizada.",
  "La entrega de la habitación queda condicionada al pago total del alojamiento al momento del check-in. Los comprobantes, constancias de transferencia, capturas de pantalla o avisos de pago no constituyen pago válido hasta la efectiva acreditación del importe en los medios de cobro habilitados por el hotel. Ante la falta de acreditación, el hotel podrá exigir el pago por otro medio aceptado y suspender el ingreso a la habitación hasta la regularización total del saldo correspondiente.",
];
afterEach(() => vi.restoreAllMocks());

async function render(name: string, customTerms: string[], extras: boolean) {
  source.terms = customTerms.join("\n");
  source.charges = extras ? [{ id: "parking", description: "Cochera", amount: "7500", status: "active", type: "parking" }] : [];
  const boxes: { text: string; y: number; bottom: number; page: number; term: boolean }[] = [];
  let page = 0;
  const originalAddPage = PDFDocument.prototype.addPage;
  vi.spyOn(PDFDocument.prototype, "addPage").mockImplementation(function (this: PDFKit.PDFDocument, ...args: any[]) {
    page++;
    return originalAddPage.apply(this, args);
  });
  const originalText = PDFDocument.prototype.text;
  vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (this: PDFKit.PDFDocument, ...args: any[]) {
    const [value, x, y, options] = args;
    if (typeof y === "number") boxes.push({ text: String(value), y, bottom: y + this.heightOfString(String(value), options || {}), page, term: x === 54 && (this as any)._fontSize === 8 });
    return originalText.apply(this, args as any);
  });
  const pdf = await generateReservationConfirmationPdf("synthetic", {
    reservation: {
      id: "synthetic", reservationCode: "RES-EJEMPLO-001", guestId: "guest",
      checkInDate: "2026-12-31", checkOutDate: "2027-01-01", nights: 1,
      totalRoomAmount: "466000", finalRatePerNight: "466000", status: "confirmed",
      notes: extras ? "[Paquete: PAQUETE AÑO NUEVO]" : null,
      lateCheckOut: true, lateCheckOutTime: "18:00", lateCheckOutCharge: "0",
    } as Reservation,
    guest: { id: "guest", firstName: "Georgina Gabriela de Prueba", lastName: "Huésped Sintética" } as Guest,
  });
  expect(pdf?.content.subarray(0, 5).toString()).toBe("%PDF-");
  if (process.env.CONFIRMATION_LAYOUT_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.CONFIRMATION_LAYOUT_ARTIFACT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.CONFIRMATION_LAYOUT_ARTIFACT_DIR, name + ".pdf"), pdf!.content);
  }
  const closing = boxes.filter(b => b.term || /^Estimado\/a |^Recomendamos no imprimir/.test(b.text));
  expect(closing.some(b => b.text.startsWith("Estimado/a "))).toBe(true);
  expect(closing.some(b => b.text.startsWith("Recomendamos no imprimir"))).toBe(true);
  for (const box of closing) {
    expect(box.y, box.text).toBeGreaterThanOrEqual(181);
    expect(box.bottom, box.text).toBeLessThanOrEqual(694);
  }
  for (let i = 1; i < closing.length; i++) {
    if (closing[i].page === closing[i - 1].page) expect(closing[i].y).toBeGreaterThanOrEqual(closing[i - 1].bottom);
  }
  const rendered = closing.map(b => b.text).join(" ").replace(/\s+/g, " ");
  for (const [i, term] of customTerms.entries()) expect(rendered).toContain(`${i + 1}. ${term}`.replace(/\s+/g, " "));
  expect(boxes.filter(b => b.text === "reservas@maran.com.ar")).toHaveLength(page);
  expect(boxes.filter(b => b.text.startsWith("Generado el "))).toHaveLength(page);
  return page;
}

it("keeps all seven terms, the long-name greeting and sustainability note above the banner with a package and parking", async () => {
  expect(await render("confirmacion-paquete", terms, true)).toBe(1);
});
it("keeps a regular confirmation on one page", async () => {
  expect(await render("confirmacion-simple", terms.slice(0, 5), false)).toBe(1);
});
it("continues unusually long conditions without dropping text or printing over the banner", async () => {
  expect(await render("confirmacion-extensa", [...terms, "Condición adicional. ".repeat(350).trim(), "Última condición conservada."], true)).toBeGreaterThan(1);
});
