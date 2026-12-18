import { formatDisplayDate } from "../../shared/date-display";
import type { Express } from "express";
import { formatReservationInvoiceRef } from "@shared/reservationFolio";
import { hydrateReservationPaymentInvoiceReferences } from "../billing/reservationPaymentInvoiceEvidence";
import PDFDocument from "pdfkit";
import path from "path";
import fs from "fs";
import { assetPath } from "../utils/assetPath";
import { storage } from "../db-storage";
import { requireAuth } from "../auth";
import type { FolioEntityType, FolioStatus, FolioWithMovements } from "@shared/schema";
import { formatArgentinaDateTime } from "../utils/argentinaDateTime";
import { db } from "../db";
import { sql } from "drizzle-orm";
import { getReservationFinancialSummary } from "@shared/reservationFolio";
import { loadReservationOperationalSummaries } from "../reservation-operational-balances";

const HOTEL_NAME    = "Maran Suites & Towers";
const HOTEL_ADDRESS = "Alameda de la Federación 698, Paraná, Entre Ríos";
const HOTEL_PHONE   = "+54 (0343) 503-8070";
const HOTEL_EMAIL   = "recepcion@maran.com.ar";

const ENTITY_LABELS: Record<string, string> = {
  reservation: "Reserva",
  restaurant_order: "Orden Restaurant",
  spa_account: "Cuenta SPA",
  group: "Grupo",
  event: "Evento",
  company: "Empresa",
  agency: "Agencia",
};

const MOVEMENT_LABELS: Record<string, string> = {
  charge: "Cargo",
  payment: "Pago",
  advance: "Anticipo",
  discount: "Descuento",
  adjustment: "Ajuste",
  transfer_in: "Transferencia entrada",
  transfer_out: "Transferencia salida",
  void: "Anulación",
};

function getMovementLabel(m: { type: string; sourceType?: string | null; receiptType?: string | null }): string {
  if (m.sourceType === "nota_debito" || m.receiptType?.startsWith("ND")) return "Nota de Débito";
  return MOVEMENT_LABELS[m.type] ?? m.type;
}

const PAYMENT_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  cash: "Efectivo",
  tarjeta_debito: "Tarj. Débito",
  debit_card: "Tarj. Débito",
  tarjeta_credito: "Tarj. Crédito",
  credit_card: "Tarj. Crédito",
  transferencia: "Transferencia",
  transfer: "Transferencia",
  mercadopago: "MercadoPago",
  cuenta_corriente: "Cta. Corriente",
  current_account: "Cta. Corriente",
  room_charge: "Cargo a Habitación",
};

type FolioPdfOperationalSummary = {
  operationalServices: number;
  activeHistoricalSettlements: number;
  operationalFolioBalance: number;
};

export function getFolioPdfTotals(
  folio: Pick<FolioWithMovements, "totalCharges" | "totalPayments" | "balance">,
  operationalSummary?: FolioPdfOperationalSummary,
) {
  return operationalSummary
    ? {
        chargesLabel: "Total Servicios",
        paymentsLabel: "Total Liquidaciones",
        balanceLabel: "SALDO OPERATIVO",
        charges: operationalSummary.operationalServices,
        payments: operationalSummary.activeHistoricalSettlements,
        balance: operationalSummary.operationalFolioBalance,
      }
    : {
        chargesLabel: "Total Cargos",
        paymentsLabel: "Total Pagado",
        balanceLabel: null,
        charges: folio.totalCharges ?? "0",
        payments: folio.totalPayments ?? "0",
        balance: parseFloat(folio.balance ?? "0"),
      };
}

function genFolioPDF(
  folio: FolioWithMovements,
  entityLabel?: string,
  paymentInvoiceMap?: Record<string, string>,
  operationalSummary?: FolioPdfOperationalSummary,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 0, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const fmtCurrency = (n: string | number) =>
      `$ ${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const fmtDate = (iso: string | Date) => {
      try {
        return formatArgentinaDateTime(iso);
      } catch { return String(iso); }
    };

    const pageW   = 595;
    const pageH   = 842;
    const margin  = 40;
    const cW      = pageW - margin * 2;   // content width = 515
    const L       = margin;
    const R       = pageW - margin;
    const NAVY    = "#1a3a6c";
    const ORANGE  = "#e8841a";
    const FOOTER_BG = "#8b4513";
    const DARK    = "#1a1a1a";
    const MUTED   = "#6b6b6b";
    const slate   = "#4a5568";
    const lightBg = "#f7f9fc";
    const rowAlt  = "#edf2f7";
    const green   = "#276749";
    const red     = "#9b2335";
    const balOrange = "#c05621";

    // ── HEADER IMAGE (mismo que presupuestos) ────────────────────────────
    const headerH = 148;
    const headerImgPath = assetPath("confirmacion-header.jpg");
    if (fs.existsSync(headerImgPath)) {
      doc.image(headerImgPath, 0, 0, { width: pageW, height: headerH, cover: [pageW, headerH] });
    } else {
      doc.rect(0, 0, pageW, headerH).fill(NAVY);
    }
    doc.rect(0, headerH, pageW, 5).fill(ORANGE);

    // ── TÍTULO + CÓDIGO FOLIO ────────────────────────────────────────────
    const titleY = headerH + 16;
    doc.fillColor("#888888").fontSize(7).font("Helvetica")
       .text("ESTADO DE CUENTA", margin, titleY, { characterSpacing: 2 });
    doc.fillColor(DARK).fontSize(17).font("Helvetica-Bold")
       .text(HOTEL_NAME, margin, titleY + 11, { width: 300 });
    doc.fillColor(MUTED).fontSize(8.5).font("Helvetica")
       .text("Hotel & Spa · Paraná, Entre Ríos", margin, titleY + 33);

    // Code box (right) — folio código + estado
    const statusLabel = folio.status === "open" ? "ABIERTO" : folio.status === "closed" ? "CERRADO" : "FACTURADO";
    const codeBoxW = 138;
    const codeBoxX = pageW - margin - codeBoxW;
    doc.roundedRect(codeBoxX, titleY, codeBoxW, 44, 5).fillAndStroke("#f8f4ef", ORANGE);
    doc.fillColor("#888888").fontSize(7).font("Helvetica")
       .text("FOLIO", codeBoxX, titleY + 7, { width: codeBoxW, align: "center", characterSpacing: 0.3 });
    doc.fillColor("#333333").fontSize(11).font("Helvetica-Bold")
       .text(folio.codigo, codeBoxX, titleY + 19, { width: codeBoxW, align: "center" });
    doc.fillColor("#aaaaaa").fontSize(7).font("Helvetica")
       .text(statusLabel, codeBoxX, titleY + 33, { width: codeBoxW, align: "center" });

    // ── INFO BAR ─────────────────────────────────────────────────────────
    let y = titleY + 56;
    doc.moveTo(margin, y).lineTo(R, y).strokeColor("#e0e0e0").lineWidth(0.5).stroke();
    y += 10;

    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text("Tipo de cuenta", L, y);
    doc.font("Helvetica-Bold").fontSize(9).fillColor(DARK)
       .text(ENTITY_LABELS[folio.entityType] ?? folio.entityType, L, y + 11);

    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text("Fecha apertura", L + 155, y);
    doc.font("Helvetica-Bold").fontSize(9).fillColor(DARK)
       .text(fmtDate(folio.openedAt ?? ""), L + 155, y + 11);

    if (folio.closedAt) {
      doc.font("Helvetica").fontSize(8).fillColor(MUTED).text("Fecha cierre", L + 310, y);
      doc.font("Helvetica-Bold").fontSize(9).fillColor(DARK)
         .text(fmtDate(folio.closedAt), L + 310, y + 11);
    }

    y += 28;
    doc.moveTo(margin, y).lineTo(R, y).strokeColor("#e0e0e0").lineWidth(0.5).stroke();
    y += 10;

    // ── REFERENCIA ───────────────────────────────────────────────────────
    if (entityLabel) {
      doc.roundedRect(L, y, cW, 24, 4).fillAndStroke("#fffbf0", ORANGE);
      doc.font("Helvetica").fontSize(8).fillColor(MUTED).text("Referencia:", L + 8, y + 5);
      const refText = entityLabel.length > 92 ? entityLabel.slice(0, 92) + "…" : entityLabel;
      doc.font("Helvetica-Bold").fontSize(9).fillColor(DARK).text(refText, L + 72, y + 5, { width: cW - 80 });
      y += 32;
    } else {
      y += 4;
    }

    // ── TABLA: header ────────────────────────────────────────────────────
    y += 6;
    const COL = { date: L, type: L + 100, method: L + 190, desc: L + 295, amt: R };
    const ROW_H = 18;

    doc.roundedRect(L, y, cW, ROW_H, 3).fill(NAVY);
    doc.font("Helvetica-Bold").fontSize(8).fillColor("white");
    doc.text("Fecha / Hora",  COL.date   + 4, y + 5);
    doc.text("Tipo",          COL.type   + 4, y + 5);
    doc.text("Método pago",   COL.method + 4, y + 5);
    doc.text("Descripción",   COL.desc   + 4, y + 5);
    doc.text("Importe",       COL.amt - 55,   y + 5, { width: 55, align: "right" });
    y += ROW_H;

    // ── TABLA: rows ───────────────────────────────────────────────────────
    // Separate void/NC movements — they get their own section below totals
    const regularMovements = folio.movements.filter(m => m.type !== "void");
    const voidMovements    = folio.movements.filter(m => m.type === "void");

    if (regularMovements.length === 0) {
      doc.rect(L, y, cW, 28).fill(lightBg);
      doc.font("Helvetica").fontSize(9).fillColor(MUTED)
         .text("Sin movimientos registrados.", L + 10, y + 9);
      y += 28;
    } else {
      for (let i = 0; i < regularMovements.length; i++) {
        const m = regularMovements[i];
        const isDebit = ["charge", "transfer_in"].includes(m.type);
        const isTransferOut = m.type === "transfer_out";
        const isTransferIn = m.type === "transfer_in";
        const isTransfer = isTransferOut || isTransferIn;
        const isNotaDebito = (m as any).sourceType === "nota_debito" || (m as any).receiptType?.startsWith("ND");
        const rowBg = isTransferOut ? "#fff7ed" : isTransferIn ? "#eff6ff" : isNotaDebito ? "#fffbeb" : (i % 2 === 0 ? "#ffffff" : "#fafafa");
        doc.rect(L, y, cW, ROW_H).fill(rowBg).stroke("#eeeeee");
        // Left accent stripe for transfer rows and ND rows
        if (isTransfer) {
          doc.rect(L, y, 3, ROW_H).fill(isTransferOut ? "#f97316" : "#3b82f6");
        } else if (isNotaDebito) {
          doc.rect(L, y, 3, ROW_H).fill("#d97706");
        }

        doc.font("Helvetica").fontSize(8).fillColor(MUTED)
           .text(fmtDate(m.createdAt ?? ""), COL.date + 4, y + 5, { width: 92 });
        doc.fillColor(isTransferOut ? "#c2410c" : isTransferIn ? "#1d4ed8" : isNotaDebito ? "#92400e" : DARK)
           .text(getMovementLabel(m as any), COL.type + 4, y + 5, { width: 90 });
        const payLabel = m.paymentMethod ? (PAYMENT_LABELS[m.paymentMethod] ?? m.paymentMethod) : "—";
        doc.fillColor(MUTED)
           .text(payLabel, COL.method + 4, y + 5, { width: 100 });
        const invText = (paymentInvoiceMap && m.sourceId) ? paymentInvoiceMap[m.sourceId] : null;
        const rawDesc = (m.description || "—").replace(/\s*\[xfer:[^\]]+\]/, "");
        const desc = invText
          ? (rawDesc.length > 14 ? rawDesc.slice(0, 14) + "… " : rawDesc + " ") + invText
          : (rawDesc.length > 28 ? rawDesc.slice(0, 28) + "…" : rawDesc);
        doc.fillColor(invText ? "#1a4f8a" : DARK)
           .text(desc, COL.desc + 4, y + 5, { width: 98 });
        doc.font("Helvetica-Bold").fontSize(8)
           .fillColor(isDebit ? red : green)
           .text(fmtCurrency(m.amount), COL.amt - 55, y + 5, { width: 55, align: "right" });

        y += ROW_H;
        if (y > pageH - 100) {
          doc.addPage();
          y = 40;
          doc.roundedRect(L, y, cW, ROW_H, 3).fill(NAVY);
          doc.font("Helvetica-Bold").fontSize(8).fillColor("white");
          doc.text("Fecha / Hora",  COL.date   + 4, y + 5);
          doc.text("Tipo",          COL.type   + 4, y + 5);
          doc.text("Método pago",   COL.method + 4, y + 5);
          doc.text("Descripción",   COL.desc   + 4, y + 5);
          doc.text("Importe",       COL.amt - 55,   y + 5, { width: 55, align: "right" });
          y += ROW_H;
        }
      }
    }

    // ── TOTALES ───────────────────────────────────────────────────────────
    y += 14;
    doc.moveTo(L, y).lineTo(R, y).strokeColor(ORANGE).lineWidth(1).stroke();
    y += 12;

    const totalPanelX = R - 200;
    const displayTotals = getFolioPdfTotals(folio, operationalSummary);
    const balance = Number(displayTotals.balance);

    const totals = [
      { label: displayTotals.chargesLabel, value: displayTotals.charges, color: red },
      { label: displayTotals.paymentsLabel, value: displayTotals.payments, color: green },
    ];
    for (const t of totals) {
      doc.font("Helvetica").fontSize(9).fillColor(MUTED)
         .text(t.label, totalPanelX, y, { width: 100 });
      doc.font("Helvetica-Bold").fontSize(9).fillColor(t.color)
         .text(fmtCurrency(t.value), totalPanelX + 104, y, { width: 92, align: "right" });
      y += 15;
    }

    // Saldo final
    y += 4;
    const saldoColor = balance > 0 ? balOrange : balance < 0 ? "#2b6cb0" : green;
    const saldoLabel = displayTotals.balanceLabel ??
      (balance > 0 ? "SALDO PENDIENTE" : balance < 0 ? "SALDO A FAVOR" : "SALDO SALDADO");
    doc.roundedRect(totalPanelX - 6, y - 5, 202, 28, 4)
       .fill(balance > 0 ? "#fff5e6" : balance < 0 ? "#ebf4ff" : "#f0fff4");
    doc.rect(totalPanelX - 6, y - 5, 3, 28).fill(saldoColor);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(saldoColor)
       .text(saldoLabel, totalPanelX, y, { width: 100 });
    doc.font("Helvetica-Bold").fontSize(12).fillColor(saldoColor)
       .text(fmtCurrency(balance), totalPanelX + 100, y - 1, { width: 96, align: "right" });

    // ── ANULACIONES / NC section (only when void movements exist) ─────────
    if (voidMovements.length > 0) {
      y += 36;
      // Tightened threshold: needs room for header row + at least one data row + footer (72px)
      if (y > pageH - 140) { doc.addPage(); y = 40; }

      // Section header — orange bar
      doc.rect(L, y, cW, ROW_H).fill(ORANGE);
      doc.font("Helvetica-Bold").fontSize(8).fillColor("white");
      doc.text("Anulaciones / Notas de Crédito", L + 6, y + 5);
      doc.text("Importe", COL.amt - 55, y + 5, { width: 55, align: "right" });
      y += ROW_H;

      for (const m of voidMovements) {
        if (y > pageH - 100) { doc.addPage(); y = 40; }
        doc.rect(L, y, cW, ROW_H).fill("#fff8f0").stroke("#ffcc80").lineWidth(0.5);
        doc.rect(L, y, 3, ROW_H).fill("#e65100");

        doc.font("Helvetica").fontSize(8).fillColor(MUTED)
           .text(fmtDate(m.createdAt ?? ""), COL.date + 4, y + 5, { width: 92 });
        doc.fillColor("#bf360c").font("Helvetica-Bold").fontSize(8)
           .text(getMovementLabel(m as any), COL.type + 4, y + 5, { width: 90 });
        const rawDescV = (m.description || "—").replace(/\s*\[xfer:[^\]]+\]/, "");
        const descV = rawDescV.length > 40 ? rawDescV.slice(0, 40) + "…" : rawDescV;
        doc.fillColor("#bf360c").font("Helvetica").fontSize(8)
           .text(descV, COL.method + 4, y + 5, { width: 195 });
        doc.font("Helvetica-Bold").fontSize(8).fillColor("#bf360c")
           .text(fmtCurrency(m.amount), COL.amt - 55, y + 5, { width: 55, align: "right" });

        y += ROW_H;
      }
      y += 6;
    }

    // ── FOOTER (mismo que presupuestos) ───────────────────────────────────
    // Guard: if content y is too close to footer position, push footer to a new page
    const footerY = pageH - 72;
    if (y > footerY - 20) { doc.addPage(); }
    doc.rect(0, footerY, pageW, 72).fill(FOOTER_BG);
    const logoPath = assetPath("hotel-logo.png");
    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, margin, footerY + 14, { width: 95 });
    }
    const cx = margin + 100;
    const cw = cW - 200;
    doc.fillColor("#ffffff").fontSize(8).font("Helvetica")
       .text(HOTEL_ADDRESS, cx, footerY + 13, { width: cw, align: "center" });
    doc.fillColor("#ffffff").fontSize(8).font("Helvetica")
       .text(`${HOTEL_EMAIL}  ·  ${HOTEL_PHONE}`, cx, footerY + 26, { width: cw, align: "center" });
    doc.fillColor("#cccccc").fontSize(7).font("Helvetica")
       .text("CUIT 33-68110008-9 · Responsable Inscripto", cx, footerY + 40, { width: cw, align: "center" });
    doc.fillColor("#ffffff").fontSize(10).font("Helvetica-Bold")
       .text("MARAN.COM.AR", pageW - margin - 100, footerY + 26, { width: 100, align: "right" });
    const ts = formatArgentinaDateTime(new Date());
    doc.fillColor("#aaaaaa").fontSize(6).font("Helvetica")
       .text(`Generado el ${ts}`, margin, footerY + 57, { width: cW, align: "center" });

    doc.end();
  });
}

export function registerFolioRoutes(app: Express) {

  // Balance breakdown by entity type — MUST be before /:entityType/:entityId
  app.get("/api/folios/stats/by-entity-type", requireAuth, async (req, res) => {
    try {
      const { db } = await import("../db");
      const { sql } = await import("drizzle-orm");
      const result = await db.execute(sql`
        SELECT
          entity_type,
          COUNT(*) AS total_folios,
          COUNT(*) FILTER (WHERE status = 'open') AS open_folios,
          COALESCE(SUM(balance::numeric) FILTER (WHERE status = 'open' AND balance::numeric > 0), 0) AS pending_balance,
          COALESCE(SUM(total_charges::numeric), 0) AS total_charges,
          COALESCE(SUM(total_payments::numeric), 0) AS total_payments
        FROM folios
        GROUP BY entity_type
        ORDER BY pending_balance DESC
      `);
      res.json(result.rows);
    } catch (error) {
      console.error("Error fetching folio breakdown:", error);
      res.status(500).json({ error: "Error al obtener desglose" });
    }
  });

  // MUST be before /:entityType/:entityId to avoid route collision
  app.get("/api/folios/stats/summary", requireAuth, async (req, res) => {
    try {
      const { db } = await import("../db");
      const { folios } = await import("@shared/schema");
      const { sql } = await import("drizzle-orm");

      const [totals] = await db.select({
        open: sql<number>`COUNT(*) FILTER (WHERE status = 'open')`,
        closed: sql<number>`COUNT(*) FILTER (WHERE status = 'closed')`,
        total_balance: sql<number>`COALESCE(SUM(balance::numeric), 0)`,
        total_charges: sql<number>`COALESCE(SUM(total_charges::numeric), 0)`,
        total_payments: sql<number>`COALESCE(SUM(total_payments::numeric), 0)`,
      }).from(folios);

      res.json({
        openFolios: Number(totals.open),
        closedFolios: Number(totals.closed),
        totalBalance: Number(totals.total_balance),
        totalCharges: Number(totals.total_charges),
        totalPayments: Number(totals.total_payments),
      });
    } catch (error) {
      console.error("Error fetching folio stats:", error);
      res.status(500).json({ error: "Error al obtener estadísticas de folios" });
    }
  });

  // Daily movements — all folio_movements for a given date across all modules
  app.get("/api/folios/movements/by-date", requireAuth, async (req, res) => {
    try {
      const { db } = await import("../db");
      const { sql } = await import("drizzle-orm");

      const date = (req.query.date as string) || new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
      const entityType = req.query.entityType as string | undefined;
      const movType = req.query.type as string | undefined;

      let query = sql`
        SELECT
          fm.id,
          fm.folio_id,
          fm.type,
          fm.amount,
          fm.description,
          fm.source_type,
          fm.source_id,
          fm.payment_method,
          fm.registered_by,
          fm.receipt_type,
          fm.created_at,
          f.codigo,
          f.entity_type,
          f.entity_id
        FROM folio_movements fm
        JOIN folios f ON fm.folio_id = f.id
        WHERE DATE(fm.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires') = ${date}
      `;

      if (entityType && entityType !== "all") {
        query = sql`${query} AND f.entity_type = ${entityType}`;
      }
      if (movType && movType !== "all") {
        query = sql`${query} AND fm.type = ${movType}`;
      }

      query = sql`${query} ORDER BY fm.created_at ASC`;

      const result = await db.execute(query);

      const rows = result.rows.map((r: any) => ({
        id: r.id,
        folioId: r.folio_id,
        type: r.type,
        amount: r.amount,
        description: r.description,
        sourceType: r.source_type,
        sourceId: r.source_id,
        paymentMethod: r.payment_method,
        registeredBy: r.registered_by,
        receiptType: r.receipt_type,
        createdAt: r.created_at,
        folioCodigo: r.codigo,
        entityType: r.entity_type,
        entityId: r.entity_id,
      }));

      // Daily totals
      const charges = rows.filter((r: any) => ["charge", "transfer_in"].includes(r.type)).reduce((s: number, r: any) => s + Number(r.amount), 0);
      const payments = rows.filter((r: any) => ["payment", "advance"].includes(r.type)).reduce((s: number, r: any) => s + Number(r.amount), 0);
      const discounts = rows.filter((r: any) => r.type === "discount").reduce((s: number, r: any) => s + Number(r.amount), 0);

      res.json({ date, movements: rows, totals: { charges, payments, discounts } });
    } catch (error) {
      console.error("Error fetching daily movements:", error);
      res.status(500).json({ error: "Error al obtener movimientos del día" });
    }
  });

  // PDF export — must be before /:entityType/:entityId
  app.get("/api/folios/:entityType/:entityId/pdf", requireAuth, async (req, res) => {
    try {
      const { entityType, entityId } = req.params;
      let folio = await storage.getFolioWithMovementsByEntity(
        entityType as FolioEntityType, entityId,
      );
      // El folio recién se crea con el primer cargo o pago (getOrCreateFolio).
      // Una reserva/evento/grupo sin ningún movimiento todavía no tiene fila
      // en `folios`, así que "Imprimir Folio" daba 404 ("Folio no encontrado")
      // aunque no hubiera nada mal — se crea vacío acá para poder imprimirlo.
      if (!folio && ["reservation", "group", "event"].includes(entityType)) {
        await storage.getOrCreateFolio(entityType as FolioEntityType, entityId);
        folio = await storage.getFolioWithMovementsByEntity(
          entityType as FolioEntityType, entityId,
        );
      }
      if (!folio) return res.status(404).json({ error: "Folio no encontrado" });

      // Try to build a readable entity label
      let entityLabel = entityId;
      let reservationForPdf: Awaited<ReturnType<typeof storage.getReservation>> | null = null;
      try {
        if (entityType === "reservation") {
          const resv = await storage.getReservation(entityId);
          reservationForPdf = resv ?? null;
          if (resv) {
            const g = resv.guest as any;
            const guestName = g
              ? (g.tipoPersona === "juridica"
                  ? (g.firstName ?? "")
                  : `${g.lastName ?? ""} ${g.firstName ?? ""}`.trim())
              : "";
            const room = (resv as any).room?.roomNumber ?? resv.roomId;
            entityLabel = `${resv.reservationCode} — ${guestName} — Hab. ${room} (${formatDisplayDate(resv.checkInDate)} → ${formatDisplayDate(resv.checkOutDate)})`;
          }
        } else if (entityType === "event") {
          const evt = await storage.getEvent(entityId);
          if (evt) entityLabel = `${evt.name} (${formatDisplayDate(evt.startDate)})`;
        } else if (entityType === "group") {
          const grp = await storage.getGroup(entityId);
          if (grp) entityLabel = `${grp.name}`;
        }
      } catch { /* non-critical */ }
      if (entityType === "reservation" && !reservationForPdf) {
        return res.status(404).json({ error: "Reserva no encontrada para el folio" });
      }
      const reservationSummary = reservationForPdf
        ? (await loadReservationOperationalSummaries([reservationForPdf])).get(entityId)
        : undefined;

      // Build invoice map: folio_movement.sourceId (payment id) -> invoice badge text
      let paymentInvoiceMap: Record<string, string> | undefined;
      const buildBadge = (invoiceRef: string): string | null => formatReservationInvoiceRef(invoiceRef);
      if (entityType === "reservation") {
        try {
          const { db } = await import("../db");
          const { sql } = await import("drizzle-orm");
          const rows = await db.execute(sql`
            SELECT id, invoice_ref FROM payments
            WHERE reservation_id = ${entityId} AND invoice_ref IS NOT NULL
          `);
          if (rows.rows && rows.rows.length > 0) {
            paymentInvoiceMap = {};
            for (const row of await hydrateReservationPaymentInvoiceReferences(entityId, rows.rows as any[])) {
              const badge = !row.invoiceLinkFailed ? buildBadge(String(row.invoiceRef ?? row.invoice_ref)) : null;
              if (badge) paymentInvoiceMap[row.id as string] = badge;
            }
          }
        } catch (e) { console.error("[folio-pdf] invoice map reservation:", e); }
      } else if (entityType === "group") {
        try {
          const { db } = await import("../db");
          const { sql } = await import("drizzle-orm");
          const rows = await db.execute(sql`
            SELECT id, invoice_ref FROM group_payments
            WHERE group_id = ${entityId} AND invoice_ref IS NOT NULL
          `);
          if (rows.rows && rows.rows.length > 0) {
            paymentInvoiceMap = {};
            for (const row of rows.rows as any[]) {
              const badge = buildBadge(row.invoice_ref as string);
              if (badge) paymentInvoiceMap[row.id as string] = badge;
            }
          }
        } catch (e) { console.error("[folio-pdf] invoice map group:", e); }
      } else if (entityType === "event") {
        try {
          const { db } = await import("../db");
          const { sql } = await import("drizzle-orm");
          const rows = await db.execute(sql`
            SELECT id, invoice_ref FROM event_payments
            WHERE event_id = ${entityId} AND invoice_ref IS NOT NULL
          `);
          if (rows.rows && rows.rows.length > 0) {
            paymentInvoiceMap = {};
            for (const row of rows.rows as any[]) {
              const badge = buildBadge(row.invoice_ref as string);
              if (badge) paymentInvoiceMap[row.id as string] = badge;
            }
          }
        } catch (e) { console.error("[folio-pdf] invoice map event:", e); }
      }

      const pdf = await genFolioPDF(folio, entityLabel, paymentInvoiceMap, reservationSummary);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="folio-${folio.codigo}.pdf"`);
      res.send(pdf);
    } catch (error) {
      console.error("Error generating folio PDF:", error);
      res.status(500).json({ error: "Error generando el PDF del folio" });
    }
  });

  app.get("/api/folios/:entityType/:entityId", requireAuth, async (req, res) => {
    try {
      const { entityType, entityId } = req.params;
      const folio = await storage.getFolioWithMovementsByEntity(
        entityType as FolioEntityType,
        entityId,
      );
      if (!folio) {
        return res.json(null);
      }
      if (entityType === "reservation") {
        const [charges, payments, invoiceRows] = await Promise.all([
          storage.getCharges(entityId),
          storage.getPayments(entityId),
          db.execute(sql`
            SELECT id, tipo_comprobante, punto_venta, numero, monto_total,
                   monto_acreditado, estado
            FROM sales_invoices
            WHERE reserva_id = ${entityId}
              AND tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion')
              AND estado IN ('emitida','parcial','anulada')
          `),
        ]);
        const reservation = await storage.getReservation(entityId);
        const reservedRows = await db.execute(sql`
          SELECT credit_reapplication_intent FROM sales_invoices
          WHERE reserva_id = ${entityId}
            AND estado IN ('autorizacion_pendiente','emitida')
            AND reconciliation_status IN ('pendiente','error','requiere_revision')
            AND credit_reapplication_intent IS NOT NULL
        `);
        const roomTotal = Number(reservation?.totalRoomAmount || 0) ||
          Number(reservation?.finalRatePerNight || 0) * Number(reservation?.nights || 0);
        const financialSummary = getReservationFinancialSummary(
          roomTotal, charges, payments, invoiceRows.rows as any[],
        );
        const reserved = (reservedRows.rows as any[]).reduce((sum, row) =>
          sum + (Array.isArray(row.credit_reapplication_intent?.payments)
            ? row.credit_reapplication_intent.payments.reduce((s: number, p: any) => s + (Number(p?.amount) || 0), 0)
            : 0), 0);
        financialSummary.availableReleasedCredit = Math.max(0, financialSummary.availableReleasedCredit - reserved);
        financialSummary.releasedAvailableAdvance = financialSummary.availableReleasedCredit;
        res.json({
          ...folio,
          financialSummary,
        });
        return;
      }
      res.json(folio);
    } catch (error) {
      console.error("Error fetching folio:", error);
      res.status(500).json({ error: "Error al obtener el folio" });
    }
  });

  app.post("/api/folios/:entityType/:entityId/ensure", requireAuth, async (req, res) => {
    try {
      const { entityType, entityId } = req.params;
      const folio = await storage.getOrCreateFolio(entityType as FolioEntityType, entityId);
      res.json(folio);
    } catch (error) {
      console.error("Error creating folio:", error);
      res.status(500).json({ error: "Error al crear el folio" });
    }
  });

  app.post("/api/folios/:folioId/movements", requireAuth, async (req, res) => {
    try {
      const { folioId } = req.params;
      const folio = await storage.getFolioById(folioId);
      if (!folio) return res.status(404).json({ error: "Folio no encontrado" });

      const { type, amount, description, paymentMethod, sourceType, sourceId, registeredBy, receiptType } = req.body;
      const movement = await storage.addFolioAdjustment(
        folioId, type, parseFloat(amount), description,
        registeredBy, undefined, undefined,
      );
      res.status(201).json(movement);
    } catch (error) {
      console.error("Error adding folio movement:", error);
      res.status(500).json({ error: "Error al agregar movimiento al folio" });
    }
  });

  app.post("/api/folios/:folioId/close", requireAuth, async (req, res) => {
    try {
      const { folioId } = req.params;
      const user = (req as any).user;
      const folio = await storage.closeFolio(folioId, user?.username || "sistema");
      res.json(folio);
    } catch (error) {
      console.error("Error closing folio:", error);
      res.status(500).json({ error: "Error al cerrar el folio" });
    }
  });

  app.post("/api/folios/:folioId/reopen", requireAuth, async (req, res) => {
    try {
      const { folioId } = req.params;
      const [updated] = await (await import("../db")).db
        .update((await import("@shared/schema")).folios)
        .set({ status: "open", closedAt: null, closedBy: null })
        .where((await import("drizzle-orm")).eq((await import("@shared/schema")).folios.id, folioId))
        .returning();
      if (!updated) return res.status(404).json({ error: "Folio no encontrado" });
      res.json(updated);
    } catch (error) {
      console.error("Error reopening folio:", error);
      res.status(500).json({ error: "Error al reabrir el folio" });
    }
  });

  app.get("/api/folios", requireAuth, async (req, res) => {
    try {
      const { entityType, status } = req.query;
      const result = await storage.listFolios(
        entityType as FolioEntityType | undefined,
        status as FolioStatus | undefined,
      );
      res.json(result);
    } catch (error) {
      console.error("Error listing folios:", error);
      res.status(500).json({ error: "Error al listar folios" });
    }
  });

}
