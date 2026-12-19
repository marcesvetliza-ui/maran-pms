import { readPropertyDocumentBranding } from "./propertyDocumentBranding";
import { sircarLine, sircarAlicuota } from './sircar';
import { addPurchaseIvaModelSheet } from "./libro-iva-compras-excel";
import {registerPurchaseReportRoutes} from "./purchase-invoice-report";
import {registerReceivedRetentionReportRoutes} from "./received-retention-report";
import { purchaseDocumentLabel } from "@shared/purchase-remito";
import type { Express } from "express";
import { db } from "./db";
import { sql } from "drizzle-orm";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { requireAuth } from "./auth";
import { formatArgentinaDate, formatArgentinaDateTime, formatArgentinaFilenameTimestamp } from "./utils/argentinaDateTime";
import { TIPOS_CBT_WSFE } from "./billing/invoiceService";

// ─── Hotel Constants ──────────────────────────────────────────────────────────
const H = {
  nombre: "Hotel Spa Maran Suites & Towers",
  empresa: "Maran S.A.",
  cuit: "33-68110008-9",
  domicilio: "Alameda de la Federacion 698",
  localidad: "Parana - Entre Rios (3100)",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const $n = (v: any) => parseFloat(v ?? 0) || 0;

function fDate(d: string | Date | null | undefined): string {
  if (!d) return "";
  return formatArgentinaDate(d);
}

function fPeso(n: number): string {
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function nowStr(): string {
  return formatArgentinaFilenameTimestamp();
}

function pad(v: any, len: number, char = " ", right = false): string {
  const s = String(v ?? "");
  return right ? s.slice(0, len).padEnd(len, char) : s.slice(0, len).padStart(len, char);
}

async function genPDF(fn: (doc: InstanceType<typeof PDFDocument>) => void, hotelName = "Hotel Maran Suites & Towers"): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    fn(doc);
    const ts = formatArgentinaDateTime(new Date());
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 10;
    doc.fontSize(6.5).font("Helvetica").fillColor("#aaaaaa")
      .text(`Generado el ${ts} | ${hotelName}`, 40, doc.page.height - 22, { align: "center", width: 515 });
    doc.page.margins.bottom = bottomMargin;
    doc.end();
  });
}

function pdfHeader(doc: InstanceType<typeof PDFDocument>, title: string, lines: string[] = []) {
  doc.font("Helvetica-Bold").fontSize(10).text(H.nombre, { align: "center" });
  doc.font("Helvetica").fontSize(9)
    .text(`${H.empresa} - CUIT ${H.cuit}`, { align: "center" })
    .text(`${H.domicilio} - ${H.localidad}`, { align: "center" })
    .moveDown(0.4);
  doc.font("Helvetica-Bold").fontSize(11).text(title, { align: "center", underline: true }).moveDown(0.3);
  doc.font("Helvetica").fontSize(9);
  lines.forEach((l) => doc.text(l));
  doc.text(`Fecha: ${fDate(new Date())}`, { align: "right" }).moveDown(0.5);
}

// ─── SIRCAR ───────────────────────────────────────────────────────────────────

// ─── IVA tipo codes ───────────────────────────────────────────────────────────

function tipoInfo(tipo: string) {
  const m: Record<string, { arca: string; codcom: string; label: string }> = {
    "FACT-A":        { arca: "001", codcom: "1",   label: "PROV FACT -A-" },
    "FACT-B":        { arca: "002", codcom: "2",   label: "PROV FACT -B-" },
    "FACT-C":        { arca: "002", codcom: "2",   label: "PROV FACT -C-" },
    // Confirmado con ARCA: el Recibo C es un tipo de comprobante propio (no
    // una factura) pero se trata igual que Factura C a los fines fiscales —
    // sin discriminar IVA. Mismo bucket arca/codcom que FACT-C acá, ya que
    // este export ya agrupa las letras de una misma clase de comprobante.
    "RECIBO-C":      { arca: "002", codcom: "2",   label: "PROV RECIBO -C-" },
    "FACT-M":        { arca: "051", codcom: "2",   label: "PROV FACT -M-" },
    "NC-A":          { arca: "003", codcom: "3",   label: "PROV N.CRED -A-" },
    "NC-B":          { arca: "003", codcom: "3",   label: "PROV N.CRED -B-" },
    "NC-C":          { arca: "003", codcom: "3",   label: "PROV N.CRED -C-" },
    "NC-M":          { arca: "053", codcom: "3",   label: "PROV N.CRED -M-" },
    // codcom "4" sigue el mismo patrón que esta tabla ya usa para NC (un
    // bucket propio, compartido entre letras) — no confirmado todavía con el
    // código real del sistema contable externo del usuario.
    "ND-A":          { arca: "004", codcom: "4",   label: "PROV N.DEB -A-" },
    "ND-B":          { arca: "004", codcom: "4",   label: "PROV N.DEB -B-" },
    "ND-C":          { arca: "004", codcom: "4",   label: "PROV N.DEB -C-" },
    "RESUMEN-BANCO": { arca: "099", codcom: "183", label: "PROV RESUMEN BANCOS" },
    "LIQ-TARJETA":   { arca: "011", codcom: "195", label: "PROV LIQ TARJETA" },
  };
  return m[tipo] || { arca: "001", codcom: "1", label: tipo };
}

// Código AFIP "Condición IVA del Receptor" (tabla CondicionIVAReceptorId,
// WSFEv1 RG 4291) usado en los archivos de Libro IVA Digital. La tabla real
// es 1=Responsable Inscripto, 4=Exento, 5=Consumidor Final, 6=Monotributo,
// 7=No Categorizado (Extranjero, el que usa Factura T) — la versión anterior
// tenía Monotributo y Exento invertidos (4↔6), mandaba Consumidor Final al
// código 6 en vez de 5, y "No Categorizado" no matcheaba nada y caía en el
// default de Responsable Inscripto. condicion_iva es texto libre con varios
// formatos reales ("Responsable Inscripto", "responsable_inscripto",
// "R.Inscrp.", "No Categorizado (Extranjero)") — se normaliza antes de
// comparar en vez de depender de un formato exacto.
function ivaCodiva(condIva: string): string {
  const norm = (condIva || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]/g, "");
  if (norm.includes("categorizado")) return "7";
  if (norm.includes("monotribut")) return "6";
  if (norm.includes("exento")) return "4";
  if (norm.includes("noresponsable") || norm.includes("consumidor")) return "5";
  return "1"; // Responsable Inscripto
}

function ivaPeriodo(periodo: string): number {
  const [mm, yyyy] = (periodo || "01/2026").split("/");
  return (parseInt(yyyy) - 1900) * 12 + parseInt(mm);
}

// ─── CBTE compras TXT (ARCA RG 3685) ─────────────────────────────────────────
function cbteComprasLine(inv: any): string {
  const t = tipoInfo(inv.tipo_comprobante);
  const fecha = (() => {
    const d = new Date((inv.fecha_emision || "2026-01-01") + "T12:00:00");
    return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`;
  })();
  const pv = String(inv.punto_venta || "1").padStart(5, "0");
  const num = String(inv.numero_comprobante || "0").padStart(20, "0");
  const cuit = (inv.proveedor_cuit || "").replace(/-/g, "").padStart(11, "0");
  const rs = pad((inv.supplier_nombre || inv.proveedor_nombre || "").toUpperCase(), 30, " ", true);
  const total = String(Math.round($n(inv.monto_total) * 100)).padStart(15, "0");
  const neto = String(Math.round($n(inv.monto_neto) * 100)).padStart(15, "0");
  const alicuota = inv.alicuota_iva === "10.5" ? "0105" : inv.alicuota_iva === "27" ? "0270" : "0210";
  const ivaTotal = String(Math.round(($n(inv.monto_iva21) + $n(inv.monto_iva105) + $n(inv.monto_iva27)) * 100)).padStart(15, "0");
  const impInt = String(Math.round($n(inv.impuestos_internos) * 100)).padStart(15, "0");
  const codIva = ivaCodiva(inv.condicion_iva || "");
  const numBis = num; // mismo número para comprobantes simples

  return [
    fecha,            // 8
    t.arca,           // 3  → 11
    pv,               // 5  → 16
    num,              // 20 → 36
    numBis,           // 20 → 56
    codIva,           // 1  → 57
    cuit,             // 11 → 68
    rs,               // 30 → 98
    total,            // 15 → 113
    neto,             // 15 → 128
    alicuota,         // 4  → 132
    ivaTotal,         // 15 → 147
    impInt,           // 15 → 162
    "PES",            // 3  → 165
    "0001000000",     // 10 → 175
    "1",              // 1  → 176
    "0",              // 1  → 177
    "000000000000000",// 15 → 192 crédito fiscal
    "000000000000000",// 15 → 207 otros atrib
  ].join("");
}

// ─── Neto gravado por alícuota (para no repetir el neto total en cada tasa) ──
//
// purchase_invoices solo guarda UN monto_neto agregado (más los montos de IVA
// separados por alícuota) — no alcanza para saber cuánto de ese neto
// corresponde a cada tasa cuando un comprobante mezcla alícuotas (ej. $100 al
// 21% + $100 al 10,5%). purchase_invoice_lines sí guarda el neto real de cada
// renglón junto con su alícuota (server/purchase-invoice-stock.ts), así que
// se prioriza sumarizar eso; solo cuando el comprobante no tiene renglones
// (comprobantes de gasto sin artículos — RESUMEN-BANCO, RETENCION, etc., o
// comprobantes viejos previos a purchase_invoice_lines) se aproxima el neto de
// cada alícuota activa como iva ÷ tasa, ya que iva = neto × tasa por diseño.
type GravadoPorAlicuota = { g21: number; g105: number; g27: number; g5: number; g25: number };

async function netoPorAlicuotaPorFactura(invoiceIds: number[]): Promise<Map<number, Record<string, number>>> {
  const map = new Map<number, Record<string, number>>();
  if (!invoiceIds.length) return map;
  const result = await db.execute(sql`
    SELECT invoice_id, vat_rate, SUM(line_total) AS neto
    FROM purchase_invoice_lines
    WHERE invoice_id IN (${sql.join(invoiceIds.map((id) => sql`${id}`), sql`, `)}) AND vat_rate IS NOT NULL
    GROUP BY invoice_id, vat_rate
  `);
  for (const row of result.rows as any[]) {
    const invId = Number(row.invoice_id);
    if (!map.has(invId)) map.set(invId, {});
    map.get(invId)![String(row.vat_rate)] = $n(row.neto);
  }
  return map;
}

function gravadoPorAlicuota(inv: any, netoPorTasa: Record<string, number> | undefined): GravadoPorAlicuota {
  if (netoPorTasa && Object.keys(netoPorTasa).length) {
    return {
      g21: netoPorTasa["21"] || 0,
      g105: netoPorTasa["10.5"] || 0,
      g27: netoPorTasa["27"] || 0,
      g5: netoPorTasa["5"] || 0,
      g25: netoPorTasa["2.5"] || 0,
    };
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const iva21 = $n(inv.monto_iva21), iva105 = $n(inv.monto_iva105), iva27 = $n(inv.monto_iva27),
    iva5 = $n(inv.monto_iva5), iva25 = $n(inv.monto_iva25);
  if (!iva21 && !iva105 && !iva27 && !iva5 && !iva25) {
    return { g21: $n(inv.monto_neto), g105: 0, g27: 0, g5: 0, g25: 0 };
  }
  return {
    g21: iva21 ? round2(iva21 / 0.21) : 0,
    g105: iva105 ? round2(iva105 / 0.105) : 0,
    g27: iva27 ? round2(iva27 / 0.27) : 0,
    g5: iva5 ? round2(iva5 / 0.05) : 0,
    g25: iva25 ? round2(iva25 / 0.025) : 0,
  };
}

// ─── ALICUOTAS compras TXT ────────────────────────────────────────────────────
function alicuotasComprasLines(inv: any, netoPorTasa: Record<string, number> | undefined): string[] {
  const t = tipoInfo(inv.tipo_comprobante);
  const pv = String(inv.punto_venta || "1").padStart(5, "0");
  const num = String(inv.numero_comprobante || "0").padStart(20, "0");
  const cuit = (inv.proveedor_cuit || "").replace(/-/g, "").padStart(11, "0");
  const lines: string[] = [];
  const g = gravadoPorAlicuota(inv, netoPorTasa);

  const alicuotas = [
    { base: g.g21, iva: $n(inv.monto_iva21), cod: "0210" },
    { base: g.g105, iva: $n(inv.monto_iva105), cod: "0105" },
    { base: g.g27, iva: $n(inv.monto_iva27), cod: "0270" },
    { base: g.g5, iva: $n(inv.monto_iva5),  cod: "0050" },
    { base: g.g25, iva: $n(inv.monto_iva25), cod: "0025" },
  ].filter((a) => a.iva > 0);

  for (const a of alicuotas) {
    const base = String(Math.round(a.base * 100)).padStart(15, "0");
    const ivaM = String(Math.round(a.iva * 100)).padStart(15, "0");
    lines.push(`${t.arca}${pv}${num}${cuit}${base}${a.cod}${ivaM}`);
  }
  // If no IVA lines (e.g. exento), add one with zeros
  if (!lines.length) {
    const base = String(Math.round($n(inv.monto_neto) * 100)).padStart(15, "0");
    lines.push(`${t.arca}${pv}${num}${cuit}${base}0000000000000000000`);
  }
  return lines;
}

// ─── Gravado por alícuota de una venta ────────────────────────────────────────
//
// sales_invoices solo guarda monto_iva21 y monto_iva105 (nunca 27/5/2.5 — las
// ventas del hotel no usan esas alícuotas), pero el neto de cada una no está
// separado en columnas propias. A diferencia de Compras, acá se puede derivar
// exacto: el IVA de cada línea se calculó como neto × tasa al emitir, así que
// neto = iva ÷ tasa es siempre exacto, no una aproximación.
function ventaGravadoPorAlicuota(sale: any): { g21: number; g105: number } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const iva21 = $n(sale.monto_iva21), iva105 = $n(sale.monto_iva105);
  if (!iva21 && !iva105) return { g21: $n(sale.monto_neto), g105: 0 };
  return { g21: iva21 ? round2(iva21 / 0.21) : 0, g105: iva105 ? round2(iva105 / 0.105) : 0 };
}

// ─── CBTE ventas TXT ──────────────────────────────────────────────────────────
function cbteVentasLine(sale: any): string {
  const fecha = (() => {
    const d = new Date((sale.fecha_emision || "2026-01-01") + "T12:00:00");
    return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`;
  })();
  const cbteTipo = String(TIPOS_CBT_WSFE[sale.tipo_comprobante] ?? 6).padStart(3, "0");
  const pv = String(sale.punto_venta || "1").padStart(5, "0");
  const num = String(sale.numero || "0").padStart(20, "0");
  const cuit = (sale.cliente_cuit || "").replace(/-/g, "").padStart(11, "0");
  const nombre = pad((sale.cliente_razon_social || "Consumidor Final").toUpperCase(), 30, " ", true);
  const total = String(Math.round($n(sale.monto_total) * 100)).padStart(15, "0");
  const codIva = ivaCodiva(sale.cliente_condicion_iva || "");

  return [fecha, cbteTipo, pv, num, num, codIva, cuit, nombre, total].join("");
}

// ─── ALICUOTAS ventas TXT ─────────────────────────────────────────────────────
function alicuotasVentasLine(sale: any): string[] {
  const cbteTipo = String(TIPOS_CBT_WSFE[sale.tipo_comprobante] ?? 6).padStart(3, "0");
  const pv = String(sale.punto_venta || "1").padStart(5, "0");
  const num = String(sale.numero || "0").padStart(20, "0");
  const g = ventaGravadoPorAlicuota(sale);
  const lines: string[] = [];
  const alicuotas = [
    { base: g.g21, iva: $n(sale.monto_iva21), cod: "0210" },
    { base: g.g105, iva: $n(sale.monto_iva105), cod: "0105" },
  ].filter((a) => a.iva > 0);
  for (const a of alicuotas) {
    const base = String(Math.round(a.base * 100)).padStart(15, "0");
    const ivaM = String(Math.round(a.iva * 100)).padStart(15, "0");
    lines.push(`${cbteTipo}${pv}${num}${base}${a.cod}${ivaM}`);
  }
  if (!lines.length) {
    const base = String(Math.round($n(sale.monto_neto) * 100)).padStart(15, "0");
    lines.push(`${cbteTipo}${pv}${num}${base}0000000000000000000`);
  }
  return lines;
}

// ─── Route registration ───────────────────────────────────────────────────────

export function registerExportRoutes(app: Express) {
  registerPurchaseReportRoutes(app);
  registerReceivedRetentionReportRoutes(app);
  // ── SIRCAR ────────────────────────────────────────────────────────────────

  app.get("/api/exports/sircar", requireAuth, async (req, res) => {
    try {
      const { desde, hasta } = req.query as Record<string, string>;
      if (!desde || !hasta) return res.status(400).json({ error: "Se requieren 'desde' y 'hasta'" });

      const retentions = await db.execute(sql`
        SELECT ir.*, s.razon_social
        FROM iibb_retentions ir
        LEFT JOIN accounting_suppliers s ON s.id = ir.supplier_id
        WHERE ir.fecha_retencion BETWEEN ${desde} AND ${hasta}
          AND (ir.anulacion = false OR ir.anulacion IS NULL)
        ORDER BY ir.fecha_retencion, ir.nro_constancia
      `);
      const rows = retentions.rows as any[];

      // TXT
      const txtLines = rows.map((r, i) => sircarLine(r, i + 1));
      const txtContent = txtLines.join("\r\n");

      // Excel: origen_sircar
      const wb1 = new ExcelJS.Workbook();
      const ws1 = wb1.addWorksheet("SIRCAR");
      ws1.addRow(["cuit", "nroconstancia", "fecha_retencion", "fecha_comprobante",
        "nro_comprobante", "letra_factura", "importe_base", "alicuota",
        "importe_retenido", "anulacion", "conv_multilateral", "importe_base_recalc", "redondeo_base"]);
      for (const r of rows) {
        ws1.addRow([
          r.cuit_proveedor, r.nro_constancia,
          fDate(r.fecha_retencion), fDate(r.fecha_comprobante),
          r.nro_comprobante, r.letra_factura || "",
          $n(r.importe_base), sircarAlicuota(r), $n(r.importe_retenido),
          r.anulacion ? "S" : "N", "", $n(r.importe_base), 0,
        ]);
      }
      const buf1 = await wb1.xlsx.writeBuffer();

      // Excel: facturas_proceso_sircar
      const wb2 = new ExcelJS.Workbook();
      const ws2 = wb2.addWorksheet("Facturas");
      ws2.addRow(["op_codcom", "op_numcom", "op_codpos", "h_codcom", "h_numcom",
        "h_codpos", "fecha_e", "letra_f", "nro_f", "imp_gr_f",
        "cuit_p", "nro_cret", "fech_ret", "imp_ret", "filtro_txt"]);
      for (const r of rows) {
        ws2.addRow([
          1, r.nro_constancia, 1, 1, r.nro_comprobante, 1,
          fDate(r.fecha_comprobante), r.letra_factura || "A",
          r.nro_comprobante, $n(r.importe_base),
          r.cuit_proveedor, r.nro_constancia,
          fDate(r.fecha_retencion), $n(r.importe_retenido), "S",
        ]);
      }
      const buf2 = await wb2.xlsx.writeBuffer();

      const ts = nowStr();
      const zip = new JSZip();
      zip.file(`SIRCAR_${ts}.txt`, txtContent);
      zip.file(`origen_sircar_${ts}.xlsx`, buf1 as Buffer);
      zip.file(`facturas_proceso_sircar_${ts}.xlsx`, buf2 as Buffer);
      const zipBuf = await zip.generateAsync({ type: "nodebuffer" });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="SIRCAR_${ts}.zip"`);
      res.send(zipBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Listado Retenciones IIBB (PDF) ────────────────────────────────────────

  app.get("/api/exports/listado-retenciones", requireAuth, async (req, res) => {
    try {
      const { desde, hasta } = req.query as Record<string, string>;
      const rows = (await db.execute(sql`
        SELECT ir.*, s.razon_social
        FROM iibb_retentions ir
        LEFT JOIN accounting_suppliers s ON s.id = ir.supplier_id
        WHERE ir.fecha_retencion BETWEEN ${desde || "2000-01-01"} AND ${hasta || "2099-12-31"}
        ORDER BY ir.fecha_retencion, ir.nro_constancia
      `)).rows as any[];

      const pdfBuf = await genPDF((doc) => {
        pdfHeader(doc, "Retenciones de Ingresos Brutos", [
          `Desde: ${fDate(desde || "")}    Hasta: ${fDate(hasta || "")}`,
        ]);

        // Table header
        const cols = { fecha: 60, nro: 80, cuit: 100, proveedor: 180, importe: 80 };
        const x0 = 40;
        let y = doc.y;

        doc.font("Helvetica-Bold").fontSize(8);
        doc.text("Fecha", x0, y);
        doc.text("Nro. Comprobante", x0 + cols.fecha, y);
        doc.text("CUIT", x0 + cols.fecha + cols.nro, y);
        doc.text("Proveedor", x0 + cols.fecha + cols.nro + cols.cuit, y);
        doc.text("Importe Retención", x0 + cols.fecha + cols.nro + cols.cuit + cols.proveedor, y, { width: cols.importe, align: "right" });
        y += 14;
        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#999").stroke();
        y += 4;

        doc.font("Helvetica").fontSize(8);
        let total = 0;
        for (const r of rows) {
          if (y > 750) { doc.addPage(); y = 60; }
          doc.text(fDate(r.fecha_retencion), x0, y);
          doc.text(String(r.nro_comprobante || ""), x0 + cols.fecha, y);
          doc.text(r.cuit_proveedor || "", x0 + cols.fecha + cols.nro, y);
          doc.text((r.razon_social || r.cuit_proveedor || "").substring(0, 30), x0 + cols.fecha + cols.nro + cols.cuit, y);
          const imp = $n(r.importe_retenido);
          doc.text(fPeso(imp), x0 + cols.fecha + cols.nro + cols.cuit + cols.proveedor, y, { width: cols.importe, align: "right" });
          total += imp;
          y += 14;
        }

        y += 6;
        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#000").stroke();
        y += 6;
        doc.font("Helvetica-Bold").fontSize(9)
          .text(`Total: $ ${fPeso(total)}`, x0 + cols.fecha + cols.nro + cols.cuit + cols.proveedor - 60, y, { width: cols.importe + 60, align: "right" });
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="retenciones_iibb_${nowStr()}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Libro IVA Compras ─────────────────────────────────────────────────────

  app.get("/api/exports/libro-iva-compras", requireAuth, async (req, res) => {
    try {
      const { periodo, tipo = "excel" } = req.query as Record<string, string>;
      if (!periodo) return res.status(400).json({ error: "Se requiere 'periodo' (MM/YYYY)" });

      const rows = (await db.execute(sql`
        SELECT pi.*, s.razon_social AS supplier_nombre, s.cuit AS supplier_cuit, s.condicion_iva
        FROM purchase_invoices pi
        LEFT JOIN accounting_suppliers s ON s.id = pi.supplier_id
        WHERE pi.periodo = ${periodo} AND pi.estado != 'anulado'
          AND pi.estado != 'registrado'
          AND pi.tipo_comprobante NOT IN ('REMITO', 'REMITO-NF')
        ORDER BY pi.fecha_emision, pi.numero_comprobante
      `)).rows as any[];

      const [mm, yyyy] = periodo.split("/");
      const periodoCode = ivaPeriodo(periodo);
      const ts = `${mm}${yyyy}`;
      const netoPorFactura = await netoPorAlicuotaPorFactura(rows.map((r) => Number(r.id)));

      if (tipo === "excel") {
        const wb = new ExcelJS.Workbook();
        addPurchaseIvaModelSheet(wb, rows, row => gravadoPorAlicuota(row, netoPorFactura.get(Number(row.id))), netoPorFactura, H.cuit);
        const ws = wb.addWorksheet("Detalle contable");
        const headers = [
          "_iva","codiva","codcom","comprobante","codpos","numcom","numcomext","fecemi",
          "codpro","proveedor","cuit","gravado21","gravado10_5","gravado27","gravado2_5","gravado5",
          "iva21","iva10_5","iva27","iva2_5","iva5","exento","nogravado","imp_internos","imp_25413",
          "per_iibb","per_iva","per_gcias","monotributo_c_b","ret_iibb","ret_gcia","ret_iva","ret_suss",
          "ret_municipal","total",
        ];
        const hRow = ws.addRow(headers);
        hRow.font = { bold: true };
        ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };

        for (const r of rows) {
          const ti = tipoInfo(r.tipo_comprobante);
          const g = gravadoPorAlicuota(r, netoPorFactura.get(Number(r.id)));
          ws.addRow([
            periodoCode,
            ivaCodiva(r.condicion_iva || ""),
            ti.codcom,
            ti.label,
            r.punto_venta || 1,
            parseInt(r.numero_comprobante) || 0,
            r.numero_comprobante_ext || r.numero_comprobante,
            fDate(r.fecha_emision),
            r.supplier_id || 0,
            r.supplier_nombre || r.proveedor_nombre || "",
            (r.proveedor_cuit || "").replace(/-/g, ""),
            g.g21, g.g105, g.g27, g.g25, g.g5,
            $n(r.monto_iva21),
            $n(r.monto_iva105),
            $n(r.monto_iva27),
            $n(r.monto_iva25),
            $n(r.monto_iva5),
            $n(r.monto_exento),
            $n(r.monto_no_gravado),
            $n(r.impuestos_internos),
            $n(r.ley_25413),
            $n(r.percepcion_iibb),
            $n(r.percepcion_iva),
            $n(r.percepcion_ganancias),
            $n(r.monotributo_comp_bc),
            $n(r.retencion_iibb),
            $n(r.retencion_ganancias),
            $n(r.retencion_iva),
            $n(r.retencion_suss),
            $n(r.retencion_municipal),
            $n(r.monto_total),
          ]);
        }

        // Totals row
        const gravadoTotals = rows.reduce((acc, r) => {
          const g = gravadoPorAlicuota(r, netoPorFactura.get(Number(r.id)));
          acc.g21 += g.g21; acc.g105 += g.g105; acc.g27 += g.g27; acc.g25 += g.g25; acc.g5 += g.g5;
          return acc;
        }, { g21: 0, g105: 0, g27: 0, g25: 0, g5: 0 });
        const totRow = ws.addRow([
          "", "", "", "TOTALES", "", "", "", "", "", "", "",
          gravadoTotals.g21, gravadoTotals.g105, gravadoTotals.g27, gravadoTotals.g25, gravadoTotals.g5,
          rows.reduce((s, r) => s + $n(r.monto_iva21), 0),
          rows.reduce((s, r) => s + $n(r.monto_iva105), 0),
          rows.reduce((s, r) => s + $n(r.monto_iva27), 0),
          0, 0,
          rows.reduce((s, r) => s + $n(r.monto_exento), 0),
          rows.reduce((s, r) => s + $n(r.monto_no_gravado), 0),
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
          rows.reduce((s, r) => s + $n(r.monto_total), 0),
        ]);
        totRow.font = { bold: true };

        const buf = await wb.xlsx.writeBuffer();
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="libro_iva_compras_${ts}.xlsx"`);
        res.send(Buffer.from(buf as ArrayBuffer));
      } else if (tipo === "cbte") {
        const lines = rows.map(cbteComprasLine);
        const content = lines.join("\r\n");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="LIBRO_IVA_DIGITAL_COMPRAS_CBTE_p_${mm}_${yyyy}.txt"`);
        res.send(content);
      } else if (tipo === "alicuotas") {
        const lines = rows.flatMap((r) => alicuotasComprasLines(r, netoPorFactura.get(Number(r.id))));
        const content = lines.join("\r\n");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="LIBRO_IVA_DIGITAL_COMPRAS_ALICUOTAS_p_${mm}_${yyyy}.txt"`);
        res.send(content);
      }
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Libro IVA Ventas ──────────────────────────────────────────────────────

  app.get("/api/exports/libro-iva-ventas", requireAuth, async (req, res) => {
    try {
      const { desde, hasta, tipo = "excel" } = req.query as Record<string, string>;
      if (!desde || !hasta) return res.status(400).json({ error: "Se requieren 'desde' y 'hasta'" });

      // Antes armaba esto a partir de payments+reservations+guests, asumiendo
      // que todo cobro era una Factura B al 21% flat — ignoraba el tipo de
      // comprobante real, la condición de IVA del cliente, y cualquier venta
      // de Restaurant/Spa/Eventos/Grupos (que no pasan por reservation
      // payments). Ahora lee directo de sales_invoices, la fuente real.
      const rows = (await db.execute(sql`
        SELECT si.id, si.tipo_comprobante, si.punto_venta, si.numero, si.fecha_emision,
               si.cliente_razon_social, si.cliente_cuit, si.cliente_condicion_iva,
               si.monto_neto, si.monto_iva21, si.monto_iva105, si.monto_exento,
               si.monto_no_gravado, si.monto_total
        FROM sales_invoices si
        WHERE si.fecha_emision BETWEEN ${desde} AND ${hasta}
          AND si.estado != 'anulado'
          AND (si.modo_ficticio = false OR si.modo_ficticio IS NULL)
        ORDER BY si.fecha_emision, si.id
      `)).rows as any[];

      const [d1, d2] = [desde.replace(/-/g, ""), hasta.replace(/-/g, "")];
      const ts = `${d1}-${d2}`;

      if (tipo === "excel") {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Libro IVA Ventas");
        const hRow = ws.addRow(["fecha","tipo","punto_venta","numero","proveedor_nro","cliente","cuit","total","neto_gravado","iva","exento","no_gravado"]);
        hRow.font = { bold: true };
        ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2EFDA" } };

        for (const r of rows) {
          ws.addRow([
            fDate(r.fecha_emision), r.tipo_comprobante, r.punto_venta || 1, r.numero,
            "", r.cliente_razon_social || "Consumidor Final",
            (r.cliente_cuit || "").replace(/-/g, ""),
            $n(r.monto_total), $n(r.monto_neto), $n(r.monto_iva21) + $n(r.monto_iva105),
            $n(r.monto_exento), $n(r.monto_no_gravado),
          ]);
        }
        const buf = await wb.xlsx.writeBuffer();
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="libro_iva_ventas_${ts}.xlsx"`);
        res.send(Buffer.from(buf as ArrayBuffer));
      } else if (tipo === "cbte") {
        const lines = rows.map(cbteVentasLine);
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="LIBRO_IVA_DIGITAL_VENTAS_CBTE_f_${ts}.txt"`);
        res.send(lines.join("\r\n"));
      } else if (tipo === "alicuotas") {
        const lines = rows.flatMap(alicuotasVentasLine);
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS_f_${ts}.txt"`);
        res.send(lines.join("\r\n"));
      }
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Libro IVA Ventas — Agrupado por Sector ────────────────────────────────
  //
  // Produces the Excel format required by the accounting office:
  //   Row 1: short column codes
  //   Row 2: full Spanish labels
  //   Row 3: sub-header ("Hotel" in alojamiento column)
  //   Row 4+: one row per sales_invoice with sector breakdown derived from items JSON
  //
  app.get("/api/exports/libro-iva-ventas-agrupado", requireAuth, async (req, res) => {
    try {
      const { desde, hasta } = req.query as Record<string, string>;
      if (!desde || !hasta) return res.status(400).json({ error: "Se requieren 'desde' y 'hasta'" });

      const rows = (await db.execute(sql`
        SELECT
          si.id, si.tipo_comprobante, si.punto_venta, si.numero,
          si.fecha_emision, si.cliente_razon_social, si.cliente_cuit,
          si.cliente_condicion_iva, si.monto_neto, si.monto_iva21, si.monto_total,
          si.items, si.restaurant_order_id
        FROM sales_invoices si
        WHERE si.fecha_emision BETWEEN ${desde} AND ${hasta}
          AND si.estado != 'anulado'
          AND (si.modo_ficticio = false OR si.modo_ficticio IS NULL)
        ORDER BY si.fecha_emision, si.id
      `)).rows as any[];

      // ── Sector mapping ──────────────────────────────────────────────────
      type Sector = "alojamiento" | "bar_resto" | "spa" | "lavanderia" | "frigobar" | "eventos" | "conshotel" | "otros";
      const deriveSector = (desc: string): Sector => {
        const d = (desc || "").toLowerCase();
        if (/aloja|estadi|hospeda|habitac|desayuno|media.pens|pens.completa/.test(d)) return "alojamiento";
        if (/restaur|bar|consumo|menu|plato|almuerzo|cena|aperol|bebida|ejecutivo/.test(d)) return "bar_resto";
        if (/spa|masaje|tratam|belleza|jacuzzi/.test(d)) return "spa";
        if (/lavand/.test(d)) return "lavanderia";
        if (/frigobar|minibar/.test(d)) return "frigobar";
        if (/evento|salon|salón|congres|reuni/.test(d)) return "eventos";
        return "otros";
      };

      // ── Comprobante code mapping (accounting-system codes) ──────────────
      const CODCOM: Record<string, { code: number; label: string }> = {
        FA:  { code: 11100, label: "FACT -A- ELECT HOTEL" },
        FM:  { code: 11100, label: "FACT -A- ELECT HOTEL" },
        FB:  { code: 11101, label: "FACT -B- ELECT HOTEL" },
        FMB: { code: 11101, label: "FACT -B- ELECT HOTEL" },
        FC:  { code: 11103, label: "FACT -C- ELECT HOTEL" },
        NCA: { code: 11300, label: "NC -A- ELECT HOTEL"   },
        NCM: { code: 11300, label: "NC -A- ELECT HOTEL"   },
        NCB: { code: 11301, label: "NC -B- ELECT HOTEL"   },
        NCMB: { code: 11301, label: "NC -B- ELECT HOTEL"   },
        NCC: { code: 11303, label: "NC -C- ELECT HOTEL"   },
      };

      const IVA_LABELS: Record<string, string> = {
        responsable_inscripto: "R.Inscrp.", consumidor_final: "C.Final",
        monotributo: "Monotrib.", exento: "Exento",
      };

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("IVA Ventas Agrupado");

      // Row 1 — short codes (matches example file header row 0)
      const row1 = ws.addRow([
        "codcom","comprobante","codpos","numcom","fecemi","cliente",
        "iva","cuit","gravado","iva21","reintegro","total","tip_ca",
        "conshotel","bar_resto","spa","lavanderia","frigobar","eventos","alojamiento","otros",
      ]);
      row1.font = { bold: true };
      row1.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };

      // Row 2 — full labels (matches example file header row 1)
      const row2 = ws.addRow([
        "Codigo Comprobante","Comprobante","Codigo POS","Numero Comprobnte","Fecha de Emision",
        "Cliente","Condicion IVA","Cuit","Gravado","Iva 21","Reintegro","Total","Tipo CA",
        "Consumo Hotel","Restaurant","SPA","Lavanderia","Frigobar","Eventos","alojamiento","Otros",
      ]);
      row2.font = { bold: true };
      row2.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } };

      // Row 3 — sub-header: "Hotel" under alojamiento column (col 20, 1-indexed)
      const row3 = ws.addRow(Array(21).fill(null));
      row3.getCell(20).value = "Hotel";
      row3.font = { italic: true, color: { argb: "FF666666" } };

      // Data rows
      for (const r of rows) {
        const tipo = r.tipo_comprobante || "FB";
        const codInfo = CODCOM[tipo] ?? { code: 11101, label: "FACT -B- ELECT HOTEL" };
        const pv = String(r.punto_venta || 1).padStart(4, "0");

        // Parse items and sum amounts by sector
        let rawItems: any[] = [];
        try {
          rawItems = Array.isArray(r.items) ? r.items
            : (typeof r.items === "string" ? JSON.parse(r.items) : []);
        } catch { /* leave empty */ }

        const sectors: Record<Sector, number> = {
          alojamiento: 0, bar_resto: 0, spa: 0, lavanderia: 0,
          frigobar: 0, eventos: 0, conshotel: 0, otros: 0,
        };

        if (rawItems.length > 0) {
          for (const item of rawItems) {
            const sector = deriveSector(item.descripcion ?? "");
            sectors[sector] += $n(item.subtotal ?? 0);
          }
          // Reconcile: if sector sum ≠ total, put remainder in otros
          const sectorTotal = Object.values(sectors).reduce((a, b) => a + b, 0);
          const diff = Math.round(($n(r.monto_total) - sectorTotal) * 100) / 100;
          if (Math.abs(diff) > 0.01) sectors.otros += diff;
        } else {
          // No items: use restaurant_order_id to decide fallback sector
          if (r.restaurant_order_id) {
            sectors.bar_resto = $n(r.monto_total);
          } else {
            sectors.alojamiento = $n(r.monto_total);
          }
        }

        const dataRow = ws.addRow([
          codInfo.code,
          codInfo.label,
          pv,
          r.numero,
          new Date(r.fecha_emision + "T12:00:00"),
          r.cliente_razon_social,
          IVA_LABELS[r.cliente_condicion_iva] ?? r.cliente_condicion_iva ?? "C.Final",
          (r.cliente_cuit || "").replace(/-/g, ""),
          $n(r.monto_neto),
          $n(r.monto_iva21),
          0, // reintegro
          $n(r.monto_total),
          1, // tip_ca
          sectors.conshotel,
          sectors.bar_resto,
          sectors.spa,
          sectors.lavanderia,
          sectors.frigobar,
          sectors.eventos,
          sectors.alojamiento,
          sectors.otros,
        ]);
        dataRow.getCell(5).numFmt = "dd/mm/yyyy"; // fecemi as date
      }

      // Column widths
      [18, 26, 10, 12, 14, 38, 12, 16, 14, 10, 10, 14, 8, 14, 14, 12, 12, 12, 12, 14, 12]
        .forEach((w, i) => { ws.getColumn(i + 1).width = w; });

      const [d1, d2] = [desde.replace(/-/g, ""), hasta.replace(/-/g, "")];
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="libro_iva_ventas_agrupado_${d1}-${d2}.xlsx"`);
      res.send(Buffer.from(buf as ArrayBuffer));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Mayor de Cuentas (PDF) ────────────────────────────────────────────────

  app.get("/api/exports/mayor", requireAuth, async (req, res) => {
    try {
      const { periodo, tipo = "totalizado" } = req.query as Record<string, string>;
      if (!periodo) return res.status(400).json({ error: "Se requiere 'periodo' (MM/YYYY)" });

      const [mm, yyyy] = periodo.split("/");
      const year = parseInt(yyyy);

      // Get accounts with movements for this period
      const accounts = (await db.execute(sql`
        SELECT
          aa.id, aa.codigo, aa.nombre,
          SUM(ael.debe) AS total_debe,
          SUM(ael.haber) AS total_haber
        FROM accounting_accounts aa
        INNER JOIN accounting_entry_lines ael ON ael.account_id = aa.id
        INNER JOIN accounting_entries ae ON ae.id = ael.entry_id
        WHERE ae.periodo = ${periodo}
        GROUP BY aa.id, aa.codigo, aa.nombre
        ORDER BY aa.codigo
      `)).rows as any[];

      // Get detailed lines per account if needed
      const detailMap: Record<number, any[]> = {};
      if (tipo === "detallado") {
        const lines = (await db.execute(sql`
          SELECT
            ael.*, ae.fecha, ae.numero_minuta, ae.concepto,
            ael.comprobante_tipo, ael.comprobante_numero, ael.proveedor_nombre
          FROM accounting_entry_lines ael
          INNER JOIN accounting_entries ae ON ae.id = ael.entry_id
          WHERE ae.periodo = ${periodo}
          ORDER BY ael.account_id, ae.fecha, ae.numero_minuta
        `)).rows as any[];
        for (const l of lines) {
          if (!detailMap[l.account_id]) detailMap[l.account_id] = [];
          detailMap[l.account_id].push(l);
        }
      }

      const ejercicio = `Ejercicio ${year}/${year + 1}: 01/05/${year} - 30/06/${year + 1}`;
      const titlePDF = tipo === "totalizado" ? "Mayor de Cuentas Totalizado" : "Mayor de Cuentas Detallado";

      const pdfBuf = await genPDF((doc) => {
        pdfHeader(doc, titlePDF, [ejercicio, `Periodo: ${periodo}`]);

        const x0 = 40;
        let totalDebe = 0, totalHaber = 0;

        for (const acc of accounts) {
          const debe = $n(acc.total_debe);
          const haber = $n(acc.total_haber);
          const saldo = debe - haber;
          totalDebe += debe;
          totalHaber += haber;

          if (doc.y > 700) doc.addPage();

          // Account header
          doc.font("Helvetica-Bold").fontSize(9)
            .text(`Cuenta: ${acc.nombre} [${acc.codigo}]`, x0, doc.y)
            .moveDown(0.2);

          if (tipo === "detallado") {
            const lines = detailMap[acc.id] || [];
            doc.font("Helvetica").fontSize(7.5);
            const cols = { fecha: 55, minuta: 45, concepto: 100, comp: 60, num: 90, prov: 110, monto: 65, saldo: 65 };
            let runSaldo = 0;

            // Column headers
            let y = doc.y;
            doc.font("Helvetica-Bold");
            doc.text("Fecha", x0, y);
            doc.text("Minuta", x0 + cols.fecha, y);
            doc.text("Concepto", x0 + cols.fecha + cols.minuta, y);
            doc.text("Tipo", x0 + cols.fecha + cols.minuta + cols.concepto, y);
            doc.text("Nro.", x0 + cols.fecha + cols.minuta + cols.concepto + cols.comp, y);
            doc.text("Proveedor", x0 + cols.fecha + cols.minuta + cols.concepto + cols.comp + cols.num, y);
            doc.text("Debe/Haber", x0 + 400, y);
            doc.text("Saldo", x0 + 465, y);
            y += 12;
            doc.moveTo(x0, y).lineTo(555, y).strokeColor("#ccc").stroke();
            y += 3;
            doc.font("Helvetica").fontSize(7.5);

            for (const l of lines) {
              if (y > 760) { doc.addPage(); y = 60; }
              const isD = $n(l.debe) > 0;
              const monto = isD ? $n(l.debe) : $n(l.haber);
              runSaldo += isD ? monto : -monto;
              doc.text(fDate(l.fecha), x0, y);
              doc.text(String(l.numero_minuta || ""), x0 + cols.fecha, y);
              doc.text((l.concepto || "").substring(0, 16), x0 + cols.fecha + cols.minuta, y);
              doc.text((l.comprobante_tipo || "").substring(0, 8), x0 + cols.fecha + cols.minuta + cols.concepto, y);
              doc.text((l.comprobante_numero || "").substring(0, 14), x0 + cols.fecha + cols.minuta + cols.concepto + cols.comp, y);
              doc.text((l.proveedor_nombre || "").substring(0, 16), x0 + cols.fecha + cols.minuta + cols.concepto + cols.comp + cols.num, y);
              doc.text(`${isD ? "D" : "H"} ${fPeso(monto)}`, x0 + 400, y, { width: 65, align: "right" });
              doc.text(fPeso(runSaldo), x0 + 465, y, { width: 65, align: "right" });
              y += 11;
            }
            doc.moveDown(0.2);
          }

          // Subtotal row
          doc.font("Helvetica-Bold").fontSize(8)
            .text(`Subtotal:`, x0 + 260)
            .text(`Debe: ${fPeso(debe)}`, x0 + 320, doc.y - 12)
            .text(`Haber: ${fPeso(haber)}`, x0 + 400, doc.y - 12)
            .text(`Saldo: ${fPeso(saldo)}`, x0 + 470, doc.y - 12);
          doc.moveTo(x0, doc.y).lineTo(555, doc.y).strokeColor("#aaa").stroke();
          doc.moveDown(0.8);
        }

        // Grand total
        if (doc.y > 720) doc.addPage();
        doc.moveDown(0.5)
          .moveTo(x0, doc.y).lineTo(555, doc.y).strokeColor("#000").lineWidth(1.5).stroke()
          .moveDown(0.3)
          .font("Helvetica-Bold").fontSize(9)
          .text(`Total final:   Debe: ${fPeso(totalDebe)}   Haber: ${fPeso(totalHaber)}   Saldo: ${fPeso(totalDebe - totalHaber)}`, x0 + 200);
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="mayor_${tipo}_${periodo.replace("/", "_")}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── CC Proveedores (PDF) ──────────────────────────────────────────────────

  app.get("/api/exports/cc-proveedores", requireAuth, async (req, res) => {
    try {
      const fechaCorte = req.query.fechaCorte as string | undefined;
      const suppliers = (await db.execute(
        fechaCorte
          ? sql`
              SELECT s.id, s.razon_social, s.cuit, s.condicion_iva,
                COALESCE(SUM(pi.monto_total::numeric), 0) AS total_saldo,
                COUNT(pi.id) AS cant_facturas
              FROM accounting_suppliers s
              INNER JOIN purchase_invoices pi
                ON pi.supplier_id = s.id
                AND pi.estado = 'pendiente'
                AND pi.fecha_emision <= ${fechaCorte}::date
              GROUP BY s.id, s.razon_social, s.cuit, s.condicion_iva
              HAVING COALESCE(SUM(pi.monto_total::numeric), 0) > 0
              ORDER BY s.razon_social
            `
          : sql`
              SELECT s.id, s.razon_social, s.cuit, s.condicion_iva,
                COALESCE(SUM(pi.monto_total::numeric), 0) AS total_saldo,
                COUNT(pi.id) AS cant_facturas
              FROM accounting_suppliers s
              INNER JOIN purchase_invoices pi ON pi.supplier_id = s.id AND pi.estado = 'pendiente'
              GROUP BY s.id, s.razon_social, s.cuit, s.condicion_iva
              ORDER BY s.razon_social
            `
      )).rows as any[];

      const titulo = fechaCorte
        ? `Cuenta Corriente Proveedores — Saldo al ${fechaCorte.split("-").reverse().join("/")}`
        : "Cuenta Corriente Proveedores";

      const pdfBuf = await genPDF(async (doc) => {
        pdfHeader(doc, titulo);

        const x0 = 40;
        let y = doc.y;
        let grandTotal = 0;

        doc.font("Helvetica-Bold").fontSize(8);
        doc.text("Proveedor", x0, y);
        doc.text("CUIT", x0 + 200, y);
        doc.text("Cond. IVA", x0 + 300, y);
        doc.text("Facturas", x0 + 380, y, { width: 50, align: "right" });
        doc.text("Saldo", x0 + 440, y, { width: 90, align: "right" });
        y += 14;
        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#999").stroke();
        y += 4;
        doc.font("Helvetica").fontSize(8);

        for (const s of suppliers) {
          if (y > 760) { doc.addPage(); y = 60; }
          const saldo = $n(s.total_saldo);
          grandTotal += saldo;
          doc.text((s.razon_social || "").substring(0, 30), x0, y);
          doc.text(s.cuit || "", x0 + 200, y);
          doc.text((s.condicion_iva || "").substring(0, 14), x0 + 300, y);
          doc.text(String(s.cant_facturas), x0 + 380, y, { width: 50, align: "right" });
          doc.text(fPeso(saldo), x0 + 440, y, { width: 90, align: "right" });
          y += 13;
        }

        y += 6;
        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#000").stroke();
        y += 6;
        doc.font("Helvetica-Bold").fontSize(9)
          .text(`TOTAL DEUDA: $ ${fPeso(grandTotal)}`, x0 + 350, y, { width: 180, align: "right" });
      });

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="cc_proveedores_${nowStr()}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Orden de Pago PDF ─────────────────────────────────────────────────────

  app.get("/api/payment-orders/:id/pdf", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const opRes = await db.execute(sql`
        SELECT po.*, s.razon_social, s.cuit AS supplier_cuit, s.domicilio, s.localidad, s.condicion_iva
        FROM payment_orders po
        JOIN accounting_suppliers s ON s.id = po.supplier_id
        WHERE po.id = ${id}
      `);
      if (!opRes.rows.length) return res.status(404).json({ error: "OP no encontrada" });
      const op = opRes.rows[0] as any;

      // Get cancelled invoices
      const items = (await db.execute(sql`
        SELECT poi.*, pi.tipo_comprobante, pi.numero_comprobante_ext, pi.numero_comprobante, pi.fecha_emision, pi.monto_total
        FROM payment_order_items poi
        JOIN purchase_invoices pi ON pi.id = poi.invoice_id
        WHERE poi.payment_order_id = ${id}
        ORDER BY pi.fecha_emision
      `)).rows as any[];

      const pdfBuf = await genPDF((doc) => {
        const x0 = 40;
        let y = 40;

        // Header box
        doc.rect(x0, y, 515, 80).strokeColor("#333").lineWidth(1).stroke();

        doc.font("Helvetica-Bold").fontSize(16)
          .text("ORDEN DE PAGO", x0 + 200, y + 10, { align: "right", width: 300 });
        doc.font("Helvetica").fontSize(7.5).fillColor("#666")
          .text("DOCUMENTO NO VALIDO COMO FACTURA", x0 + 200, y + 32, { align: "right", width: 300 });
        doc.fillColor("#000").fontSize(9)
          .text(H.nombre, x0 + 8, y + 10)
          .text(`${H.empresa} - CUIT ${H.cuit}`, x0 + 8, y + 23)
          .text(H.domicilio, x0 + 8, y + 36)
          .text(H.localidad, x0 + 8, y + 49);
        doc.font("Helvetica-Bold")
          .text(`Orden N°: ${op.numero}`, x0 + 320, y + 52)
          .text(`Parana, ${fDate(op.fecha)}`, x0 + 320, y + 66);
        y += 90;

        // Supplier info
        doc.font("Helvetica").fontSize(9)
          .text(`Razon Social: ${op.razon_social}`, x0, y)
          .text(`Domicilio: ${op.domicilio || ""}`, x0, y + 12)
          .text(`Localidad: ${op.localidad || ""}`, x0, y + 24)
          .text(`IVA: ${op.condicion_iva || "R.Inscrp."}     CUIT: ${op.supplier_cuit}`, x0, y + 36);
        y += 55;

        doc.font("Helvetica").fontSize(9).text(
          "Tenemos el agrado de adjuntarle(s) en pago de las siguientes facturas:", x0, y
        );
        y += 20;

        // Invoices table
        doc.rect(x0, y, 515, 20).fill("#EEF2FA");
        doc.fillColor("#000").font("Helvetica-Bold").fontSize(8.5);
        doc.text("Comprobante", x0 + 8, y + 6);
        doc.text("Numero", x0 + 150, y + 6);
        doc.text("Fecha", x0 + 280, y + 6);
        doc.text("Importe", x0 + 390, y + 6, { width: 120, align: "right" });
        y += 22;

        doc.font("Helvetica").fontSize(8.5).fillColor("#000");
        for (const item of items) {
          if (y > 660) { doc.addPage(); y = 60; }
          doc.text(purchaseDocumentLabel(item.tipo_comprobante), x0 + 8, y);
          doc.text(item.numero_comprobante_ext || item.numero_comprobante || "", x0 + 150, y);
          doc.text(fDate(item.fecha_emision), x0 + 280, y);
          doc.text(`$ ${fPeso($n(item.monto_total))}`, x0 + 390, y, { width: 120, align: "right" });
          y += 14;
        }

        // Payment method
        y += 10;
        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#999").lineWidth(0.5).stroke();
        y += 10;

        doc.font("Helvetica").fontSize(9)
          .text(`Mediante el pago en:`, x0, y);
        y += 14;

        const metodos = [
          ["Efectivo", $n(op.efectivo)],
          ["Transferencia", $n(op.total_abonado) - $n(op.efectivo) - $n(op.dep_bancario) - $n(op.cheques)],
          ["Cheques", $n(op.cheques)],
          ["Dep. Bancario", $n(op.dep_bancario)],
        ] as [string, number][];

        let xM = x0;
        for (const [label, val] of metodos) {
          doc.font("Helvetica-Bold").text(`${label}: `, xM, y, { continued: true })
            .font("Helvetica").text(`$ ${fPeso(val)}`);
          if (xM < 300) xM += 130; else { xM = x0; y += 14; }
        }
        y += 20;

        // Retenciones
        const retenciones = [
          ["Retencion Ganancias", $n(op.retencion_ganancias)],
          ["Retencion IIBB", $n(op.retencion_iibb)],
          ["Ret.Prof.Liberales", $n(op.retencion_prof_libs)],
          ["Retencion IVA", $n(op.retencion_iva)],
        ] as [string, number][];

        let xR = x0;
        for (const [label, val] of retenciones) {
          doc.font("Helvetica-Bold").text(`${label}: `, xR, y, { continued: true })
            .font("Helvetica").text(`$ ${fPeso(val)}`);
          if (xR < 300) xR += 130; else { xR = x0; y += 14; }
        }
        y += 24;

        // Totals box
        doc.rect(x0 + 280, y, 235, 50).strokeColor("#333").stroke();
        doc.font("Helvetica-Bold").fontSize(10)
          .text("Total Facturas:", x0 + 290, y + 6)
          .text(`$ ${fPeso($n(op.total_facturas))}`, x0 + 390, y + 6, { width: 110, align: "right" });
        doc.moveTo(x0 + 285, y + 22).lineTo(x0 + 510, y + 22).strokeColor("#666").stroke();
        doc.font("Helvetica-Bold").fontSize(12)
          .text("Total Abonado:", x0 + 290, y + 28)
          .text(`$ ${fPeso($n(op.total_abonado))}`, x0 + 390, y + 28, { width: 110, align: "right" });

        // Signature
        y += 80;
        doc.moveTo(x0 + 300, y).lineTo(x0 + 480, y).strokeColor("#000").stroke();
        doc.font("Helvetica").fontSize(8)
          .text("Firma y Sello", x0 + 350, y + 4);
      });

      const opNumStr = op.numero ? String(parseInt((op.numero as string).split("-")[1] || "0")).padStart(5, "0") : String(op.id);
      const provNameOp = ((op.razon_social as string) || "").replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, "").substring(0, 20);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${provNameOp}_OP_${opNumStr}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Certificado de Retención Ingresos Brutos (IIBB) ──────────────────────

  app.get("/api/exports/cert-retencion/:opId", requireAuth, async (req, res) => {
    try {
      const opId = parseInt(req.params.opId);
      const opRes = await db.execute(sql`
        SELECT po.*, s.razon_social, s.cuit AS supplier_cuit, s.condicion_iva, s.domicilio, s.localidad, s.alicuota_iibb
        FROM payment_orders po
        JOIN accounting_suppliers s ON s.id = po.supplier_id
        WHERE po.id = ${opId} AND po.retencion_iibb > 0
      `);
      if (!opRes.rows.length) return res.status(404).json({ error: "OP no encontrada o sin retención de Ingresos Brutos" });
      const op = opRes.rows[0] as any;

      const retIibb = $n(op.retencion_iibb);

      // Base = suma de netos de las facturas de la OP (no el total)
      const netosRes = await db.execute(sql`
        SELECT COALESCE(SUM(pi.monto_neto), 0) AS base_netos
        FROM payment_order_items poi
        JOIN purchase_invoices pi ON pi.id = poi.invoice_id
        WHERE poi.payment_order_id = ${opId}
      `);
      const baseNetos = $n((netosRes.rows[0] as any)?.base_netos);
      const base = baseNetos > 0 ? baseNetos : $n(op.total_facturas);

      const alicuotaUsed = op.alicuota_iibb_op ? parseFloat(op.alicuota_iibb_op)
        : op.alicuota_iibb ? parseFloat(op.alicuota_iibb)
        : base > 0 ? (retIibb / base) * 100 : 0;
      const alicuota = alicuotaUsed.toFixed(2);

      const pdfBuf = await genPDF((doc) => {
        const x0 = 40;
        let y = 40;

        // Header
        doc.rect(x0, y, 515, 60).strokeColor("#333").lineWidth(1).stroke();
        doc.font("Helvetica-Bold").fontSize(14)
          .text("CERTIFICADO DE RETENCION", x0, y + 8, { align: "center", width: 515 });
        doc.font("Helvetica-Bold").fontSize(10)
          .text("Regimen: INGRESOS BRUTOS - SIRCAR", x0, y + 30, { align: "center", width: 515 });
        doc.font("Helvetica").fontSize(8)
          .text("Provincia de Entre Ríos", x0, y + 44, { align: "center", width: 515 });
        y += 70;

        // Agent info
        doc.font("Helvetica-Bold").fontSize(9).text("AGENTE DE RETENCION:", x0, y);
        doc.font("Helvetica").fontSize(9)
          .text(`Empresa: ${H.empresa}`, x0, y + 14)
          .text(`CUIT: ${H.cuit}`, x0, y + 27)
          .text(`Domicilio: ${H.domicilio} - ${H.localidad}`, x0, y + 40);
        y += 60;

        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#999").stroke();
        y += 10;

        // Supplier info
        doc.font("Helvetica-Bold").fontSize(9).text("BENEFICIARIO:", x0, y);
        doc.font("Helvetica").fontSize(9)
          .text(`Empresa: ${op.razon_social}`, x0, y + 14)
          .text(`CUIT: ${op.supplier_cuit}`, x0, y + 27)
          .text(`Cond. IVA: ${op.condicion_iva}`, x0, y + 40)
          .text(`Domicilio: ${op.domicilio || ""} - ${op.localidad || ""}`, x0, y + 53);
        y += 72;

        doc.moveTo(x0, y).lineTo(555, y).strokeColor("#999").stroke();
        y += 10;

        // Datos de la OP
        doc.font("Helvetica-Bold").fontSize(9).text("DATOS DE LA RETENCION:", x0, y);
        y += 16;

        const tbl: [string, string][] = [
          ["Fecha de Pago", fDate(op.fecha)],
          ["N° de OP", op.numero],
          ["Importe Base de Calculo", `$ ${fPeso(base)}`],
          ["Alicuota Aplicada", "0%"],
          ["Importe de Retencion", `$ ${fPeso(retIibb)}`],
        ];

        for (const [label, value] of tbl) {
          doc.font("Helvetica-Bold").text(`${label}:`, x0, y, { continued: true, width: 220 })
            .font("Helvetica").text(`  ${value}`);
          y += 14;
        }
        y += 20;

        // Signature
        doc.moveTo(x0 + 300, y).lineTo(x0 + 480, y).strokeColor("#000").stroke();
        doc.font("Helvetica").fontSize(8).text("Firma y Sello Agente de Retencion", x0 + 290, y + 4);
        doc.text(fDate(new Date()), x0, y + 4);
      });

      const opNum = op.numero ? String(parseInt(op.numero.split("-")[1] || "0")).padStart(5, "0") : String(opId);
      const provNameCert = (op.razon_social || "").replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, "").substring(0, 20);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${provNameCert}_RETIIBB_${opNum}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ── Recibo de Cobro — Cuenta Corriente ───────────────────────────────────────
  app.get("/api/account-movements/:id/receipt-pdf", requireAuth, async (req, res) => {
    try {
      const { id } = req.params;

      const movResult = await db.execute(sql`SELECT * FROM account_movements WHERE id = ${id}`);
      const mov = movResult.rows[0] as any;
      if (!mov) return res.status(404).json({ error: "Movimiento no encontrado" });
      if (mov.type !== "pago") return res.status(400).json({ error: "Solo se generan recibos para movimientos de pago" });

      const createdAt = new Date(mov.created_at);
      const year = createdAt.getFullYear();

      // Assigned at creation and backfilled once by migrate.ts. It must not
      // change when a previous receipt is voided.
      let recibo = mov.receipt_number as string | null;
      if (!recibo) {
        // Linked reservation/group payments are outside this feature and may
        // still have no durable number. Preserve their legacy PDF numbering
        // instead of changing them to an ID-derived fallback.
        const numResult = await db.execute(sql`
          SELECT COUNT(*)::int AS num FROM account_movements
          WHERE type = 'pago'
            AND EXTRACT(YEAR FROM created_at) = ${year}
            AND created_at <= ${mov.created_at}
        `);
        const recNum = parseInt((numResult.rows[0] as any).num) || 1;
        recibo = `REC-${year}-${String(recNum).padStart(4, "0")}`;
      }

      let entityName = "";
      let entityDoc = "";
      let entityAddress = "";

      if (mov.entity_type === "guest") {
        const r = await db.execute(sql`
          SELECT first_name, last_name, cuil_cuit, document_type, document_number, direccion, localidad
          FROM guests WHERE id = ${mov.entity_id}
        `);
        const g = r.rows[0] as any;
        if (g) {
          entityName = `${g.first_name} ${g.last_name}`;
          entityDoc = g.cuil_cuit
            ? `CUIL/CUIT ${g.cuil_cuit}`
            : g.document_number
            ? `${g.document_type || "DNI"} ${g.document_number}`
            : "";
          entityAddress = [g.direccion, g.localidad].filter(Boolean).join("  ·  ");
        }
      } else if (mov.entity_type === "company") {
        const r = await db.execute(sql`
          SELECT razon_social, nombre_fantasia, cuil_cuit, direccion, localidad
          FROM companies WHERE id = ${mov.entity_id}
        `);
        const c = r.rows[0] as any;
        if (c) {
          entityName = c.nombre_fantasia || c.razon_social;
          entityDoc = c.cuil_cuit ? `CUIT ${c.cuil_cuit}` : "";
          entityAddress = [c.direccion, c.localidad].filter(Boolean).join("  ·  ");
        }
      } else if (mov.entity_type === "agency") {
        const r = await db.execute(sql`
          SELECT razon_social, nombre_fantasia, cuil_cuit, direccion, localidad
          FROM agencies WHERE id = ${mov.entity_id}
        `);
        const a = r.rows[0] as any;
        if (a) {
          entityName = a.nombre_fantasia || a.razon_social;
          entityDoc = a.cuil_cuit ? `CUIT ${a.cuil_cuit}` : "";
          entityAddress = [a.direccion, a.localidad].filter(Boolean).join("  ·  ");
        }
      }

      const amount = Math.abs($n(mov.amount));
      const pageW = 595;
      const x0 = 50;

      const retentions: { concepto: string; monto: number | string }[] = Array.isArray(mov.retentions) ? mov.retentions : [];
      const retentionsTotal = retentions.reduce((sum, r) => sum + $n(r.monto), 0);

      const allocResult = await db.execute(sql`
        SELECT a.amount AS applied_amount, c.date AS cargo_date, c.description AS cargo_description, c.amount AS cargo_amount
        FROM account_movement_allocations a
        JOIN account_movements c ON c.id = a.cargo_id
        WHERE a.pago_id = ${id} AND a.voided = false
        ORDER BY c.date ASC
      `);
      const allocations = allocResult.rows as any[];

      const ownBrand = req.xeniaPmsAccess ? await readPropertyDocumentBranding("Xenia") : undefined;
      const receiptColor = ownBrand?.color ?? "#1a3a5c";
      const receiptBrand = ownBrand ? { nombre: ownBrand.name, empresa: ownBrand.legal, cuit: "", domicilio: ownBrand.address, localidad: "" } : H;
      const pdfBuf = await genPDF((doc) => {
        const H = receiptBrand;
        // ─── Header azul ───────────────────────────────────────────────────
        doc.rect(0, 0, pageW, 108).fill(receiptColor);
        doc.fill("white").font("Helvetica-Bold").fontSize(13)
          .text(H.nombre, x0, 20, { width: pageW - 160 });
        doc.font("Helvetica").fontSize(8.5)
          .text([H.empresa, H.cuit && `CUIT ${H.cuit}`].filter(Boolean).join(" · "), x0, 37)
          .text([H.domicilio, H.localidad].filter(Boolean).join(" · "), x0, 50);

        doc.fill("white").font("Helvetica-Bold").fontSize(22)
          .text("RECIBO", pageW - 145, 18, { width: 120, align: "right" });
        doc.font("Helvetica-Bold").fontSize(10)
          .text(`Nº ${recibo}`, pageW - 145, 48, { width: 120, align: "right" });
        if (mov.voided) {
          doc.save();
          doc.rotate(-12, { origin: [pageW / 2, 75] });
          doc.fillColor("#d32f2f").opacity(0.85).font("Helvetica-Bold").fontSize(38)
            .text("ANULADO", 185, 60, { width: 250, align: "center" });
          doc.restore();
        }

        // ─── Bloque: Recibimos de ─────────────────────────────────────────
        let y = 128;
        doc.fill("#000000");
        doc.rect(x0, y, pageW - 100, 72).strokeColor("#cccccc").lineWidth(0.5).stroke();
        doc.font("Helvetica").fontSize(7.5).fill("#888")
          .text("Recibimos de:", x0 + 10, y + 9);
        doc.font("Helvetica-Bold").fontSize(11).fill("#111")
          .text(entityName || "—", x0 + 10, y + 21, { width: pageW - 125 });
        if (entityDoc) doc.font("Helvetica").fontSize(9).fill("#444").text(entityDoc, x0 + 10, y + 38);
        if (entityAddress) doc.font("Helvetica").fontSize(8.5).fill("#666").text(entityAddress, x0 + 10, y + 51);

        // ─── Bloque: Importe ──────────────────────────────────────────────
        y += 87;
        doc.rect(x0, y, pageW - 100, 52).strokeColor("#cccccc").lineWidth(0.5).stroke();
        doc.font("Helvetica").fontSize(7.5).fill("#888").text("La suma de pesos:", x0 + 10, y + 9);
        doc.font("Helvetica-Bold").fontSize(18).fill(receiptColor)
          .text(`$${fPeso(amount)}`, x0 + 10, y + 21, { width: 300 });

        // ─── Bloque: Concepto ─────────────────────────────────────────────
        y += 67;
        doc.rect(x0, y, pageW - 100, 52).strokeColor("#cccccc").lineWidth(0.5).stroke();
        doc.font("Helvetica").fontSize(7.5).fill("#888").text("En concepto de:", x0 + 10, y + 9);
        doc.font("Helvetica").fontSize(9.5).fill("#111")
          .text(mov.description || "Cobro cuenta corriente", x0 + 10, y + 22, { width: pageW - 125 });
        let refY = 38;
        if (mov.payment_method) {
          const methodLabels: Record<string, string> = {
            transferencia: "Transferencia", cheque: "Cheque", efectivo: "Efectivo",
            compensacion: "Compensación", tarjeta: "Tarjeta de crédito",
            echeq: "eCheq", varios: "Varios medios",
          };
          const label = methodLabels[mov.payment_method] ?? mov.payment_method;
          doc.font("Helvetica").fontSize(8).fill("#444")
            .text(`Medio de pago: ${label}`, x0 + 10, y + refY);
          refY += 12;
        }
        if (mov.reference) {
          doc.font("Helvetica").fontSize(8).fill("#777")
            .text(`Referencia: ${mov.reference}`, x0 + 10, y + refY);
        }

        y += 67;

        // ─── Bloque: Comprobantes cancelados ───────────────────────────────
        if (allocations.length > 0) {
          const rowH = 16;
          const tableH = 22 + allocations.length * rowH + 8;
          doc.rect(x0, y, pageW - 100, tableH).strokeColor("#cccccc").lineWidth(0.5).stroke();
          doc.font("Helvetica").fontSize(7.5).fill("#888").text("Comprobantes cancelados:", x0 + 10, y + 8);
          let ty = y + 22;
          doc.font("Helvetica-Bold").fontSize(8).fill("#555")
            .text("Fecha", x0 + 10, ty, { width: 60 })
            .text("Concepto", x0 + 75, ty, { width: pageW - 100 - 210 })
            .text("Cargo", x0 + pageW - 100 - 130 + 10, ty, { width: 65, align: "right" })
            .text("Aplicado", x0 + pageW - 100 - 60 + 5, ty, { width: 65, align: "right" });
          ty += 13;
          doc.font("Helvetica").fontSize(8).fill("#222");
          for (const a of allocations) {
            doc.text(fDate(a.cargo_date), x0 + 10, ty, { width: 60 })
              .text(String(a.cargo_description || ""), x0 + 75, ty, { width: pageW - 100 - 210 })
              .text(`$${fPeso(Math.abs($n(a.cargo_amount)))}`, x0 + pageW - 100 - 130 + 10, ty, { width: 65, align: "right" })
              .text(`$${fPeso(Math.abs($n(a.applied_amount)))}`, x0 + pageW - 100 - 60 + 5, ty, { width: 65, align: "right" });
            ty += rowH;
          }
          y += tableH + 15;
        }

        // ─── Bloque: Retenciones ────────────────────────────────────────────
        if (retentions.length > 0) {
          const rowH = 14;
          const tableH = 22 + retentions.length * rowH + 12;
          doc.rect(x0, y, pageW - 100, tableH).strokeColor("#cccccc").lineWidth(0.5).stroke();
          doc.font("Helvetica").fontSize(7.5).fill("#888").text("Retenciones practicadas:", x0 + 10, y + 8);
          let ty = y + 22;
          doc.font("Helvetica").fontSize(8.5).fill("#222");
          for (const r of retentions) {
            doc.text(String(r.concepto || ""), x0 + 10, ty, { width: 300 })
              .text(`$${fPeso($n(r.monto))}`, x0 + pageW - 100 - 90, ty, { width: 80, align: "right" });
            ty += rowH;
          }
          doc.font("Helvetica-Bold").fontSize(8.5).fill(receiptColor)
            .text("Total retenido:", x0 + 10, ty + 2, { width: 300 })
            .text(`$${fPeso(retentionsTotal)}`, x0 + pageW - 100 - 90, ty + 2, { width: 80, align: "right" });
          y += tableH + 15;
        }

        // ─── Fecha ────────────────────────────────────────────────────────
        doc.font("Helvetica").fontSize(9).fill("#333")
          .text(`Fecha de pago: ${fDate(mov.date || mov.created_at)}`, x0, y)
          .text(`Registrado: ${fDate(mov.created_at)}`, x0, y + 14);
        if (mov.voided) {
          doc.font("Helvetica-Bold").fontSize(9).fill("#b91c1c")
            .text(`ANULADO: ${fDate(mov.voided_at)} · ${mov.voided_by || "—"}`, x0, y + 30);
          doc.font("Helvetica").fontSize(8).fill("#7f1d1d")
            .text(`Motivo: ${mov.void_reason || "—"}`, x0, y + 44, { width: pageW - 100 });
        }

        // ─── Líneas de firma ──────────────────────────────────────────────
        const sigY = y + 60;
        const half = (pageW - 100) / 2;
        doc.moveTo(x0, sigY).lineTo(x0 + half - 20, sigY).strokeColor("#aaa").lineWidth(0.5).stroke();
        doc.moveTo(x0 + half + 20, sigY).lineTo(pageW - 50, sigY).stroke();
        doc.font("Helvetica").fontSize(7.5).fill("#888")
          .text("Firma y aclaración del cobrador", x0, sigY + 5, { width: half - 20, align: "center" })
          .text("Sello del hotel", x0 + half + 20, sigY + 5, { width: half - 20, align: "center" });

        // ─── Pie ──────────────────────────────────────────────────────────
        doc.font("Helvetica").fontSize(6.5).fill("#bbb")
          .text(
            "Documento no válido como comprobante fiscal. Solo para uso interno.",
            x0, 782, { align: "center", width: pageW - 100 }
          );
      }, ownBrand?.name);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="recibo_${recibo}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
}
