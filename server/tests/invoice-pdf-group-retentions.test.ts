import { expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
import { generarFacturaPDF } from "../billing/invoicePdf";

it("keeps the invoice total and a single page while displaying the additional group retention types", async () => {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const invoice = {
    tipo_comprobante: "FB",
    punto_venta: 5,
    numero: 1,
    fecha_emision: "2026-12-02",
    monto_total: 100,
    monto_neto: 82.64,
    monto_iva21: 17.36,
    cliente_razon_social: "Synthetic recipient",
    cliente_condicion_iva: "Consumidor Final",
    modo_ficticio: true,
    items: [
      {
        descripcion: "Synthetic lodging",
        cantidad: 1,
        precioUnitario: 100,
        subtotal: 100,
      },
    ],
  };
  const before = structuredClone(invoice);
  try {
    const pdf = await generarFacturaPDF(
      invoice,
      {},
      undefined,
      undefined,
      undefined,
      { iibb: 5, ganancias: 5, iva: 5, suss: 5, thispys: 5, otros: 5 },
    );
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(1);
    const labels = text.mock.calls.map(([value]) => value);
    for (const label of [
      "Retención SUSS",
      "Retención THISPYS",
      "Retención Otros",
    ])
      expect(labels).toContain(label);
    expect(invoice).toEqual(before);
  } finally {
    text.mockRestore();
  }
});
