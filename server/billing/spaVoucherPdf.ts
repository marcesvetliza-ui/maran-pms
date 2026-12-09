import PDFDocument from "pdfkit";
import { checkoutDiscountFromInvoice } from "@shared/checkoutDiscount";
import { formatArgentinaDate } from "../utils/argentinaDateTime";

type TextBlock = {
  text: string;
  bold?: boolean;
  size?: number;
  center?: boolean;
  gap?: number;
};
const money = (value: unknown) =>
  Number(value || 0).toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const paymentLabels: Record<string, string> = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta de crédito",
  debito: "Tarjeta de débito",
  transferencia: "Transferencia",
  mercadopago: "Mercado Pago",
  adelanto: "Adelantos",
  cheque: "Cheques",
  cuenta_corriente: "Cuenta corriente",
  retencion: "Retenciones",
};

/** The existing non-fiscal SPA document, laid out for an 80 mm roll.
 * Height is measured from its contents; no invoice or collection is created. */
export function generateSpaVoucherPdf(
  invoice: any,
  config: any,
  payments: Record<string, number>,
  saleCondition: string,
  logo?: Buffer,
): Promise<Buffer> {
  const width = (80 * 72) / 25.4,
    margin = (3 * 72) / 25.4,
    contentWidth = width - margin * 2;
  const blocks: TextBlock[] = [];
  const line = (text: string, extra: Omit<TextBlock, "text"> = {}) =>
    blocks.push({ text, ...extra });
  line("MARAN SUITES & TOWERS", { bold: true, center: true, size: 11 });
  line(config?.razonSocial || "MARAN S.A.", { center: true, size: 8 });
  if (config?.cuit) line(`CUIT: ${config.cuit}`, { center: true, size: 8 });
  if (config?.domicilioComercial)
    line(config.domicilioComercial, { center: true, size: 8 });
  const location = [config?.localidad, config?.provincia]
    .filter(Boolean)
    .join(", ");
  if (location) line(location, { center: true, size: 8 });
  line("VOUCHER SPA", { bold: true, center: true, size: 11, gap: 1 });
  line("DOCUMENTO NO FISCAL", { bold: true, center: true, gap: 6 });
  if (invoice.estado === "anulada")
    line("COMPROBANTE ELIMINADO", { bold: true, center: true, size: 12 });
  const reference = `${String(invoice.punto_venta ?? invoice.puntoVenta ?? 1).padStart(4, "0")}-${String(invoice.numero ?? 0).padStart(8, "0")}`;
  line(`Nº ${reference}`, { bold: true });
  const date = invoice.fecha_emision ?? invoice.fechaEmision;
  if (date) line(`Fecha: ${formatArgentinaDate(date)}`);
  if (invoice.operador) line(`Operador: ${invoice.operador}`, { size: 8 });
  line(
    `Cliente: ${invoice.cliente_razon_social ?? invoice.clienteRazonSocial ?? "Consumidor final"}`,
    { gap: 6 },
  );
  const clientDocument =
    invoice.cliente_cuit ??
    invoice.clienteCuit ??
    invoice.cliente_dni ??
    invoice.clienteDni;
  if (clientDocument) line(`CUIT / DNI: ${clientDocument}`, { size: 8 });
  const clientAddress = invoice.cliente_domicilio ?? invoice.clienteDomicilio;
  if (clientAddress && clientAddress !== "—")
    line(`Domicilio: ${clientAddress}`, { size: 8 });
  line("SERVICIOS", { bold: true });
  let items = invoice.items;
  if (typeof items === "string") {
    try {
      items = JSON.parse(items);
    } catch {
      items = [];
    }
  }
  for (const item of Array.isArray(items) ? items : []) {
    line(String(item.descripcion || "Servicio SPA"), { bold: true });
    line(
      `${item.cantidad ?? 1} × $${money(item.precioUnitario ?? item.precio_unitario ?? Number(item.subtotal || 0) / Number(item.cantidad || 1))}   $${money(item.subtotal)}`,
      { gap: 5 },
    );
  }
  const discount = checkoutDiscountFromInvoice(invoice);
  if (discount) {
    line(`Total original: $${money(discount.originalTotal)}`);
    line(`Descuento: $${money(discount.amount)}`);
    line(`Motivo: ${discount.reason}`, { size: 8 });
  }
  line(
    `TOTAL: $${money(invoice.monto_total ?? invoice.montoTotal ?? invoice.total)}`,
    { bold: true, size: 12, gap: 6 },
  );
  line("FORMA DE PAGO", { bold: true });
  const recorded = Object.entries(payments).filter(([, amount]) => amount > 0);
  for (const [method, amount] of recorded)
    line(`${paymentLabels[method] || method}: $${money(amount)}`);
  if (!recorded.length) line(saleCondition);
  if (invoice.observaciones)
    line(`Observaciones: ${invoice.observaciones}`, { size: 8 });
  line("¡Gracias por elegirnos!", { center: true, gap: 0 });

  const measure = new PDFDocument({ margin: 0 });
  measure.resume();
  const heights = blocks.map((block) =>
    measure
      .font(block.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(block.size ?? 9)
      .heightOfString(block.text, {
        width: contentWidth,
        align: block.center ? "center" : "left",
      }),
  );
  let logoHeight = 0,
    logoWidth = 0;
  if (logo) {
    try {
      const image = (
        measure as PDFKit.PDFDocument & {
          openImage(value: Buffer): { width: number; height: number };
        }
      ).openImage(logo);
      const scale = Math.min(96 / image.width, 34 / image.height);
      logoWidth = image.width * scale;
      logoHeight = image.height * scale + 4;
    } catch {
      /* An unavailable logo does not hide receipt contents. */
    }
  }
  measure.end();
  const height = Math.ceil(
    margin * 2 +
      logoHeight +
      blocks.reduce((sum, block, i) => sum + heights[i] + (block.gap ?? 3), 0),
  );
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [width, height], margin });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    let y = margin;
    if (logoHeight && logo) {
      doc.image(logo, (width - logoWidth) / 2, y, {
        width: logoWidth,
        height: logoHeight - 4,
      });
      y += logoHeight;
    }
    blocks.forEach((block, index) => {
      doc
        .font(block.bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(block.size ?? 9)
        .text(block.text, margin, y, {
          width: contentWidth,
          align: block.center ? "center" : "left",
        });
      y += heights[index] + (block.gap ?? 3);
    });
    doc.end();
  });
}
