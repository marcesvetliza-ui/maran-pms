import { isNonFiscalDocument } from "../../shared/cash-document-classification";
import { checkoutDiscountFromInvoice } from "@shared/checkoutDiscount";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { GroupInvoiceComposition } from "@shared/groupInvoiceComposition";
import { formatArgentinaDate, formatArgentinaDateTime } from "../utils/argentinaDateTime";
import { resolveFiscalRecipientDocument } from "./fiscalDocument";
import { normalizeToSpanishPaymentMethod } from '../payment-method';
import { generateSpaVoucherPdf } from "./spaVoucherPdf";

const $n = (v: any) => parseFloat(String(v ?? 0)) || 0;

const INVOICE_PAYMENT_GRID_METHODS = [
  "efectivo",
  "tarjeta",
  "mercadopago",
  "adelanto",
  "debito",
  "transferencia",
  "cheque",
  "cuenta_corriente",
  "retencion",
] as const;

function invoicePaymentGridKey(method: string): typeof INVOICE_PAYMENT_GRID_METHODS[number] | null {
  method = normalizeToSpanishPaymentMethod(method);
  return method === "tarjeta" || method === "tarjeta_credito" ? "tarjeta"
    : method === "debito" || method === "tarjeta_debito" ? "debito"
    : method === "cheque" || method === "echeq" ? "cheque"
    : method === "mercadopago" ? "mercadopago"
    : method === "transferencia" ? "transferencia"
    : method === "cuenta_corriente" ? "cuenta_corriente"
    : method === "adelanto" ? "adelanto"
    : method === "efectivo" ? "efectivo"
    // Una retención (IIBB/Ganancias/IVA) que nos practica quien nos paga: no
    // es plata que haya entrado en Caja, así que tiene su propia columna —
    // nunca debe contarse como efectivo/transferencia/etc.
    : method.startsWith("retencion_") ? "retencion"
    : null;
}

/** Fiscal authorization does not prove a collection or its instrument. */
export function getInvoiceSaleCondition(factura: any): string {
  const method = normalizeToSpanishPaymentMethod(factura.cash_forma_pago ?? factura.cashFormaPago);
  const labels: Record<string, string> = {
    efectivo: 'Contado/Efectivo', transferencia: 'Transferencia Bancaria',
    tarjeta: 'Tarjeta de Crédito', tarjeta_credito: 'Tarjeta de Crédito',
    debito: 'Tarjeta de Débito', tarjeta_debito: 'Tarjeta de Débito',
    cheque: 'Cheque', echeq: 'eCheq', cuenta_corriente: 'Cuenta Corriente',
    mercadopago: 'Mercado Pago', adelanto: 'Adelanto', pago_dividido: 'Pago Mixto',
  };
  if (method) return labels[method] || method;
  let intent = factura.credit_reapplication_intent ?? factura.creditReapplicationIntent;
  try { if (typeof intent === 'string') intent = JSON.parse(intent); } catch { intent = null; }
  return intent?.groupDocumentationOnly === true ? 'Sin cobro nuevo' : 'No informada';
}

export function getInvoicePaymentAmounts(
  cashFormaPago: string | null | undefined,
  cashFormaPagoDetalle: unknown,
  montoTotal: number,
): Record<string, number> {
  const amounts = Object.fromEntries(
    INVOICE_PAYMENT_GRID_METHODS.map(method => [method, 0]),
  ) as Record<string, number>;
  const detail = Array.isArray(cashFormaPagoDetalle) ? cashFormaPagoDetalle : [];

  if (detail.length > 0) {
    for (const entry of detail) {
      const amount = $n(entry?.amount);
      if (amount <= 0) continue;
      const key = invoicePaymentGridKey(String(entry?.method ?? ""));
      if (!key) continue;
      amounts[key] += amount;
    }
  } else if (cashFormaPago) {
    const key = invoicePaymentGridKey(cashFormaPago);
    if (key) amounts[key] = montoTotal;
  }

  return amounts;
}

export function getInvoiceRecipientDocument(factura: any) {
  const document = resolveFiscalRecipientDocument({
    cuit: factura.cliente_cuit ?? factura.clienteCuit,
    dni: factura.cliente_dni ?? factura.clienteDni,
    documentType: factura.cliente_document_type ?? factura.clienteDocumentType,
  });
  return { tipoDocRec: document.tipo, nroDocRec: Number(document.numero) };
}

export function buildArcaQrUrl(factura: any, config: any): string | null {
  const cae = String(factura.cae ?? "");
  const tipoKey = String(factura.tipo_comprobante ?? factura.tipoComprobante ?? "");
  const tipoCmp = Number(TIPO_LABELS[tipoKey]?.codigo);
  const cuit = Number(String(config?.arcaCuit ?? config?.cuit ?? "").replace(/\D/g, ""));
  const fechaValue = factura.fecha_emision ?? factura.fechaEmision;
  const fecha = fechaValue instanceof Date
    ? fechaValue.toISOString().slice(0, 10)
    : String(fechaValue ?? "").slice(0, 10);
  if (!cae || !tipoCmp || !cuit || !fecha) return null;
  const recipient = getInvoiceRecipientDocument(factura);
  const payload = {
    ver: 1,
    fecha,
    cuit,
    ptoVta: Number(factura.punto_venta ?? factura.puntoVenta ?? 0),
    tipoCmp,
    nroCmp: Number(factura.numero ?? 0),
    importe: $n(factura.monto_total ?? factura.montoTotal ?? factura.total),
    moneda: "PES",
    ctz: 1,
    ...recipient,
    tipoCodAut: "E",
    codAut: Number(cae),
  };
  return `https://www.afip.gob.ar/fe/qr/?p=${encodeURIComponent(Buffer.from(JSON.stringify(payload), "utf8").toString("base64"))}`;
}

function fPeso(n: number | string) {
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format($n(n));
}

function fDate(d: string | Date | null | undefined) {
  if (!d) return "";
  return formatArgentinaDate(d);
}

function padNum(n: number, len: number) {
  return String(n).padStart(len, "0");
}

// ── Amount in words (Spanish) ────────────────────────────────────────────────
function _group(n: number): string {
  const u = ["","UN","DOS","TRES","CUATRO","CINCO","SEIS","SIETE","OCHO","NUEVE","DIEZ","ONCE","DOCE","TRECE","CATORCE","QUINCE","DIECISÉIS","DIECISIETE","DIECIOCHO","DIECINUEVE"];
  const d = ["","","VEINTE","TREINTA","CUARENTA","CINCUENTA","SESENTA","SETENTA","OCHENTA","NOVENTA"];
  const c = ["","CIENTO","DOSCIENTOS","TRESCIENTOS","CUATROCIENTOS","QUINIENTOS","SEISCIENTOS","SETECIENTOS","OCHOCIENTOS","NOVECIENTOS"];
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  let r = "";
  if (n >= 100) { r = c[Math.floor(n / 100)] + " "; n = n % 100; }
  if (n >= 20)  { r += d[Math.floor(n / 10)]; if (n % 10) r += " Y " + u[n % 10]; }
  else if (n > 0) r += u[n];
  return r.trim();
}

function montoEnPalabras(total: number): string {
  const entero = Math.floor(total);
  const cents  = Math.round((total - entero) * 100);
  if (entero === 0) return `SON PESOS CERO CON ${String(cents).padStart(2, "0")}/100`;
  const mill = Math.floor(entero / 1_000_000);
  const miles = Math.floor((entero % 1_000_000) / 1_000);
  const rest  = entero % 1_000;
  const parts: string[] = [];
  if (mill)  parts.push(mill === 1 ? "UN MILLÓN" : _group(mill) + " MILLONES");
  if (miles) parts.push(miles === 1 ? "MIL" : _group(miles) + " MIL");
  if (rest)  parts.push(_group(rest));
  return `Son Pesos ${parts.join(" ")} CON ${String(cents).padStart(2, "0")}/100`;
}

// ── Código de artículo por defecto ───────────────────────────────────────────
function deriveCode(descripcion: string, provided?: string): string {
  if (provided) return provided.toUpperCase().slice(0, 6);
  const d = descripcion.toLowerCase();
  if (d.includes("hospedaje") || d.includes("estadía") || d.includes("estadia") || d.includes("alojam")) return "ALOJA";
  if (d.includes("desayuno"))  return "DESAY";
  if (d.includes("spa"))       return "SPA";
  if (d.includes("restauran") || d.includes("consumición")) return "REST";
  if (d.includes("estacion")  || d.includes("parking"))     return "PARK";
  if (d.includes("minibar"))   return "MBAR";
  if (d.includes("lavandería") || d.includes("lavanderia"))  return "LAV";
  if (d.includes("anulación")  || d.includes("anulacion"))   return "ANUL";
  return "SER";
}

// ── Tipo labels ───────────────────────────────────────────────────────────────
const TIPO_LABELS: Record<string, { nombre: string; letra: string; codigo: string }> = {
  FA:  { nombre: "FACTURA",             letra: "A", codigo: "001" },
  FB:  { nombre: "FACTURA",             letra: "B", codigo: "006" },
  FC:  { nombre: "FACTURA",             letra: "C", codigo: "011" },
  FT:  { nombre: "FACTURA",             letra: "T", codigo: "195" },
  FM:  { nombre: "FACTURA MiPyME",      letra: "A", codigo: "201" },
  FMB: { nombre: "FACTURA MiPyME",      letra: "B", codigo: "206" },
  NCA: { nombre: "NOTA DE CRÉDITO",     letra: "A", codigo: "003" },
  NCB: { nombre: "NOTA DE CRÉDITO",     letra: "B", codigo: "008" },
  NCC: { nombre: "NOTA DE CRÉDITO",     letra: "C", codigo: "013" },
  NCT: { nombre: "NOTA DE CRÉDITO",     letra: "T", codigo: "197" },
  NCM: { nombre: "NOTA DE CRÉDITO MiPyME", letra: "A", codigo: "203" },
  NCMB: { nombre: "NOTA DE CRÉDITO MiPyME", letra: "B", codigo: "208" },
  NDA: { nombre: "NOTA DE DÉBITO",      letra: "A", codigo: "002" },
  NDB: { nombre: "NOTA DE DÉBITO",      letra: "B", codigo: "007" },
  NDC: { nombre: "NOTA DE DÉBITO",      letra: "C", codigo: "012" },
  NDT: { nombre: "NOTA DE DÉBITO",      letra: "T", codigo: "196" },
  NDM: { nombre: "NOTA DE DÉBITO MiPyME", letra: "A", codigo: "202" },
  NDMB: { nombre: "NOTA DE DÉBITO MiPyME", letra: "B", codigo: "207" },
  voucher_justo: { nombre: "Voucher Justo", letra: "—", codigo: "000" },
  voucher_pedidos_ya: { nombre: "Voucher Pedidos Ya", letra: "—", codigo: "000" },
  voucher_room_service: { nombre: "Room Service", letra: "—", codigo: "000" },
  voucher_consumo_interno: { nombre: "Consumo Interno", letra: "—", codigo: "000" },
};

export function getInvoiceTypePresentation(tipoKey: string) {
  return TIPO_LABELS[tipoKey] ?? { nombre: tipoKey, letra: "?", codigo: "000" };
}

// ── Guest data (optional, enriched from reservation) ─────────────────────────
export interface InvoiceGuestData {
  guestName: string;
  guestDni?: string | null;
  roomNumber?: string | null;
  checkInDate?: string | null;
  checkOutDate?: string | null;
  numberOfGuests?: number | null;
}

export interface NotaCreditoInfo {
  tipoComprobante: string;
  puntoVenta: number;
  numero: number;
  fechaEmision: string;
  montoTotal: number;
}

// ── Main PDF generator ────────────────────────────────────────────────────────
export interface FacturaRetenciones {
  iibb: number;
  ganancias: number;
  iva: number;
  suss?: number;
  thispys?: number;
  otros?: number;
}

function stampEliminatedDocument(doc: PDFKit.PDFDocument) {
  const pages = doc.bufferedPageRange();
  for (let page = pages.start; page < pages.start + pages.count; page++) {
    doc.switchToPage(page);
    doc.save().fillColor("#b91c1c").opacity(0.20).rotate(-32, { origin: [300,420] })
      .font("Helvetica-Bold").fontSize(36).text("COMPROBANTE ELIMINADO", 35, 400, { width: 535, align: "center", lineBreak: false }).restore();
  }
}

export async function generarFacturaPDF(
  factura: any,
  config: any,
  notaCredito?: NotaCreditoInfo,
  guestData?: InvoiceGuestData,
  logoBuffer?: Buffer,
  retenciones?: FacturaRetenciones,
  groupComposition?: GroupInvoiceComposition,
): Promise<Buffer> {
  if ((factura.tipo_comprobante ?? factura.tipoComprobante) === "cierre_spa") {
    return generateSpaVoucherPdf(factura, config, getInvoicePaymentAmounts(
      factura.cash_forma_pago ?? factura.cashFormaPago,
      factura.cash_forma_pago_detalle ?? factura.cashFormaPagoDetalle,
      $n(factura.monto_total ?? factura.montoTotal ?? factura.total),
    ), getInvoiceSaleCondition(factura), logoBuffer);
  }
  const qrUrl = buildArcaQrUrl(factura, config);
  const qrBuffer = qrUrl
    ? await QRCode.toBuffer(qrUrl, { type: "png", width: 180, margin: 1, errorCorrectionLevel: "M" })
    : null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 30, size: "A4", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end",  () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // ── Field aliases ──────────────────────────────────────────────────────
    const tipoKey    = factura.tipo_comprobante  ?? factura.tipoComprobante  ?? "";
    const puntoVenta = factura.punto_venta        ?? factura.puntoVenta       ?? 1;
    const numero     = factura.numero             ?? 0;
    const fechaEmision  = factura.fecha_emision   ?? factura.fechaEmision;
    const fechaVtoPago  = factura.fecha_vto_pago  ?? factura.fechaVtoPago;
    const caeFechaVto   = factura.cae_fecha_vto   ?? factura.caeFechaVto;
    const cae           = factura.cae             ?? null;
    const modoFicticio  = factura.modo_ficticio   ?? factura.modoFicticio    ?? false;
    const operador      = factura.operador        ?? null;
    const cashFormaPago = factura.cash_forma_pago ?? factura.cashFormaPago   ?? null;
    const cashFormaPagoDetalleRaw = factura.cash_forma_pago_detalle ?? factura.cashFormaPagoDetalle;
    const cashFormaPagoDetalle = Array.isArray(cashFormaPagoDetalleRaw)
      ? cashFormaPagoDetalleRaw
      : [];

    const clienteRazonSocial  = factura.cliente_razon_social  ?? factura.clienteRazonSocial  ?? "—";
    const clienteDomicilio    = factura.cliente_domicilio     ?? factura.clienteDomicilio     ?? "—";
    const clienteCuit         = factura.cliente_cuit          ?? factura.clienteCuit          ?? null;
    const clienteDni          = factura.cliente_dni           ?? factura.clienteDni           ?? null;
    const clienteDocumentType = factura.cliente_document_type ?? factura.clienteDocumentType  ?? null;
    const clienteDniLabel     = ["passport", "pasaporte"].includes(String(clienteDocumentType ?? "").toLowerCase())
      ? "Pasaporte" : "D.N.I.";
    const clienteCondicionIva = factura.cliente_condicion_iva ?? factura.clienteCondicionIva  ?? "—";

    const montoNeto      = $n(factura.monto_neto       ?? factura.montoNeto       ?? 0);
    const montoExento    = $n(factura.monto_exento     ?? factura.montoExento     ?? 0);
    const montoNoGravado = $n(factura.monto_no_gravado ?? factura.montoNoGravado  ?? 0);
    const montoIva21     = $n(factura.monto_iva21      ?? factura.montoIva21      ?? 0);
    const montoIva105    = $n(factura.monto_iva105     ?? factura.montoIva105     ?? 0);
    const montoTotal     = $n(factura.monto_total      ?? factura.montoTotal      ?? factura.total ?? 0);

    const tipo = getInvoiceTypePresentation(String(tipoKey));
    const PV   = padNum(Number(puntoVenta), 4);
    const NRO  = padNum(Number(numero), 8);

    const W  = 535;
    const x0 = 30;
    // Footer pinned to bottom of last page.
    // Reserve enough space for payment totals, transparency, QR/CAE and footer.
    // Shrink FOOTER_TOP when optional sections (notaCredito, ficticio) consume extra space.
    const transparenciaFiscal = ["FB", "NCB", "NDB"].includes(tipoKey);
    // Decreto 1043/2016 — Factura T/NC T ya facturan el neto (turista
    // extranjero, alojamiento/desayuno); el comprobante debe mostrar el IVA
    // que se hubiera aplicado y el reintegro que lo cancela, más la leyenda.
    const isTurismoReintegro = tipoKey === "FT" || tipoKey === "NCT";
    const extraRetentionRows: [string, number][] = [
      ["Retención SUSS", retenciones?.suss || 0],
      ["Retención THISPYS", retenciones?.thispys || 0],
      ["Retención Otros", retenciones?.otros || 0],
    ];
    const visibleExtraRetentions = extraRetentionRows.filter(([, amount]) => amount > 0);
    const FOOTER_H = 271 + visibleExtraRetentions.length * 12 + (transparenciaFiscal ? 34 : 0) + (isTurismoReintegro ? 34 : 0);
    const FOOTER_TOP = Math.floor(841.89 - 30 - FOOTER_H)
      - (notaCredito  ? 62 : 0)
      - (modoFicticio ? 16 : 0);

    // Config fields
    const cfgRazonSocial  = config?.razonSocial       ?? "MARAN S.A.";
    const cfgCuit         = config?.cuit              ?? "33-68110008-9";
    const cfgIibb         = (config as any)?.iibb     ?? cfgCuit; // IIBB defaults to CUIT
    const cfgTelefono     = (config as any)?.telefono ?? "";
    const cfgDomicilio    = config?.domicilioComercial ?? "Alameda de la Federación 698";
    const cfgLocalidad    = config?.localidad         ?? "Paraná";
    const cfgProvincia    = config?.provincia         ?? "Entre Ríos";
    const cfgCp           = config?.cp                ?? "3100";
    const cfgCondIva      = config?.condicionIva      ?? "Responsable Inscripto";
    const cfgInicio       = config?.inicioActividades ?? "01/01/2000";

    const discriminaIVA = ["FA", "NCA", "NDA", "FM", "NCM", "NDM"].includes(tipoKey);
    const turismoIva = isTurismoReintegro ? $n((montoNoGravado * 0.21).toFixed(2)) : 0;

    // ── Helpers ────────────────────────────────────────────────────────────
    function hline(yy: number, lx = x0, lw = W, color = "#ccc") {
      doc.moveTo(lx, yy).lineTo(lx + lw, yy).strokeColor(color).lineWidth(0.5).stroke();
    }

    function box(bx: number, by: number, bw: number, bh: number, stroke = "#aaa", fill?: string) {
      if (fill) doc.rect(bx, by, bw, bh).fillColor(fill).fill();
      doc.rect(bx, by, bw, bh).strokeColor(stroke).lineWidth(0.5).stroke();
    }

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 1 — HEADER (emisor + doc type)
    // Layout: izquierda = info empresa  |  centro = letra/codigo/ORIGINAL  |  derecha = tipo+fecha+CUIT
    // ══════════════════════════════════════════════════════════════════════════
    let y = 30;
    const hdrH = 128;
    box(x0, y, W, hdrH);

    const midX  = x0 + Math.floor(W / 2);
    const ctrW  = 72; // width of center column
    const ctrX  = midX - ctrW / 2;

    // Vertical dividers
    doc.moveTo(ctrX, y).lineTo(ctrX, y + hdrH).strokeColor("#aaa").lineWidth(0.5).stroke();
    doc.moveTo(ctrX + ctrW, y).lineTo(ctrX + ctrW, y + hdrH).strokeColor("#aaa").lineWidth(0.5).stroke();

    // ── Centro: Letra grande + código + ORIGINAL ───────────────────────────
    doc.font("Helvetica-Bold").fontSize(46).fillColor("#000")
       .text(tipo.letra, ctrX, y + 10, { width: ctrW, align: "center" });
    doc.font("Helvetica").fontSize(7.5)
       .text(`Cód. ${tipo.codigo}`, ctrX, y + 64, { width: ctrW, align: "center" });
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#333")
       .text("ORIGINAL", ctrX, y + 77, { width: ctrW, align: "center" });
    doc.fillColor("#000");

    // ── Izquierda: logo (si existe) + info emisor ──────────────────────────
    const lx = x0 + 7;
    const lw = ctrX - x0 - 10;

    let ly = y + 8;
    if (logoBuffer) {
      // Logo proporcional: max 120px ancho × 52px alto dentro del header
      const logoMaxW = Math.min(lw, 120);
      const logoMaxH = 50;
      // Calcular proporción real (1491×756 → ~1.97:1)
      const aspectRatio = 1491 / 756; // original aspect ratio
      let logoW = logoMaxW;
      let logoH = logoW / aspectRatio;
      if (logoH > logoMaxH) { logoH = logoMaxH; logoW = logoH * aspectRatio; }
      try {
        // Center logo horizontally within its column
        const logoOffsetX = Math.max(0, (lw - logoW) / 2);
        doc.image(logoBuffer, lx + logoOffsetX, ly, { width: logoW, height: logoH });
      } catch { /* non-fatal: if image fails, continue without it */ }
      ly += logoH + 4;
    }

    doc.font("Helvetica-Bold").fontSize(logoBuffer ? 9 : 10)
       .text(cfgRazonSocial, lx, ly, { width: lw });
    ly += logoBuffer ? 13 : 15;
    doc.font("Helvetica").fontSize(7.8);
    doc.text(`Dirección: ${cfgDomicilio}`, lx, ly, { width: lw }); ly += 11;
    doc.text(`Localidad: ${cfgLocalidad} (${cfgCp}), ${cfgProvincia}, Argentina`, lx, ly, { width: lw }); ly += 11;
    if (cfgTelefono) { doc.text(`Teléfono: ${cfgTelefono}`, lx, ly, { width: lw }); ly += 11; }

    // ── Derecha: tipo de comprobante + CUIT + IIBB + actividades ───────────
    const rx = ctrX + ctrW + 7;
    const rw = x0 + W - rx - 5;
    doc.font("Helvetica-Bold").fontSize(11)
       .text(tipo.nombre, rx, y + 6, { width: rw });
    doc.font("Helvetica").fontSize(8);
    let ry = y + 22;
    doc.text(`Fecha: ${fDate(fechaEmision)}`, rx, ry, { width: rw }); ry += 11;
    doc.text(`Número: ${PV}-${NRO}`, rx, ry, { width: rw }); ry += 11;
    if (fechaVtoPago) { doc.text(`Vto. de Pago: ${fDate(fechaVtoPago)}`, rx, ry, { width: rw }); ry += 11; }
    if (operador) { doc.text(`Vendedor: ${operador}`, rx, ry, { width: rw }); ry += 11; }
    ry = Math.max(ry, y + 66);
    doc.text(`C.U.I.T.: ${cfgCuit}`, rx, ry, { width: rw }); ry += 11;
    doc.text(`Ingresos Brutos: ${cfgIibb}`, rx, ry, { width: rw }); ry += 11;
    doc.text(`Inicio de actividades: ${cfgInicio}`, rx, ry, { width: rw }); ry += 11;
    doc.font("Helvetica-Bold").fontSize(7.8)
       .text(cfgCondIva.toUpperCase(), rx, ry, { width: rw });
    doc.font("Helvetica");

    y += hdrH + 2;

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 2 — RECEPTOR (cliente)
    // ══════════════════════════════════════════════════════════════════════════
    const rcH = guestData ? 38 : 36;
    box(x0, y, W, rcH);

    const mid2 = x0 + W * 0.55;
    doc.moveTo(mid2, y).lineTo(mid2, y + rcH).strokeColor("#ccc").lineWidth(0.5).stroke();

    doc.font("Helvetica-Bold").fontSize(7.5).text("Datos del Cliente", x0 + 6, y + 4);
    doc.font("Helvetica").fontSize(7.8)
       .text(`Razón Social / Nombre: ${clienteRazonSocial}`, x0 + 6, y + 14, { width: mid2 - x0 - 10 })
       .text(`Domicilio: ${clienteDomicilio}`, x0 + 6, y + 24, { width: mid2 - x0 - 10 });

    let rvx = mid2 + 6;
    let rvy = y + 4;
    if (clienteCuit) {
      doc.text(`C.U.I.T.: ${clienteCuit}`, rvx, rvy, { width: x0 + W - rvx - 5 }); rvy += 11;
    } else if (clienteDni) {
      doc.text(`${clienteDniLabel}: ${clienteDni}`, rvx, rvy, { width: x0 + W - rvx - 5 }); rvy += 11;
    }
    doc.text(`I.V.A.: ${clienteCondicionIva}`, rvx, rvy, { width: x0 + W - rvx - 5 });

    y += rcH + 2;

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 2b — HUÉSPED (si hay datos de reserva)
    // ══════════════════════════════════════════════════════════════════════════
    if (guestData) {
      const ghH = 20;
      box(x0, y, W, ghH);

      doc.font("Helvetica-Bold").fontSize(7.5).text("Huésped:", x0 + 6, y + 6);
      doc.font("Helvetica").fontSize(7.8);

      const parts: string[] = [];
      if (guestData.guestName)     parts.push(guestData.guestName);
      if (guestData.guestDni)      parts.push(`D.N.I.: ${guestData.guestDni}`);
      if (guestData.roomNumber)    parts.push(`Habitación: ${guestData.roomNumber}`);
      if (guestData.checkInDate)   parts.push(`Llegada: ${fDate(guestData.checkInDate)}`);
      if (guestData.checkOutDate)  parts.push(`Salida: ${fDate(guestData.checkOutDate)}`);
      if (guestData.numberOfGuests) parts.push(`Pax: ${guestData.numberOfGuests}`);

      doc.text(parts.join("   "), x0 + 50, y + 6, { width: W - 56 });
      y += ghH + 2;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 3 — TABLA DE ITEMS
    // ══════════════════════════════════════════════════════════════════════════
    const tblHdr = 16;

    // ── Column layout ─────────────────────────────────────────────────────
    // discriminaIVA: Código | Descripción | Cant | P.Unit.(neto) | Subtotal(neto) | IVA% | TOTAL(bruto)
    // no discrimina: Código | Descripción | Cant | P.Unit.(bruto) | Total(bruto)
    type Col = { label: string; x: number; w: number; align: "left" | "right" | "center" };
    let cols: Col[];
    if (discriminaIVA) {
      cols = [
        { label: "Código",           x: x0,       w: 44,  align: "left"   },
        { label: "Producto / Servicio", x: x0+44,  w: 196, align: "left"   },
        { label: "Cant.",            x: x0+240,   w: 28,  align: "center" },
        { label: "P.Unitario",       x: x0+268,   w: 68,  align: "right"  },
        { label: "Subtotal",         x: x0+336,   w: 68,  align: "right"  },
        { label: "IVA",              x: x0+404,   w: 38,  align: "right"  },
        { label: "TOTAL",            x: x0+442,   w: 93,  align: "right"  },
      ];
    } else {
      cols = [
        { label: "Código",           x: x0,       w: 44,  align: "left"   },
        { label: "Producto / Servicio", x: x0+44,  w: 264, align: "left"   },
        { label: "Cant.",            x: x0+308,   w: 32,  align: "center" },
        { label: "P.Unitario",       x: x0+340,   w: 90,  align: "right"  },
        { label: "TOTAL",            x: x0+430,   w: 105, align: "right"  },
      ];
    }

    // Header row
    doc.rect(x0, y, W, tblHdr).fillColor("#e8e8e8").fill()
       .rect(x0, y, W, tblHdr).strokeColor("#aaa").lineWidth(0.5).stroke();
    doc.fillColor("#000").font("Helvetica-Bold").fontSize(7);
    for (const col of cols) {
      doc.text(col.label, col.x + 2, y + 4, { width: col.w - 4, align: col.align });
    }
    y += tblHdr;

    // Item rows
    const items: any[] = Array.isArray(factura.items) ? factura.items : [];
    doc.font("Helvetica").fontSize(7.5);

    for (const item of items) {
      const rowH = 14;
      // Break to a new page before items would overlap the footer zone
      if (y + rowH > FOOTER_TOP - 22) {
        doc.font("Helvetica-Oblique").fontSize(6.5).fillColor("#888")
           .text("/ continúa en página siguiente /", x0, y + 2, { width: W, align: "center" })
           .fillColor("#000");
        doc.addPage();
        y = 30;
        // Minimal continuation header
        box(x0, y, W, 18);
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#000")
           .text(`${tipo.nombre} ${tipo.letra}  ·  ${cfgRazonSocial}  ·  N° ${PV}-${NRO}  (hoja siguiente)`,
             x0 + 5, y + 5, { width: W - 10 });
        y += 26;
        // Repeat column header
        doc.rect(x0, y, W, tblHdr).fillColor("#e8e8e8").fill()
           .rect(x0, y, W, tblHdr).strokeColor("#aaa").lineWidth(0.5).stroke();
        doc.fillColor("#000").font("Helvetica-Bold").fontSize(7);
        for (const col of cols) {
          doc.text(col.label, col.x + 2, y + 4, { width: col.w - 4, align: col.align });
        }
        y += tblHdr;
      }

      box(x0, y, W, rowH, "#ccc");

      const cod   = deriveCode(item.descripcion ?? "", item.codigo);
      const desc  = item.descripcion ?? "";
      const cant  = item.cantidad ?? 1;
      const neto  = $n(item.subtotalNeto ?? item.subtotal ?? 0);
      const bruto = $n(item.subtotal ?? 0);
      const alicPct = item.alicuotaIva === "21" ? 21 : item.alicuotaIva === "10.5" ? 10.5 : 0;
      const unitNeto = cant > 0 ? neto / cant : 0;

      doc.text(cod,  cols[0].x + 2, y + 3, { width: cols[0].w - 4, align: "left" });
      doc.text(desc, cols[1].x + 2, y + 3, { width: cols[1].w - 4, align: "left" });
      doc.text(String(cant), cols[2].x + 2, y + 3, { width: cols[2].w - 4, align: "center" });

      if (discriminaIVA) {
        doc.text(`$${fPeso(unitNeto)}`, cols[3].x + 2, y + 3, { width: cols[3].w - 4, align: "right" });
        doc.text(`$${fPeso(neto)}`,     cols[4].x + 2, y + 3, { width: cols[4].w - 4, align: "right" });
        const alicLabel = alicPct > 0 ? `${alicPct}%` : (item.alicuotaIva === "exento" ? "Exento" : "—");
        doc.text(alicLabel,             cols[5].x + 2, y + 3, { width: cols[5].w - 4, align: "right" });
        doc.text(`$${fPeso(bruto)}`,    cols[6].x + 2, y + 3, { width: cols[6].w - 4, align: "right" });
      } else {
        const grossUnit = cant > 0 ? bruto / cant : 0;
        doc.text(`$${fPeso(grossUnit)}`, cols[3].x + 2, y + 3, { width: cols[3].w - 4, align: "right" });
        doc.text(`$${fPeso(bruto)}`,     cols[4].x + 2, y + 3, { width: cols[4].w - 4, align: "right" });
      }
      y += rowH;
    }

    y += 6;

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 4 — Excepción IVA (solo FA/FM)
    // ══════════════════════════════════════════════════════════════════════════
    if (discriminaIVA) {
      doc.font("Helvetica-Oblique").fontSize(7).fillColor("#444")
         .text("Excepción Cómputo IVA Crédito Fiscal — Motivo Excepción: Locador / Prestador", x0, y, { width: W })
         .fillColor("#000");
      y += 12;
    }

    // ── Snap footer to bottom of page ─────────────────────────────────────
    if (y < FOOTER_TOP) y = FOOTER_TOP;

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 5 — FORMAS DE PAGO + OTROS TRIBUTOS + TOTALES
    // Layout: [left: pago + tributos] [right: totales]
    // ══════════════════════════════════════════════════════════════════════════
    const PAGO_LABELS: Record<string, string> = {
      efectivo: "Efectivo", transferencia: "Depósito / Transf.", echeq: "eCheq",
      cheque: "Cheque", tarjeta: "Tarjeta Cto.", debito: "Tarjeta Dbo.",
      mercadopago: "Mercado Pago", compensacion: "Compensación",
      cuenta_corriente: "Cta. Corriente", adelanto: "Adelantos", otro: "Otros",
      retencion: "Retención",
    };

    // Grid de formas de pago
    const allMethods = [
      { key: "efectivo",      label: "Efectivo" },
      { key: "tarjeta",       label: "T.Crédito" },
      { key: "mercadopago",   label: "Mercado Pago" },
      { key: "adelanto",      label: "Adelantos" },
      { key: "debito",        label: "T.Débito" },
      { key: "transferencia", label: "Depósitos" },
      { key: "cheque",        label: "Cheques" },
      { key: "cuenta_corriente", label: "Cta. Corriente" },
      { key: "retencion",     label: "Retención" },
    ];

    // Determine amounts
    const pagoAmounts = getInvoicePaymentAmounts(
      cashFormaPago,
      cashFormaPagoDetalle,
      montoTotal,
    );

    const pagoSectionW = Math.floor(W * 0.55);
    const totalsSectionW = W - pagoSectionW;
    const totX = x0 + pagoSectionW;

    // ── Formas de pago: grid 3 columnas × 3 filas ─────────────────────────
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#000")
       .text("Formas de Pago", x0, y);
    y += 10;

    const cols3 = 3;
    const cellW = Math.floor(pagoSectionW / cols3);
    const cellH = 13;

    // Draw 3 rows of payment methods (7 methods → rows of 3,3,1)
    for (let i = 0; i < allMethods.length; i++) {
      const col = i % cols3;
      const row = Math.floor(i / cols3);
      const px = x0 + col * cellW;
      const py = y + row * cellH;
      const m  = allMethods[i];
      doc.font("Helvetica").fontSize(7.2)
         .text(`${m.label}`, px + 2, py + 2, { width: cellW * 0.52 - 2 })
         .text(`$${fPeso(pagoAmounts[m.key])}`, px + cellW * 0.52, py + 2, { width: cellW * 0.46, align: "right" });
    }
    const pagoGridH = Math.ceil(allMethods.length / cols3) * cellH + 2;
    box(x0, y, pagoSectionW, pagoGridH, "#ccc");
    y += pagoGridH;

    // ── Otros Tributos ─────────────────────────────────────────────────────
    doc.font("Helvetica-Bold").fontSize(7.5).text("Otros Tributos", x0, y + 3);
    y += 12;
    const retGanancias = retenciones?.ganancias ?? 0;
    const retIva       = retenciones?.iva       ?? 0;
    const retIibb      = retenciones?.iibb      ?? 0;
    const otrosTribTotal = retGanancias + retIva + retIibb + (retenciones?.suss || 0) + (retenciones?.thispys || 0) + (retenciones?.otros || 0);
    const trib = [
      ["Per./Ret. Imp. Ganancias", retGanancias > 0 ? fPeso(retGanancias) : "0,00"],
      ["Per./Ret. de IVA",         retIva       > 0 ? fPeso(retIva)       : "0,00"],
      ...visibleExtraRetentions.map(([label, amount]) => [label, fPeso(amount)]),
      ["Importe Otros Tributos",   otrosTribTotal > 0 ? fPeso(otrosTribTotal) : "0,00"],
    ];
    const tribH = trib.length * 12 + 4;
    box(x0, y, pagoSectionW, tribH, "#ccc");
    for (let i = 0; i < trib.length; i++) {
      doc.font("Helvetica").fontSize(7.2)
         .text(trib[i][0], x0 + 4, y + 3 + i * 12, { width: pagoSectionW * 0.7 })
         .text(trib[i][1], x0 + pagoSectionW * 0.7, y + 3 + i * 12, { width: pagoSectionW * 0.28, align: "right" });
    }

    // ── Totales (columna derecha, alineada con las secciones de pago) ──────
    const totW = totalsSectionW - 4;
    let ty = y - pagoGridH - 12; // align top with formas de pago label

    // Moneda
    doc.font("Helvetica").fontSize(7).fillColor("#555")
       .text("Moneda: ($a) PESO ARGENTINO", totX + 4, ty + 3, { width: totW - 4 })
       .fillColor("#000");
    ty += 13;

    // Totales individuales
    doc.font("Helvetica").fontSize(8);
    const totRows: [string, number][] = [];
    if (discriminaIVA && montoNeto !== 0)      totRows.push(["Importe Neto Gravado", montoNeto]);
    if (discriminaIVA && montoExento !== 0)    totRows.push(["Importe Exento",       montoExento]);
    if (discriminaIVA && montoNoGravado !== 0) totRows.push(["Importe No Gravado",   montoNoGravado]);
    if (discriminaIVA && montoIva21 !== 0)     totRows.push(["IVA 21%",              montoIva21]);
    if (discriminaIVA && montoIva105 !== 0)    totRows.push(["IVA 10.5%",            montoIva105]);
    if (isTurismoReintegro) {
      totRows.push(["Neto gravado",                              montoNoGravado]);
      totRows.push(["IVA 21%",                                   turismoIva]);
      totRows.push(["Reintegro Decreto 1043/2016",               -turismoIva]);
    }

    for (const [label, val] of totRows) {
      doc.text(label, totX + 4, ty, { width: totW * 0.55 });
      doc.text(`$${fPeso(val)}`, totX + totW * 0.55, ty, { width: totW * 0.43, align: "right" });
      ty += 13;
      hline(ty - 2, totX, totW, "#eee");
    }

    // Importe Total (highlighted)
    doc.rect(totX, ty - 2, totW, 18).fillColor("#e8e8e8").fill()
       .rect(totX, ty - 2, totW, 18).strokeColor("#aaa").lineWidth(0.5).stroke();
    doc.fillColor("#000").font("Helvetica-Bold").fontSize(9.5)
       .text("IMPORTE TOTAL", totX + 4, ty + 2, { width: totW * 0.55 })
       .text(`$${fPeso(montoTotal)}`, totX + totW * 0.55, ty + 2, { width: totW * 0.43, align: "right" });
    ty += 20;

    // bottom of pago/tributos section
    y += tribH;

    // Align y with the lower of totals or tributos
    y = Math.max(y, ty) + 6;

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 6 — MONTO EN PALABRAS
    // ══════════════════════════════════════════════════════════════════════════
    doc.font("Helvetica-Oblique").fontSize(8).fillColor("#222")
       .text(montoEnPalabras(montoTotal), x0, y, { width: W })
       .fillColor("#000");
    y += 14;

    if (transparenciaFiscal) {
      const ivaContenido = montoIva21 + montoIva105;
      box(x0, y, W, 30, "#9ca3af");
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#111827")
        .text("Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)", x0 + 6, y + 5, { width: W - 12 });
      doc.font("Helvetica").fontSize(7.5)
        .text("IVA contenido", x0 + 6, y + 17, { width: W * 0.55 })
        .font("Helvetica-Bold")
        .text(`$${fPeso(ivaContenido)}`, x0 + W * 0.62, y + 17, { width: W * 0.35, align: "right" });
      doc.fillColor("#000");
      y += 34;
    }

    if (isTurismoReintegro) {
      box(x0, y, W, 30, "#9ca3af");
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#111827")
        .text("Alcanzada por el beneficio de reintegro del IVA — Decreto 1043/2016", x0 + 6, y + 5, { width: W - 12 });
      doc.font("Helvetica").fontSize(7.5)
        .text("IVA reintegrado", x0 + 6, y + 17, { width: W * 0.55 })
        .font("Helvetica-Bold")
        .text(`$${fPeso(turismoIva)}`, x0 + W * 0.62, y + 17, { width: W * 0.35, align: "right" });
      doc.fillColor("#000");
      y += 34;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 7 — Nota de Crédito / Anulación (si aplica)
    // ══════════════════════════════════════════════════════════════════════════
    if (notaCredito) {
      const ncTipo  = TIPO_LABELS[notaCredito.tipoComprobante] ?? { nombre: "NOTA DE CRÉDITO", letra: "?", codigo: "000" };
      const ncPV    = padNum(Number(notaCredito.puntoVenta), 4);
      const ncNRO   = padNum(Number(notaCredito.numero), 8);
      const ncLabel = `${ncTipo.nombre} ${ncTipo.letra} N° ${ncPV}-${ncNRO} (${fDate(notaCredito.fechaEmision)})`;
      const saldoNeto = montoTotal - $n(notaCredito.montoTotal);

      y += 4;
      const txL2 = x0 + W - 200; const tw2 = 196;
      doc.rect(txL2 - 4, y - 2, tw2 + 8, 16).fillColor("#fff3e0").fill()
         .rect(txL2 - 4, y - 2, tw2 + 8, 16).strokeColor("#e65100").lineWidth(0.5).stroke();
      doc.fillColor("#bf360c").font("Helvetica-Bold").fontSize(7.5)
         .text("ANULACIÓN NC:", txL2, y + 1, { width: tw2 * 0.55 });
      doc.font("Helvetica").fontSize(7)
         .text(`− $${fPeso(notaCredito.montoTotal)}`, txL2 + tw2 * 0.55, y + 1, { width: tw2 * 0.43, align: "right" });
      y += 16;
      doc.font("Helvetica-Oblique").fontSize(6.5)
         .text(ncLabel, txL2, y, { width: tw2 });
      y += 12;

      const netColor = saldoNeto <= 0.01 ? "#2e7d32" : "#c62828";
      doc.rect(txL2 - 4, y - 2, tw2 + 8, 18).fillColor(saldoNeto <= 0.01 ? "#e8f5e9" : "#ffebee").fill()
         .rect(txL2 - 4, y - 2, tw2 + 8, 18).strokeColor(netColor).lineWidth(0.5).stroke();
      doc.fillColor(netColor).font("Helvetica-Bold").fontSize(9)
         .text("SALDO NETO", txL2, y + 2, { width: tw2 * 0.55 })
         .text(`$${fPeso(Math.max(saldoNeto, 0))}`, txL2 + tw2 * 0.55, y + 2, { width: tw2 * 0.43, align: "right" });
      doc.fillColor("#000").lineWidth(0.5);
      y += 22;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 8 — Comprobante ficticio warning
    // ══════════════════════════════════════════════════════════════════════════
    if (modoFicticio) {
      y += 4;
      doc.font("Helvetica").fontSize(7).fillColor("#cc0000")
         .text("⚠ COMPROBANTE FICTICIO — NO VÁLIDO FISCALMENTE — SOLO USO INTERNO / PRUEBAS", x0, y, { align: "center", width: W })
         .fillColor("#000");
      y += 12;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // SECCIÓN 9 — CONDICIÓN DE VENTA + OBSERVACIONES ARCA + CAE
    // ══════════════════════════════════════════════════════════════════════════
    if (y > 780) { doc.addPage(); y = 40; }

    const condVenta = getInvoiceSaleCondition(factura);

    // CAE box (two-column: left = ARCA info, right = Condición de Venta)
    const caeH = 64;
    box(x0, y, W, caeH);
    doc.moveTo(x0 + W * 0.66, y).lineTo(x0 + W * 0.66, y + caeH).strokeColor("#ccc").lineWidth(0.5).stroke();

    if (qrBuffer) doc.image(qrBuffer, x0 + 5, y + 5, { fit: [54, 54] });
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#333")
       .text("Observaciones ARCA: Comprobante Autorizado", x0 + 65, y + 8, { width: W * 0.52 })
       .fillColor("#000").font("Helvetica").fontSize(8)
       .text(`CAE Nº: ${cae ?? "—"}`, x0 + 65, y + 25, { width: W * 0.52 })
       .text(`Fecha Venc. CAE: ${fDate(caeFechaVto)}`, x0 + 65, y + 41, { width: W * 0.52 });

    doc.font("Helvetica-Bold").fontSize(7.5)
       .text("Condición de Venta:", x0 + W * 0.68, y + 15, { width: W * 0.3 })
       .font("Helvetica").fontSize(8)
       .text(condVenta, x0 + W * 0.68, y + 31, { width: W * 0.3 });

    y += caeH + 2;

    const checkoutDiscount = checkoutDiscountFromInvoice(factura);
    const discountNote = checkoutDiscount
      ? `Total original $${checkoutDiscount.originalTotal.toFixed(2)} · Descuento $${checkoutDiscount.amount.toFixed(2)} · Total final $${montoTotal.toFixed(2)}. Motivo: ${checkoutDiscount.reason}` : "";
    doc.font("Helvetica").fontSize(7.5);
    const observationsHeight = discountNote ? Math.max(22, doc.heightOfString(discountNote, { width: W - 90 }) + 14) : 22;
    if (y + observationsHeight + 20 > doc.page.height - 20) { doc.addPage(); y = 42; }
    box(x0, y, W, observationsHeight);
    doc.font("Helvetica-Bold").fontSize(7.5).text("Observaciones:", x0 + 6, y + 7);
    if (discountNote) doc.font("Helvetica").text(discountNote, x0 + 82, y + 7, { width: W - 90 });
    y += observationsHeight;

    // Footer timestamp
    const _ts = formatArgentinaDateTime(new Date());
    doc.fontSize(6).font("Helvetica").fillColor("#aaaaaa")
       .text(`Generado el ${_ts} | ${cfgRazonSocial}`, x0, y + 4, { align: "center", width: W })
       .fillColor("#000");

    if (groupComposition) {
      doc.addPage();
      let detailY = 42;
      doc.font("Helvetica-Bold").fontSize(14).fillColor("#111827")
        .text("COMPOSICIÓN DEL COMPROBANTE GRUPAL", x0, detailY, { width: W });
      detailY += 22;
      doc.font("Helvetica").fontSize(8).fillColor("#4b5563")
        .text(
          `Anexo de ${tipo.nombre} ${tipo.letra} ${PV}-${NRO}. Los importes corresponden exactamente a las fuentes fiscales asignadas al comprobante.`,
          x0,
          detailY,
          { width: W },
        );
      detailY += 28;

      if (groupComposition.unavailableReason) {
        doc.rect(x0, detailY, W, 42).fillColor("#fff7ed").fill();
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#9a3412")
          .text("Desglose histórico no disponible", x0 + 8, detailY + 7, { width: W - 16 });
        doc.font("Helvetica").fontSize(8).fillColor("#7c2d12")
          .text(groupComposition.unavailableReason, x0 + 8, detailY + 21, { width: W - 16 });
        detailY += 54;
      }

      for (const section of groupComposition.sections) {
        if (detailY > 730) {
          doc.addPage();
          detailY = 42;
        }
        doc.rect(x0, detailY, W, 20).fillColor("#f3f4f6").fill();
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#111827")
          .text(section.label, x0 + 7, detailY + 6, { width: W - 130 })
          .text(`$${fPeso(section.total)}`, x0 + W - 115, detailY + 6, { width: 108, align: "right" });
        detailY += 24;

        for (const line of section.lines) {
          const concept = `${line.destination} — ${line.concept}`;
          const rowHeight = Math.max(16, doc.heightOfString(concept, { width: W - 130 }) + 6);
          if (detailY + rowHeight > 770) {
            doc.addPage();
            detailY = 42;
          }
          doc.font("Helvetica").fontSize(8).fillColor("#374151")
            .text(concept, x0 + 8, detailY + 3, { width: W - 130 })
            .text(`$${fPeso(line.amount)}`, x0 + W - 115, detailY + 3, { width: 108, align: "right" });
          doc.moveTo(x0 + 8, detailY + rowHeight - 1)
            .lineTo(x0 + W - 8, detailY + rowHeight - 1)
            .lineWidth(0.25)
            .strokeColor("#d1d5db")
            .stroke();
          detailY += rowHeight;
        }
        detailY += 8;
      }

      if (detailY > 748) {
        doc.addPage();
        detailY = 42;
      }
      doc.moveTo(x0, detailY).lineTo(x0 + W, detailY).lineWidth(1).strokeColor("#111827").stroke();
      detailY += 8;
      doc.font("Helvetica-Bold").fontSize(10).fillColor("#111827")
        .text(groupComposition.unavailableReason ? "TOTAL DEL COMPROBANTE" : "TOTAL FISCAL DESGLOSADO", x0, detailY, { width: W - 130 })
        .text(`$${fPeso(groupComposition.total)}`, x0 + W - 115, detailY, { width: 108, align: "right" });
    }

    if (factura.estado === "anulada" && isNonFiscalDocument(tipoKey)) stampEliminatedDocument(doc);
    doc.end();
  });
}

// ── Voucher y Resumen (sin cambios) ─────────────────────────────────────────

export interface VoucherHabitacionData {
  eliminated?: boolean;
  numero: number;
  puntoVenta: number;
  fechaEmision: string;
  reservationCode: string | null;
  guestName: string;
  roomNumber: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  roomRate: number;
  roomTotal: number;
  charges: Array<{ description: string; date: string; amount: string; category?: string }>;
  payments: Array<{ date: string; method: string; amount: string; reference?: string | null; notes?: string | null }>;
  adjustments?: Array<{ description: string; date: string; amount: string }>;
  invoices?: Array<{
    tipo_comprobante: string;
    punto_venta: number;
    numero: number;
    fecha_emision: string;
    monto_total: string | number;
    monto_acreditado?: string | number | null;
    estado?: string | null;
  }>;
  grandTotal: number;
  totalPayments: number;
  balance: number;
  netInvoiced?: number;
  documentedTotal?: number;
  hasRoomVoucher?: boolean;
  availableAdvance?: number;
  pendingBilling?: number;
  historicalPayments?: number;
  newCollectionNeeded?: number;
  printedAt?: string;
}

type VoucherHabitacionPdfOptions = {
  title?: string;
  showVoucherNumber?: boolean;
};

export async function generarVoucherHabitacionPDF(
  data: VoucherHabitacionData,
  config: any,
  options: VoucherHabitacionPdfOptions = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 30, size: "A4", bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end",  () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W  = 535;
    const x0 = 30;

    const NAVY = "#1e3a5f";
    const GOLD = "#c9a227";
    const LIGHT_BLUE = "#e8f0fe";

    function hline(y: number) {
      doc.moveTo(x0, y).lineTo(x0 + W, y).strokeColor("#ccc").lineWidth(0.5).stroke();
    }

    // ── Header ─────────────────────────────────────────────────────────────
    const margin = 30;
    let y = margin;

    doc.rect(x0, y, W, 80).fillColor(NAVY).fill();
    doc.fillColor("white").font("Helvetica-Bold").fontSize(22)
       .text(config?.razonSocial ?? "MARAN S.A.", x0 + 16, y + 14, { width: W / 2 - 16 });
    doc.font("Helvetica").fontSize(8).fillColor("#ccc")
       .text(config?.domicilioComercial ?? "", x0 + 16, y + 42)
       .text(`${config?.localidad ?? ""}, ${config?.provincia ?? ""}`, x0 + 16, y + 53);

    doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(18)
       .text(options.title ?? "COMPROBANTE DE ESTADÍA", x0 + W / 2, y + 16, { width: W / 2 - 8, align: "right" });
    doc.fillColor("white").font("Helvetica").fontSize(9);
    if (options.showVoucherNumber !== false) {
      doc.text(`N° ${String(data.puntoVenta).padStart(4, "0")}-${String(data.numero).padStart(8, "0")}`, x0 + W / 2, y + 44, { width: W / 2 - 8, align: "right" })
         .text(`Emitido: ${fDate(data.fechaEmision)}`, x0 + W / 2, y + 57, { width: W / 2 - 8, align: "right" });
    } else {
      doc.text(`Emitido: ${data.printedAt ?? fDate(data.fechaEmision)}`, x0 + W / 2, y + 48, { width: W / 2 - 8, align: "right" });
    }

    y += 90;

    // ── Guest info card ────────────────────────────────────────────────────
    doc.rect(x0, y, W, 70).fillColor(LIGHT_BLUE).fill()
       .rect(x0, y, W, 70).strokeColor("#90b4d4").lineWidth(0.5).stroke();
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(10)
       .text(data.guestName || "Huésped", x0 + 16, y + 10, { width: W / 2 - 16 });
    if (data.reservationCode) {
      doc.fillColor("#555").font("Helvetica").fontSize(8)
         .text(`Código: ${data.reservationCode}`, x0 + 16, y + 24);
    }

    const infoItems = [
      { label: "Habitación", value: data.roomNumber || "—" },
      { label: "Check-in",   value: fDate(data.checkInDate) },
      { label: "Check-out",  value: fDate(data.checkOutDate) },
      { label: "Noches",     value: String(data.nights) },
    ];
    const colW4 = W / 4;
    for (let i = 0; i < infoItems.length; i++) {
      const ix = x0 + i * colW4;
      doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(8)
         .text(infoItems[i].label, ix + 8, y + 38, { width: colW4 - 8 });
      doc.fillColor("#000").font("Helvetica").fontSize(9)
         .text(infoItems[i].value, ix + 8, y + 50, { width: colW4 - 8 });
    }
    y += 80;

    // ── Room rate row ──────────────────────────────────────────────────────
    doc.font("Helvetica-Bold").fontSize(9).fillColor(NAVY)
       .text("Tarifa habitación:", x0, y + 4, { width: W * 0.6 });
    doc.font("Helvetica").fontSize(9).fillColor("#000")
       .text(`$${fPeso(data.roomRate)}/noche × ${data.nights} = $${fPeso(data.roomTotal)}`, x0 + W * 0.6, y + 4, { width: W * 0.4, align: "right" });
    y += 20; hline(y); y += 4;

    // ── Charges table ──────────────────────────────────────────────────────
    if (data.charges.length > 0) {
      doc.rect(x0, y, W, 18).fillColor("#f0f0f0").fill()
         .rect(x0, y, W, 18).strokeColor("#ccc").lineWidth(0.5).stroke();
      doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(7.5)
         .text("FECHA",  x0 + 4,       y + 5, { width: 60 })
         .text("DETALLE", x0 + 68,     y + 5, { width: 320 })
         .text("IMPORTE", x0 + W - 80, y + 5, { width: 76, align: "right" });
      y += 18;

      for (const charge of data.charges) {
        if (y > 720) { doc.addPage(); y = 40; }
        doc.rect(x0, y, W, 14).strokeColor("#eee").stroke();
        doc.fillColor("#000").font("Helvetica").fontSize(7.5)
           .text(fDate(charge.date), x0 + 4, y + 3, { width: 60 })
           .text(charge.description, x0 + 68, y + 3, { width: 320 })
           .text(`$${fPeso(charge.amount)}`, x0 + W - 80, y + 3, { width: 76, align: "right" });
        y += 14;
      }
      hline(y); y += 6;
    }

    // ── Adjustments (void) ─────────────────────────────────────────────────
    if (data.adjustments && data.adjustments.length > 0) {
      doc.fillColor("#c62828").font("Helvetica-Bold").fontSize(8).text("Ajustes / Anulaciones:", x0, y);
      y += 14;
      for (const adj of data.adjustments) {
        doc.fillColor("#c62828").font("Helvetica").fontSize(7.5)
           .text(fDate(adj.date), x0 + 4, y, { width: 60 })
           .text(adj.description, x0 + 68, y, { width: 300 })
           .text(`-$${fPeso(adj.amount)}`, x0 + W - 80, y, { width: 76, align: "right" });
        y += 12;
      }
      hline(y); y += 6;
    }

    // ── Total grande ───────────────────────────────────────────────────────
    doc.rect(x0, y, W, 26).fillColor(NAVY).fill();
    doc.fillColor("white").font("Helvetica-Bold").fontSize(12)
       .text("TOTAL", x0 + 16, y + 7, { width: W / 2 })
       .text(`$${fPeso(data.grandTotal)}`, x0 + W / 2, y + 7, { width: W / 2 - 16, align: "right" });
    y += 30;

    // ── Payments ───────────────────────────────────────────────────────────
    const PAGO_LABELS2: Record<string, string> = {
      efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta de crédito",
      debito: "Tarjeta de débito", cheque: "Cheque", echeq: "eCheq",
      mercadopago: "Mercado Pago", compensacion: "Compensación",
      cuenta_corriente: "Cuenta Corriente", adelanto: "Adelanto",
    };

    if (data.payments.length > 0) {
      doc.font("Helvetica-Bold").fontSize(9).fillColor(NAVY).text("Pagos registrados:", x0, y + 4);
      y += 18;
      for (const pago of data.payments) {
        doc.fillColor("#000").font("Helvetica").fontSize(8)
           .text(fDate(pago.date), x0 + 4, y, { width: 60 })
           .text(PAGO_LABELS2[pago.method] ?? pago.method, x0 + 68, y, { width: 200 })
           .text(pago.reference ? `Ref: ${pago.reference}` : "", x0 + 280, y, { width: 150 })
           .text(`$${fPeso(pago.amount)}`, x0 + W - 80, y, { width: 76, align: "right" });
        y += 14;
      }
      hline(y); y += 6;
    }

    if (data.invoices && data.invoices.length > 0) {
      if (y > 665) { doc.addPage(); y = 40; }
      doc.font("Helvetica-Bold").fontSize(9).fillColor(NAVY).text("Historial fiscal:", x0, y + 4);
      y += 18;
      for (const invoice of data.invoices) {
        if (y > 720) { doc.addPage(); y = 40; }
        const isCredit = invoice.tipo_comprobante.startsWith("NC");
        const total = $n(invoice.monto_total);
        const credited = $n(invoice.monto_acreditado);
        const detail = !isCredit && credited > 0
          ? `Acreditado $${fPeso(credited)} · Neto $${fPeso(Math.max(0, total - credited))}`
          : invoice.estado === "anulada" ? (isNonFiscalDocument(invoice.tipo_comprobante) ? "Comprobante eliminado" : "Anulada fiscalmente") : "";
        doc.fillColor(isCredit ? "#c62828" : "#000").font("Helvetica").fontSize(7.5)
           .text(fDate(invoice.fecha_emision), x0 + 4, y, { width: 60 })
           .text(`${invoice.tipo_comprobante} ${padNum(invoice.punto_venta, 4)}-${padNum(invoice.numero, 8)}`, x0 + 68, y, { width: 145 })
           .text(detail, x0 + 218, y, { width: 220 })
           .text(`${isCredit ? "-" : ""}$${fPeso(total)}`, x0 + W - 80, y, { width: 76, align: "right" });
        y += 14;
      }
      hline(y); y += 6;
    }

    if (data.netInvoiced !== undefined || data.pendingBilling !== undefined) {
      if (y > 690) { doc.addPage(); y = 40; }
       doc.rect(x0, y, W, 58).fillColor("#e8f0fe").fill()
          .rect(x0, y, W, 58).strokeColor("#90b4d4").lineWidth(0.5).stroke();
      doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(8)
         .text(`${data.hasRoomVoucher ? "Comprobantes emitidos (neto)" : "Facturado neto"}: $${fPeso(data.documentedTotal ?? data.netInvoiced ?? 0)}`, x0 + 10, y + 7, { width: W / 2 - 15 })
         .text(`Anticipo disponible: $${fPeso(data.availableAdvance ?? 0)}`, x0 + W / 2, y + 7, { width: W / 2 - 10, align: "right" })
          .text(`${data.hasRoomVoucher ? "Pendiente de comprobante" : "Pendiente de facturación (bruto)"}: $${fPeso(data.pendingBilling ?? 0)}`, x0 + 10, y + 23, { width: W - 20 })
          .text(`Cobros históricos: $${fPeso(data.historicalPayments ?? data.totalPayments)}`, x0 + 10, y + 39, { width: W / 2 - 15 })
          .text(`Nuevo cobro requerido: $${fPeso(data.newCollectionNeeded ?? data.balance)}`, x0 + W / 2, y + 39, { width: W / 2 - 10, align: "right" });
       y += 64;
    }

    // ── Balance ────────────────────────────────────────────────────────────
    const balColor = data.balance > 0.5 ? "#c62828" : "#2e7d32";
    doc.rect(x0, y, W, 24).fillColor(data.balance > 0.5 ? "#ffebee" : "#e8f5e9").fill()
       .rect(x0, y, W, 24).strokeColor(balColor).lineWidth(0.5).stroke();
    doc.fillColor(balColor).font("Helvetica-Bold").fontSize(11)
       .text(data.balance > 0.5 ? "SALDO PENDIENTE" : "✓ SALDADO", x0 + 12, y + 6, { width: W / 2 });
    if (Math.abs(data.balance) > 0.5) {
      doc.text(`$${fPeso(Math.abs(data.balance))}`, x0 + W / 2, y + 6, { width: W / 2 - 12, align: "right" });
    }
    y += 28;

    // ── Footer ─────────────────────────────────────────────────────────────
    const _ts = formatArgentinaDateTime(new Date());
    doc.font("Helvetica").fontSize(6).fillColor("#aaaaaa")
       .text(`Generado el ${_ts} | ${config?.razonSocial ?? "Maran Suites & Towers"}`, x0, y + 8, { align: "center", width: W });

    if (data.eliminated) stampEliminatedDocument(doc);
    doc.end();
  });
}

// ── Resumen de cuenta de habitación ─────────────────────────────────────────
export async function generarResumenCuentaPDF(data: any, config: any): Promise<Buffer> {
  return generarVoucherHabitacionPDF({
    numero: 0,
    puntoVenta: 0,
    fechaEmision: String(data.checkInDate || ""),
    ...data,
  }, config, {
    title: "RESUMEN DE CUENTA",
    showVoucherNumber: false,
  });
}
