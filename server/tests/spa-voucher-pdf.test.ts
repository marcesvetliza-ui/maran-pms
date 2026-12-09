import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { generarFacturaPDF } from "../billing/invoicePdf";

const invoice = {
  tipo_comprobante: "cierre_spa",
  spa_account_id: "synthetic-spa",
  punto_venta: 23,
  numero: 12,
  fecha_emision: "2026-12-09",
  cliente_razon_social: "Cliente de prueba",
  monto_total: "65000.00",
  cash_forma_pago: "efectivo",
  estado: "emitida",
  items: [
    {
      descripcion: "Reflexología podal",
      cantidad: 1,
      precioUnitario: 65000,
      subtotal: 65000,
    },
  ],
};
function contents(pdf: Buffer) {
  return [
    ...pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ]
    .flatMap((match) => {
      try {
        const stream = inflateSync(Buffer.from(match[1], "latin1")).toString(
          "latin1",
        );
        return [...stream.matchAll(/\[([\s\S]*?)\]\s*TJ/g)].map((op) =>
          [...op[1].matchAll(/<([0-9a-f]+)>/gi)]
            .map((m) => Buffer.from(m[1], "hex").toString("latin1"))
            .join(""),
        );
      } catch {
        return [];
      }
    })
    .join("\n");
}
function pageSizes(pdf: Buffer) {
  return [
    ...pdf
      .toString("latin1")
      .matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g),
  ].map((m) => ({ width: Number(m[1]), height: Number(m[2]) }));
}
describe("compact non-fiscal SPA voucher", () => {
  it("preserves the stored issuer and client identification when present", async () => {
    const text = contents(
      await generarFacturaPDF(
        {
          ...invoice,
          cliente_dni: "12345678",
          cliente_domicilio: "Domicilio de prueba",
          operador: "Operador de prueba",
        },
        { cuit: "30-12345678-1", localidad: "Paraná", provincia: "Entre Ríos" },
      ),
    );
    for (const value of [
      "30-12345678-1",
      "12345678",
      "Domicilio de prueba",
      "Operador de prueba",
      "Paraná, Entre Ríos",
    ])
      expect(text).toContain(value);
  });
  it("prints one short 80 mm page with service, client, total and actual payment adjacent", async () => {
    const before = structuredClone(invoice);
    const pdf = await generarFacturaPDF(invoice, {}),
      pages = pageSizes(pdf),
      text = contents(pdf);
    expect(pages).toHaveLength(1);
    expect(pages[0].width).toBeCloseTo((80 * 72) / 25.4, 2);
    expect(pages[0].height).toBeLessThan(400);
    for (const label of [
      "DOCUMENTO NO FISCAL",
      "Cliente de prueba",
      "Reflexología podal",
      "TOTAL: $65.000,00",
      "Efectivo: $65.000,00",
      "0023-00000012",
    ])
      expect(text).toContain(label);
    expect(text).not.toMatch(/CAE|Comprobante Autorizado|Otros Tributos/);
    expect(invoice).toEqual(before);
  });
  it("grows with wrapped descriptions and many services without adding blank pages or losing the last line", async () => {
    const items = Array.from({ length: 20 }, (_, index) => ({
      ...invoice.items[0],
      descripcion: `Servicio ${index + 1}: tratamiento combinado con descripción larga para comprobar el ajuste de líneas`,
    }));
    const small = pageSizes(await generarFacturaPDF(invoice, {}))[0];
    const pdf = await generarFacturaPDF({ ...invoice, items }, {}),
      pages = pageSizes(pdf);
    expect(pages).toHaveLength(1);
    expect(pages[0].height).toBeGreaterThan(small.height);
    expect(contents(pdf)).toContain("Servicio 20");
    expect(contents(pdf)).toContain("TOTAL: $65.000,00");
  });
  it("retains saved split payments and discounts without inferring a new collection", async () => {
    const pdf = await generarFacturaPDF(
      {
        ...invoice,
        cash_forma_pago: "pago_dividido",
        cash_forma_pago_detalle: [
          { method: "cash", amount: 15000 },
          { method: "credit_card", amount: 50000 },
        ],
        credit_reapplication_intent: {
          checkoutDiscount: {
            amount: 5000,
            originalTotal: 70000,
            reason: "Beneficio acordado",
          },
        },
      },
      {},
    );
    const text = contents(pdf);
    expect(text).toContain("Efectivo: $15.000,00");
    expect(text).toContain("Tarjeta de crédito: $50.000,00");
    expect(text).toContain("Total original: $70.000,00");
    expect(text).toContain("Descuento: $5.000,00");
    expect(text).toContain("Beneficio acordado");
    expect(
      contents(
        await generarFacturaPDF({ ...invoice, cash_forma_pago: null }, {}),
      ),
    ).toContain("No informada");
  });
  it("keeps the eliminated-document notice legible in the compact historical copy", async () => {
    expect(
      contents(await generarFacturaPDF({ ...invoice, estado: "anulada" }, {})),
    ).toContain("COMPROBANTE ELIMINADO");
  });
  it("keeps the fiscal SPA invoice in its original A4 format with authorization data", async () => {
    const pdf = await generarFacturaPDF(
      {
        ...invoice,
        tipo_comprobante: "FB",
        cae: "74123456789012",
        cae_fecha_vto: "2026-12-19",
      },
      {},
    );
    expect(pageSizes(pdf)[0]).toEqual({ width: 595.28, height: 841.89 });
    expect(contents(pdf)).toContain("74123456789012");
  });
});
