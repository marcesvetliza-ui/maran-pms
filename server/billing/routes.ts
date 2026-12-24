import { validateOccasionalRecipient, saveOccasionalRecipient } from "./occasionalRecipient";
import { assertClosedStayInvoiceRequest } from "./closedStayInvoice";
import { registerAdvanceInvoiceReviewRoute } from "./registeredAdvanceInvoiceReview";
import { assertNewGroupCollectionPreflight } from './groupCollectionPreflight';
import { groupRetentionTotals } from "@shared/groupRetentions";
import { assertRoomBatchInvoice } from '../groupRoomInvoiceBatch';
import { groupRoomAdvanceInvoicePreview } from './groupRoomAdvanceInvoice';
import {isStandaloneSpaCashReceipt,settleStandaloneSpaCashReceipt} from './spaReceiptSettlement';
import {validateIndividualGroupPlan,assertIndividualGroupInvoice,assertGroupBillingAction} from './individualGroupFolio';
import { reconcileClosedCorrectionAccount } from './closedCorrectionAccount';
import { registerCashTenderRectificationRoutes } from './cashTenderRectificationRoutes';
import { closedCorrectionProof, loadClosedCorrection, correctionInvoiceBody, correctionError } from './closedReservationCorrection';
import { requireCreditNoteAccess } from './restaurantCreditNoteAccess';
import { restaurantInvoiceScope } from './restaurantInvoiceScope';
import { registerDebitNoteActionRoutes, restoreAnnulledDebitCredit, resumeDebitAnnulment } from './debitNoteActions';
import { isDebitAnnulmentCredit } from '@shared/debitNoteActions';
import { annulNonFiscalInvoice, nonFiscalAnnulmentProof, nonFiscalAnnulmentArea, canAnnulNonFiscalInvoice, validateNonFiscalAnnulmentReason, NON_FISCAL_VOID_PERMISSION } from "./nonFiscalAnnulment";
import { directInvoiceOperationProof } from "./directInvoiceReconciliation";
import { centerInvoiceRecoveryRequest } from "./centerInvoiceRecovery";
import { correctRejectedCenterInvoice } from "./correctRejectedCenterInvoice";
import { operationForInvoice } from "./operationJournal";
import { resolveFiscalRecipientDocument } from "./fiscalDocument";
import { discardInvalidCreditDraft, isInvalidOriginalDraft } from './discardInvalidCreditDraft';
import { chargeUnits, expandChargeUnitCoverage, groupedChargeCoverage, unitParent } from '@shared/chargeUnits';
import { accommodationNights, expandAccommodationCoverage, accommodationCoverageTotal, isAccommodationSource } from '@shared/accommodationNights';
import { assertReservationInvoiceRecoverable } from "./reservationRecoveryState";
import { giftVoucherItemsExpiryError } from "@shared/gift-voucher-expiry";
import { lockAccountTransferGroup, assertGroupAccountTransferBalance } from "../reservationAccountTransfer";
import { registerReceptionOperationRoutes } from "./receptionOperations";
import { registerCashCardRectificationRoutes } from './cashCardRectificationRoutes';
import { beginBillingOperation } from "./operationJournal";
import { nonFiscalCollectionError } from "@shared/cash-document-classification";
import { discardRejectedExemptInvoice, findRejectedExemptAttempt } from "./rejectedExemptInvoice";
import { registerGroupFiscalCashRecoveryRoutes } from "./groupFiscalCashRecovery";
import { recoverGroupCreditNote } from "./groupCreditRecovery";
import { ensureGroupFiscalCashInformation } from "./groupFiscalCash";
import { releaseReservationCredit,reclaimReservationCredit } from "./reservationCreditRelease";
import { calculateCheckoutDiscount, checkoutDiscountFromInvoice, type CheckoutDiscount } from "@shared/checkoutDiscount";
import {creditNoteAccountMovement, originalAccountChargeLinked} from './creditNoteAccountMovement';
import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import { db, pool } from "../db";
import { sql, desc, and, gte, lte, eq } from "drizzle-orm";
import { salesInvoices, invoiceCounters, folioMovements, charges, posConfigs, type InsertGiftVoucher, type AccountMovementArea } from "@shared/schema";
import { activeSalesRecord } from '../salesArchive';
import { getBillingConfig, updateBillingConfig } from "./billingConfig";
import { buildComprobanteAsociado, calcularMontos, emitirFactura, isNonFiscalTipo, NON_FISCAL_TIPOS, type NewInvoiceData } from "./invoiceService";
import {requireFiscalInvoiceForCredit,creditTypeForInvoice} from '../../shared/fiscal-document-types';
import { verifySaleCatalog } from "./verifySaleCatalog";
import { settleCenterSaleInvoice, validateCenterSalePaymentDetail, editCenterSaleInvoicePaymentMethod } from "./centerSaleSettlement";
import { editReservationInvoiceCashMethod } from "./reservationInvoicePaymentEdit";
import { editRestaurantInvoiceCashMethod } from "./restaurantInvoicePaymentEdit";
import { editEventInvoiceCashMethod } from "./eventInvoicePaymentEdit";
import { editSpaInvoiceCashMethod } from "./spaInvoicePaymentEdit";
import { editGroupInvoiceCashMethod } from "./groupInvoicePaymentEdit";
import { generarFacturaPDF, generarVoucherHabitacionPDF, type VoucherHabitacionData, type NotaCreditoInfo, type InvoiceGuestData, type FacturaRetenciones } from "./invoicePdf";
import { requireAuth, requireRole, requirePermission } from "../auth";
import { hasPermission } from "../permissions";
import { normalizeToSpanishPaymentMethod } from "../payment-method";
import { registerArcaCredentialDiagnosticRoutes } from "./credentialDiagnosticRoutes";
import { registerHomologationProbeRoutes } from "./homologationProbeRoutes";
import { audit } from "../audit";
import { storage, getArgentinaToday } from "../db-storage";
import { isEventCashArea } from "../cashArea";
import { assetPath } from "../utils/assetPath";
import {
  assertGroupInvoiceAllocation,
  assertGroupPaymentInvoiceEligibility,
  assertMasterFacturaTAllowed,
  attachGroupInvoiceCompositionSources,
  getGroupInvoiceComposition,
  getGroupInvoiceCompositionSources,
  getGroupInvoiceSnapshot,
  getPersistedGroupInvoiceCompositionSources,
} from "./groupInvoiceScope";
import { buildUnavailableGroupInvoiceComposition } from "@shared/groupInvoiceComposition";
import { allocateDebitReversalBySource } from "@shared/reservationDebitNote";
import { getOperationalReservationCharges, isInvoiceableReservationCharge } from "@shared/reservationFolio";
import { assertFinancialSchemaReady } from "../migrate";
import { withInvoiceAdvisoryLock } from "./invoiceAdvisoryLock";
import { withReservationFinancialLock, withFinancialScopeLock } from "../nightlyPricingGuard";
import { exposeInvoiceReconciliation } from "./reconciliationPresentation";
import { loadReservationTourismVat, applyTourismVatWaiver } from './tourismVat';
import { tourismVatSnapshot, tourismVatPortion, tourismVatFromInvoice, tourismCreditSnapshot, tourismCoveredAmount } from '@shared/tourismVat';
import {
  equalCreditSnapshots,
  findUniqueWholeAdvanceAllocation,
  getUncoveredReservationSettlement,
  prepareReservationCreditIntent,
  reconcileReservationCreditInvoice,
  type ReservationCreditIntent,
} from "./reservationCreditReconciliation";

// Etapa 3 del ABM de usuarios: mismos roles de antes, ahora como resourceKey
// propios en role_permissions (ver API_RESOURCE_PERMISSIONS en server/permissions.ts).
const NC_RECONCILIATION_RESOURCE_KEY = "api:billing:nc-reconciliation";
const SPA_WRITE_RESOURCE_KEY = "api:spa:write";
const SPA_INVOICE_PAYMENT_METHODS = ["efectivo", "tarjeta_debito", "tarjeta_credito", "transferencia", "mercadopago"];

// ── Cargar logo del hotel como Buffer (una sola vez, con caché) ───────────────
let _logoCache: Buffer | null | undefined = undefined; // undefined = no intentado

async function loadLogoBuffer(logoUrl?: string | null): Promise<Buffer | undefined> {
  // Prioridad: logo_url configurado → logo local del hotel
  if (logoUrl) {
    // Soporte para base64 data URI (subido desde la UI)
    if (logoUrl.startsWith("data:image/")) {
      try {
        const base64 = logoUrl.split(",")[1];
        if (base64) return Buffer.from(base64, "base64");
      } catch { /* fall through */ }
    }
    // URL pública
    try {
      const res = await fetch(logoUrl);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch { /* fall through */ }
  }
  // Logo local del hotel (fallback)
  if (_logoCache !== null) {
    if (_logoCache !== undefined) return _logoCache;
    try {
      const localPath = assetPath("hotel-logo.png");
      _logoCache = fs.readFileSync(localPath);
      return _logoCache;
    } catch {
      _logoCache = null; // mark as unavailable
    }
  }
  return undefined;
}

function parseInvoiceSourceAmounts(invoice: any): Record<string, number> {
  const parseJson = (value: unknown) => {
    if (typeof value !== "string") return value;
    try { return JSON.parse(value); } catch { return null; }
  };
  const total = parseFloat(String(invoice.monto_total || 0)) || 0;
  const credited = parseFloat(String(invoice.monto_acreditado || 0)) || 0;
  const explicit = parseJson(invoice.source_charge_amounts);
  const creditMaps = parseJson(invoice.credit_source_charge_amounts);
  const debitMaps = parseJson(invoice.debit_source_charge_amounts);
  const hasPerSourceCredits = Array.isArray(creditMaps);
  const result: Record<string, number> = {};

  if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
    for (const [id, amount] of Object.entries(explicit as Record<string, unknown>)) {
      const value = parseFloat(String(amount)) || 0;
      const grossCredit = hasPerSourceCredits
        // Older rows may have been stored double-JSON-encoded (a jsonb scalar
        // string instead of an object); parse each aggregated entry defensively.
        ? creditMaps.reduce((sum: number, rawMap: any) => sum + (parseFloat(String(parseJson(rawMap)?.[id])) || 0), 0)
        : value * (total > 0 ? credited / total : 0);
      const debitReversal = Array.isArray(debitMaps)
        ? debitMaps.reduce((sum: number, rawMap: any) => sum + (parseFloat(String(parseJson(rawMap)?.[id])) || 0), 0)
        : 0;
      if (value > 0) result[id] = Math.max(0, value - Math.max(0, grossCredit - debitReversal));
    }
    for (const [id, amount] of Object.entries(checkoutDiscountFromInvoice(invoice)?.sourceAmounts || {})) result[id] = (result[id] || 0) + Number(amount);
    return result;
  }

  const activeRatio = total > 0 ? Math.max(0, total - credited) / total : 1;
  const idsValue = parseJson(invoice.source_charge_ids);
  const ids = Array.isArray(idsValue) ? idsValue.map(String) : [];
  const itemsValue = parseJson(invoice.items);
  if (Array.isArray(itemsValue) && itemsValue.length === ids.length) {
    ids.forEach((id, index) => {
      const value = parseFloat(String(itemsValue[index]?.subtotal ?? itemsValue[index]?.precioUnitario ?? 0)) || 0;
      if (value > 0) result[id] = value * activeRatio;
    });
  } else if (ids.length === 1 && total > 0) {
    result[ids[0]] = total - credited;
  }
  return result;
}

function getNotaCreditoAdjustmentSourceId(description: unknown): string | null {
  const match = String(description || "").match(/\[nc:\d+:([^\]]+)\]/);
  return match?.[1] || null;
}

function parseStoredJson(value: unknown): any {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
}

async function findLegacyInvoiceGroupId(invoiceId: number): Promise<string | null> {
  try {
    if (typeof (pool as any).query === "function") {
      const result = await (pool as any).query(
        "SELECT group_id FROM group_invoices WHERE sales_invoice_id = $1 LIMIT 1",
        [invoiceId],
      );
      return String(result?.rows?.[0]?.group_id || "") || null;
    }
    const result = await db.execute(sql`
      SELECT group_id
      FROM group_invoices
      WHERE sales_invoice_id = ${invoiceId}
      LIMIT 1
    `);
    return String((result.rows[0] as any)?.group_id || "") || null;
  } catch {
    return null;
  }
}

function invoiceValue(invoice: any, snakeCase: string, camelCase: string) {
  return invoice?.[snakeCase] ?? invoice?.[camelCase];
}

function getCreditSourceAmounts(invoice: any): Record<string, number> | null {
  const value = parseStoredJson(invoiceValue(invoice, "source_charge_amounts", "sourceChargeAmounts"));
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const amounts: Record<string, number> = {};
  for (const [sourceId, amount] of Object.entries(value)) {
    const numeric = Number(amount);
    if (!sourceId || !Number.isFinite(numeric) || numeric <= 0) return null;
    amounts[String(sourceId)] = Number(numeric.toFixed(2));
  }
  return Object.keys(amounts).length ? amounts : null;
}

function getOriginalItemBySource(original: any): Map<string, any> {
  const sourceIds = parseStoredJson(invoiceValue(original, "source_charge_ids", "sourceChargeIds"));
  const items = parseStoredJson(original.items);
  const result = new Map<string, any>();
  if (Array.isArray(sourceIds) && Array.isArray(items)) {
    sourceIds.forEach((sourceId, index) => {
      if (typeof sourceId === "string" && items[index]) result.set(sourceId, items[index]);
    });
  }
  return result;
}

/**
 * The external CAE has already been stored when this runs. Keep every local
 * effect in one transaction, with an idempotent per-source marker for the
 * charge adjustment, so it can safely be resumed after a process failure.
 */
async function reconcileReservationCreditNote(
  original: any,
  nc: any,
  user: any,
): Promise<any> {
  if (invoiceValue(nc, "reconciliation_status", "reconciliationStatus") === "conciliada") {
    return nc;
  }
  if (invoiceValue(nc, "estado", "estado") !== "emitida") {
    throw new Error("La Nota de Crédito todavía no fue autorizada y no puede conciliarse");
  }

  const sourceChargeAmounts = getCreditSourceAmounts(nc);
  if (!sourceChargeAmounts) {
    throw new Error("La NC pendiente no tiene un detalle válido por cargo para corregir el Folio");
  }
  const sourceItemById = getOriginalItemBySource(original);
  const originalTotal = Number(invoiceValue(original, "monto_total", "montoTotal") || 0);
  const alreadyCredited = Number(invoiceValue(original, "monto_acreditado", "montoAcreditado") || 0);
  const ncTotal = Number(invoiceValue(nc, "monto_total", "montoTotal") || 0);
  const mappedTotal = Object.values(sourceChargeAmounts).reduce((sum, amount) => sum + amount, 0);
  const originalReservationId = String(invoiceValue(original, "reserva_id", "reservaId") || "");
  const ncId = Number(invoiceValue(nc, "id", "id"));

  if (
    !originalReservationId ||
    !Number.isFinite(ncId) ||
    !Number.isFinite(originalTotal) ||
    !Number.isFinite(ncTotal) ||
    Math.abs(mappedTotal - ncTotal) > 0.01
  ) {
    throw new Error("La NC pendiente no coincide con la factura original; requiere revisión administrativa");
  }

  const newCredited = Math.min(originalTotal, alreadyCredited + ncTotal);
  const newState = newCredited >= originalTotal - 0.009 ? "anulada" : "parcial";
  const today = getArgentinaToday();
  const operator = user?.fullName || user?.username || "Sistema";
  const ncType = String(invoiceValue(nc, "tipo_comprobante", "tipoComprobante"));
  const ncPoint = Number(invoiceValue(nc, "punto_venta", "puntoVenta"));
  const ncNumber = Number(invoiceValue(nc, "numero", "numero"));

  const originalTipoComprobante = String(invoiceValue(original, "tipo_comprobante", "tipoComprobante"));
  const originalNroFacReal = `${originalTipoComprobante}-${String(invoiceValue(original, "numero", "numero")).padStart(8, "0")}`;

  await db.transaction(async (tx) => {
    await releaseReservationCredit(tx, original, nc);
    await tx.execute(sql`
      UPDATE sales_invoices
      SET nota_credito_id = ${ncId},
          monto_acreditado = ${newCredited.toFixed(2)},
          estado = ${newState}
      WHERE id = ${Number(invoiceValue(original, "id", "id"))}
    `);

    for (const [sourceId, amount] of Object.entries(sourceChargeAmounts)) {
      const marker = `[nc:${ncId}:${sourceId}]`;
      const originalItem = sourceItemById.get(sourceId);
      await tx.execute(sql`
        INSERT INTO charges (
          reservation_id, description, amount, date, category, created_by, status
        )
        SELECT
          ${originalReservationId},
          ${`Ajuste por NC ${ncType} ${String(ncPoint).padStart(4, "0")}-${String(ncNumber).padStart(8, "0")} — ${originalItem?.descripcion || sourceId} ${marker}`},
          ${String(-amount)},
          ${today},
          'adjustment',
          ${operator},
          'active'
        WHERE NOT EXISTS (
          SELECT 1 FROM charges
          WHERE reservation_id = ${originalReservationId}
            AND description LIKE ${`%${marker}%`}
        )
      `);
    }

    // Crediting a Factura T reverses its tourism VAT waiver too: the 21% that
    // was subtracted from the Folio when the FT was emitted no longer applies
    // to the credited portion — it must be owed again, since whatever
    // replaces this invoice (if anything) will not carry the same Decreto
    // 1043/2016 benefit.
    if (String(invoiceValue(original, "tipo_comprobante", "tipoComprobante")) === "FT") {
      for (const [sourceId, amount] of Object.entries(sourceChargeAmounts)) {
        const savedVat = tourismVatFromInvoice(nc);
        const reintegroReversal = savedVat
          ? (savedVat.sources[sourceId]?.waivedCents || 0) / 100
          : Number((amount * 0.21).toFixed(2));
        if (reintegroReversal <= 0.009) continue;
        const reintegroMarker = `[ft-nc:${ncId}:${sourceId}]`;
        await tx.execute(sql`
          INSERT INTO charges (
            reservation_id, description, amount, date, category, created_by, status
          )
          SELECT
            ${originalReservationId},
            ${`Reverso reintegro turismo — NC ${ncType} ${String(ncPoint).padStart(4, "0")}-${String(ncNumber).padStart(8, "0")} (Decreto 1043/2016) ${reintegroMarker}`},
            ${String(reintegroReversal)},
            ${today},
            'adjustment',
            ${operator},
            'active'
          WHERE NOT EXISTS (
            SELECT 1 FROM charges
            WHERE reservation_id = ${originalReservationId}
              AND description LIKE ${`%${reintegroMarker}%`}
          )
        `);
      }
    }

    await creditNoteAccountMovement(tx, original, nc);

    await tx.execute(sql`
      UPDATE sales_invoices
      SET reconciliation_status = 'conciliada',
          reconciliation_error = NULL,
          reconciliation_updated_at = now()
      WHERE id = ${ncId}
    `);
  });

  // Informativo en Caja de Recepción para control — una NC de reserva sigue
  // sin mover plata por sí misma (solo ajusta el Folio, arriba).
  try {
    if (ncTotal > 0) {
      const nroNC = `${ncType}-${String(ncNumber).padStart(8, "0")}`;
      await storage.registerCashMovement(
        "recepcion", "nota_credito", String(ncId),
        `${nroNC} s/${originalNroFacReal}`,
        "nc", String(ncTotal.toFixed(2)), "informational", operator,
      );
    }
  } catch (cashErr) {
    console.error("[NC reserva] Error registrando movimiento de caja:", cashErr);
  }

  return {
    ...nc,
    reconciliation_status: "conciliada",
    reconciliationStatus: "conciliada",
  };
}

async function resumeReservationCreditNote(
  original: any,
  pendingNc: any,
  user: any,
): Promise<any> {
  requireFiscalInvoiceForCredit(invoiceValue(original,'tipo_comprobante','tipoComprobante'));
  let nc = pendingNc;
  if (invoiceValue(nc, "reconciliation_status", "reconciliationStatus") !== "pendiente") {
    return nc;
  }

  if (invoiceValue(nc, "estado", "estado") === "autorizacion_pendiente") {
    const items = parseStoredJson(nc.items);
    const sourceChargeAmounts = getCreditSourceAmounts(nc);
    if (!Array.isArray(items) || !sourceChargeAmounts) {
      throw new Error("La NC pendiente no tiene datos suficientes para reintentar su autorización");
    }
    nc = await emitirFactura({
      tipoComprobante: invoiceValue(nc, "tipo_comprobante", "tipoComprobante"),
      cliente: {
        razonSocial: invoiceValue(original, "cliente_razon_social", "clienteRazonSocial"),
        cuit: invoiceValue(original, "cliente_cuit", "clienteCuit") || undefined,
        dni: invoiceValue(original, "cliente_dni", "clienteDni") || undefined,
        documentType: invoiceValue(original, "cliente_document_type", "clienteDocumentType") || undefined,
        condicionIva: invoiceValue(original, "cliente_condicion_iva", "clienteCondicionIva"),
        domicilio: invoiceValue(original, "cliente_domicilio", "clienteDomicilio") || undefined,
      },
      items,
      facturaOriginalId: Number(invoiceValue(original, "id", "id")),
      comprobanteAsociado: buildComprobanteAsociado(original),
      operador: user?.fullName || user?.username,
      puntoVentaOverride: Number(invoiceValue(nc, "punto_venta", "puntoVenta")),
      reservaId: String(invoiceValue(original, "reserva_id", "reservaId")),
      folioId: invoiceValue(original, "folio_id", "folioId") || undefined,
      cashFormaPago: invoiceValue(nc, "cash_forma_pago", "cashFormaPago") || undefined,
      sourceChargeIds: Object.keys(sourceChargeAmounts),
      sourceChargeAmounts,
      recoverableCreditNote: true,
      recoveryInvoiceId: Number(invoiceValue(nc, "id", "id")),
    } as NewInvoiceData);
  }

  return reconcileReservationCreditNote(original, nc, user);
}

class FolioInvoiceValidationError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message);
    this.name = "FolioInvoiceValidationError";
  }
}

const RESERVATION_INVOICE_PAYMENT_METHODS = new Set([
  "efectivo",
  "tarjeta",
  "tarjeta_credito",
  "debito",
  "tarjeta_debito",
  "transferencia",
  "mercadopago",
  "cheque",
  "echeq",
  "cuenta_corriente",
  "retencion_iibb",
  "retencion_ganancias",
  "retencion_iva",
]);

export function validateReservationInvoicePaymentDetail(
  detail: Array<{ method: string; amount: number }> | undefined,
  invoiceTotal: number,
) {
  if (!detail?.length) {
    throw new FolioInvoiceValidationError("La factura de reserva debe informar sus formas de pago");
  }
  const unknown = detail.find(row => !RESERVATION_INVOICE_PAYMENT_METHODS.has(row.method));
  if (unknown) {
    throw new FolioInvoiceValidationError(`Forma de pago inválida: ${unknown.method}`);
  }
  const paymentTotal = detail.reduce((sum, row) => sum + row.amount, 0);
  if (Math.abs(paymentTotal - invoiceTotal) > 0.02) {
    throw new FolioInvoiceValidationError(
      `Las formas de pago ($${paymentTotal.toFixed(2)}) no coinciden con el total de la factura ($${invoiceTotal.toFixed(2)})`,
    );
  }
}

/**
 * A folio can be open in more than one browser tab. Keep the source validation
 * and invoice creation in the same reservation-scoped critical section so two
 * tabs cannot both consume the same charge residual.
 *
 * A session advisory lock is intentionally used instead of an in-process
 * mutex: it coordinates every app instance that shares this PostgreSQL DB.
 */
async function withReservationInvoiceLock<T>(reservationId: string, action: () => Promise<T>): Promise<T> {
  return withReservationFinancialLock(reservationId, action);
}

async function reconcileReservationCreditSettlement(invoiceId: number, lockAlreadyHeld = false): Promise<void> {
  const invoiceRows = await db.execute(sql`
    SELECT id, reserva_id, tipo_comprobante, numero, estado, operador, credit_reapplication_intent
    FROM sales_invoices WHERE id = ${invoiceId}
  `);
  const invoice = invoiceRows.rows[0] as any;
  const intent = invoice?.credit_reapplication_intent;
  const settlement = intent?.settlement;
  if (!invoice || !intent?.operationId || !settlement || settlement.status === "completed") return;
  if (!["emitida", "parcial"].includes(String(invoice.estado))) return;

  try {
    const reconcile = async () => {
      const lockedRows = await db.execute(sql`
        SELECT credit_reapplication_intent FROM sales_invoices WHERE id = ${invoiceId}
      `);
      const lockedIntent = (lockedRows.rows[0] as any)?.credit_reapplication_intent;
      const lockedSettlement = lockedIntent?.settlement;
      if (!lockedSettlement || lockedSettlement.status === "completed") return;
      const amount = Number(lockedSettlement.amount) || 0;
      const canonicalReference = `credit-operation:${String(lockedIntent.operationId)}`;

      if (amount > 0 && lockedSettlement.destination === "closed_correction_cc") {
        await reconcileClosedCorrectionAccount(invoice, lockedIntent);
      } else if (amount > 0 && lockedSettlement.destination === "cuenta_corriente") {
        const reservation = await storage.getReservation(String(invoice.reserva_id));
        if (!reservation) throw new Error("No se encontró la reserva para registrar la liquidación CC");
        // El rótulo que se ve en Caja/Reportes debe identificar a la persona u
        // organización, no el id técnico de la operación (ese queda en el
        // campo "reference" para trazabilidad, sin mostrarse en pantalla).
        let ccOwnerName: string | null = null;
        if (lockedSettlement.ccEntityType === "company" && lockedSettlement.ccEntityId) {
          const company = await storage.getCompany(String(lockedSettlement.ccEntityId));
          ccOwnerName = company?.razonSocial || company?.nombreFantasia || "Empresa vinculada";
        } else if (lockedSettlement.ccEntityType === "agency" && lockedSettlement.ccEntityId) {
          const agency = await storage.getAgency(String(lockedSettlement.ccEntityId));
          ccOwnerName = agency?.razonSocial || agency?.nombreFantasia || "Agencia vinculada";
        }
        const guestLabel = reservation.guest
          ? `${reservation.guest.lastName}${reservation.guest.firstName ? ", " + reservation.guest.firstName : ""}`
          : null;
        const humanLabel = [
          ccOwnerName,
          `Reserva ${reservation.reservationCode}`,
          reservation.room?.roomNumber ? `Hab. ${reservation.room.roomNumber}` : null,
          guestLabel,
          "Liquidación CC",
        ].filter(Boolean).join(" — ");
        await storage.createReservationPaymentWithLedger({
          payment: {
            reservationId: String(invoice.reserva_id),
            amount: amount.toFixed(2),
            method: "cuenta_corriente",
            date: getArgentinaToday(),
            reference: canonicalReference,
            notes: lockedSettlement.label,
            invoiceRef: JSON.stringify({ id: invoice.id, operationId: lockedIntent.operationId }),
          } as any,
          sourceLabel: humanLabel,
          registeredBy: invoice.operador || undefined,
          accountSettlement: {
            entityType: lockedSettlement.ccEntityType,
            entityId: lockedSettlement.ccEntityId,
            description: lockedSettlement.label,
            reference: canonicalReference,
            createdBy: null,
            invoiceId: Number(invoice.id),
          },
        });
      } else if (amount > 0 && lockedSettlement.destination === "cash") {
        const existing = await db.execute(sql`
          SELECT 1 FROM cash_movements
          WHERE source_type = 'credit_invoice_settlement'
            AND source_id = ${String(invoiceId)}
            AND area = ${String(lockedSettlement.cashArea)}
            AND payment_method = ${String(lockedSettlement.method)}
            AND amount::numeric = ${amount}
            AND movement_type = 'income'
            AND anulado = false
          LIMIT 1
        `);
        if (!existing.rows.length) {
          await storage.registerCashMovement(
            lockedSettlement.cashArea,
            "credit_invoice_settlement",
            String(invoiceId),
            lockedSettlement.label,
            lockedSettlement.method,
            amount.toFixed(2),
            "income",
            invoice.operador || undefined,
          );
        }
      }

      await db.execute(sql`
        UPDATE sales_invoices
        SET credit_reapplication_intent = jsonb_set(
              jsonb_set(credit_reapplication_intent, '{settlement,status}', '"completed"'::jsonb),
              '{settlement,error}', 'null'::jsonb
            ),
            reconciliation_updated_at = now()
        WHERE id = ${invoiceId}
      `);
    };
    if (lockAlreadyHeld) await reconcile();
    else await withReservationInvoiceLock(String(invoice.reserva_id), reconcile);
  } catch (error: any) {
    await db.execute(sql`
      UPDATE sales_invoices
      SET credit_reapplication_intent = jsonb_set(
            credit_reapplication_intent,
            '{settlement,error}',
            to_jsonb(${String(error?.message || error)}::text)
          ),
          reconciliation_updated_at = now()
      WHERE id = ${invoiceId}
        AND credit_reapplication_intent->'settlement'->>'status' <> 'completed'
    `).catch(() => undefined);
    throw error;
  }
}

/** Serializes group-source validation and invoice persistence across app instances. */
async function withGroupInvoiceLock<T>(groupId: string, action: () => Promise<T>): Promise<T> {
  return withFinancialScopeLock(`group-invoice:${groupId}`, action);
}

/** Serializes SPA account validation and invoice persistence across app instances. */
async function withSpaInvoiceLock<T>(spaAccountId: string, action: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const lockKey = `spa-invoice:${spaAccountId}`;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [lockKey]);
    return await action();
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]).catch(() => undefined);
    client.release();
  }
}

export function registerBillingRoutes(app: Express) {
  registerDebitNoteActionRoutes(app);
  // Historical references stay readable for vouchers and folios, but an
  // archived document cannot start a new settlement or fiscal correction.
  const requireActiveInvoice = async (req: any, res: any, next: any) => {
    try {
      const archived = await db.execute(sql`SELECT 1 FROM sales_control_archive WHERE kind='invoice' AND record_id=${String(req.params.id)} LIMIT 1`);
      if (archived.rows.length) return res.status(409).json({ error: "El comprobante pertenece al archivo histórico de ventas y no admite nuevas operaciones" });
      next();
    } catch { res.status(503).json({ error: "No se pudo verificar el archivo de ventas" }); }
  };
  app.patch('/api/billing/invoices/:id', requireAuth, requireActiveInvoice);
  app.post('/api/billing/invoices/:id/settle-center', requireAuth, requireActiveInvoice);
  app.post('/api/billing/invoices/:id/nota-credito', requireAuth, requireCreditNoteAccess, requireActiveInvoice);
  app.post('/api/billing/invoices/:id/nota-debito', requireAuth, requireActiveInvoice);
  app.post('/api/billing/credit-notes/:id/reconcile', requireAuth, requirePermission(NC_RECONCILIATION_RESOURCE_KEY), requireActiveInvoice);
  registerGroupFiscalCashRecoveryRoutes(app);
  registerArcaCredentialDiagnosticRoutes(app);
  registerHomologationProbeRoutes(app);

  // GET /api/billing/config
  app.get("/api/billing/config", requireAuth, async (req, res) => {
    try {
      const config = await getBillingConfig();
      // Never expose certificates over the API
      const { arcaCert, arcaKey, ...safe } = config as any;
      res.json({ ...safe, hasArcaCert: !!arcaCert, hasArcaKey: !!arcaKey });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // PATCH /api/billing/config
  app.patch("/api/billing/config", requireAuth, async (req, res) => {
    try {
      const allowed = [
        "modoArca", "arcaAmbiente", "cuit", "razonSocial", "domicilioComercial", "localidad",
        "provincia", "cp", "condicionIva", "inicioActividades",
        "puntoVenta", "puntoVentaHomolog", "tipoPuntoVenta", "arcaCuit", "logoUrl",
        "arcaCert", "arcaKey", "iibb", "telefono",
      ];
      const data: any = {};
      for (const k of allowed) {
        if (req.body[k] !== undefined) data[k] = req.body[k];
      }
      const updated = await updateBillingConfig(data);
      const { arcaCert, arcaKey, ...safe } = updated as any;
      res.json({ ...safe, hasArcaCert: !!arcaCert, hasArcaKey: !!arcaKey });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST /api/billing/config/logo — sube logo del emisor como base64 data URI
  app.post("/api/billing/config/logo", requireAuth, async (req, res) => {
    try {
      const { imageData } = req.body;
      if (!imageData || !String(imageData).startsWith("data:image/")) {
        return res.status(400).json({ error: "Imagen inválida. Debe ser una imagen PNG o JPG." });
      }
      // Limit ~3MB base64 (~2.25MB image)
      if (String(imageData).length > 4_500_000) {
        return res.status(400).json({ error: "Imagen demasiado grande (máximo ~3 MB)." });
      }
      // Invalidate local logo cache so the new logo is used immediately
      _logoCache = undefined;
      await updateBillingConfig({ logoUrl: imageData });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // DELETE /api/billing/config/logo — elimina logo personalizado y vuelve al predeterminado
  app.delete("/api/billing/config/logo", requireAuth, async (req, res) => {
    try {
      _logoCache = undefined;
      await updateBillingConfig({ logoUrl: null });
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET /api/billing/debug-wsaa — devuelve respuesta CRUDA de WSAA (debug temporal)
  app.get("/api/billing/debug-wsaa", requireAuth, async (req, res) => {
    try {
      const config = await getBillingConfig();
      if (!config.arcaCert || !config.arcaKey) return res.json({ error: "Sin cert/key" });

      const forge = (await import("node-forge")).default;
      const certPem = config.arcaCert;
      const keyPem  = config.arcaKey;

      const now = new Date();
      const exp = new Date(now.getTime() + 12 * 60 * 60 * 1000);
      const toAR = (d: Date) => {
        const local = new Date(d.getTime() + -3 * 60 * 60 * 1000);
        return local.toISOString().slice(0, 19) + "-03:00";
      };
      const uniqueId = Math.floor(now.getTime() / 1000);
      const tra = `<?xml version="1.0" encoding="UTF-8"?>\n<loginTicketRequest version="1.0">\n  <header>\n    <uniqueId>${uniqueId}</uniqueId>\n    <generationTime>${toAR(now)}</generationTime>\n    <expirationTime>${toAR(exp)}</expirationTime>\n  </header>\n  <service>wsfe</service>\n</loginTicketRequest>`;

      const cert = forge.pki.certificateFromPem(certPem);
      const privateKey = forge.pki.privateKeyFromPem(keyPem);
      const p7 = (forge.pkcs7 as any).createSignedData();
      p7.content = forge.util.createBuffer(tra, "utf8");
      p7.addCertificate(cert);
      p7.addSigner({ key: privateKey, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
        authenticatedAttributes: [
          { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
          { type: forge.pki.oids.messageDigest },
          { type: forge.pki.oids.signingTime, value: new Date() },
        ] });
      p7.sign({ detached: false });
      const cms = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary").toString("base64");

      const envelope = `<?xml version="1.0" encoding="utf-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;

      const resp = await fetch("https://wsaa.afip.gov.ar/ws/services/LoginCms", {
        method: "POST",
        headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: '""' },
        body: envelope,
      });

      const text = await resp.text();
      res.json({ httpStatus: resp.status, rawResponse: text.slice(0, 2000) });
    } catch (e: any) {
      res.json({ error: e.message });
    }
  });

  // GET /api/billing/test-arca — diagnóstico de conexión ARCA (solo admin)
  app.get("/api/billing/test-arca", requireAuth, async (req, res) => {
    try {
      const config = await getBillingConfig();
      const ambiente = ((config as any).arcaAmbiente ?? "ficticio") as string;
      const result: Record<string, any> = { ambiente };

      if (ambiente === "ficticio") {
        return res.json({ ok: false, ambiente, error: "Modo ficticio activo — no hay conexión real con ARCA" });
      }
      if (!config.arcaCert || !config.arcaKey) {
        return res.json({ ok: false, ambiente, error: "Faltan certificado o clave privada" });
      }

      const { getTokenAuth } = await import("./wsaaClient");
      const { token, sign } = await getTokenAuth(
        config.arcaCert, config.arcaKey,
        ambiente as "homologacion" | "produccion"
      );
      result.wsaa = "ok";
      result.tokenPreview = token.slice(0, 30) + "...";

      // FEParamGetTiposCbte — consulta de solo lectura al WSFE
      const wsfeUrl = ambiente === "produccion"
        ? "https://servicios1.afip.gov.ar/wsfev1/service.asmx"
        : "https://wswhomo.afip.gov.ar/wsfev1/service.asmx";
      const cuit = (config.arcaCuit || config.cuit || "").replace(/-/g, "");
      const auth = `<ar:Auth><ar:Token>${token}</ar:Token><ar:Sign>${sign}</ar:Sign><ar:Cuit>${cuit}</ar:Cuit></ar:Auth>`;
      const envelope =
        `<?xml version="1.0" encoding="utf-8"?>` +
        `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">` +
        `<soapenv:Body><ar:FEParamGetTiposCbte>${auth}</ar:FEParamGetTiposCbte></soapenv:Body></soapenv:Envelope>`;

      const wsfeResp = await fetch(wsfeUrl, {
        method: "POST",
        headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: '"http://ar.gov.afip.dif.FEV1/FEParamGetTiposCbte"' },
        body: envelope,
        signal: AbortSignal.timeout(10000),
      });
      const wsfeText = await wsfeResp.text();
      const tipos = [...wsfeText.matchAll(/<Desc>([^<]+)<\/Desc>/g)].map(m => m[1]);
      const fault = wsfeText.match(/<faultstring>([^<]+)<\/faultstring>/);

      if (tipos.length > 0) {
        result.wsfe = "ok";
        result.tiposComprobante = tipos;
      } else if (fault) {
        result.wsfe = "error";
        result.wsfeError = fault[1];
      } else {
        result.wsfe = "error";
        result.wsfeError = "Respuesta inválida de WSFE";
      }

      // FECompUltimoAutorizado para FB
      const pv = config.puntoVenta ?? 1;
      const ultEnv =
        `<?xml version="1.0" encoding="utf-8"?>` +
        `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">` +
        `<soapenv:Body><ar:FECompUltimoAutorizado>${auth}<ar:PtoVta>${pv}</ar:PtoVta><ar:CbteTipo>6</ar:CbteTipo></ar:FECompUltimoAutorizado></soapenv:Body></soapenv:Envelope>`;
      const ultResp = await fetch(wsfeUrl, {
        method: "POST",
        headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: '"http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado"' },
        body: ultEnv,
        signal: AbortSignal.timeout(10000),
      });
      const ultText = await ultResp.text();
      const nroM = ultText.match(/<CbteNro>([^<]+)<\/CbteNro>/);
      if (nroM) {
        result.ultimoFB = Number(nroM[1]);
        result.proximoFB = Number(nroM[1]) + 1;
      }

      result.ok = result.wsfe === "ok";
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // GET /api/billing/next-number?tipo=FA
  app.get("/api/billing/next-number", requireAuth, async (req, res) => {
    try {
      const { tipo } = req.query as Record<string, string>;
      const config = await getBillingConfig();
      const pv = config.puntoVenta ?? 1;
      const row = await db.execute(sql`
        SELECT ultimo_numero FROM invoice_counters
        WHERE tipo_comprobante = ${tipo} AND punto_venta = ${pv}
      `);
      const last = (row.rows[0] as any)?.ultimo_numero ?? 0;
      res.json({ tipo, puntoVenta: pv, proximoNumero: last + 1 });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET /api/billing/invoices
  app.get("/api/billing/invoices", requireAuth, async (req, res) => {
    try {
      const { desde, hasta, tipo, clienteCuit, area, cliente, reservaId } = req.query as Record<string, string>;
      let whereClause = activeSalesRecord('invoice', sql`si.id`);
      if (desde) whereClause = sql`${whereClause} AND si.fecha_emision >= ${desde}`;
      if (hasta) whereClause = sql`${whereClause} AND si.fecha_emision <= ${hasta}`;
      if (tipo) whereClause = sql`${whereClause} AND si.tipo_comprobante = ${tipo}`;
      if (clienteCuit) whereClause = sql`${whereClause} AND si.cliente_cuit = ${clienteCuit}`;
      if (area === "recepcion") {
        // Reservation invoices originate in Reception even when a legacy or
        // exceptional fiscal point of sale has no pos_configs row.
        whereClause = sql`${whereClause} AND (
          si.reserva_id IS NOT NULL
          OR si.punto_venta IN (SELECT numero FROM pos_configs WHERE area = ${area} AND activo = true)
        )`;
      } else if (area === "restaurant") {
        whereClause = sql`${whereClause} AND ${restaurantInvoiceScope}`;
      } else if (area) {
        whereClause = sql`${whereClause}
          AND si.reserva_id IS NULL
          AND si.punto_venta IN (SELECT numero FROM pos_configs WHERE area = ${area} AND activo = true)`;
      }
      if (cliente) whereClause = sql`${whereClause} AND LOWER(si.cliente_razon_social) LIKE ${'%' + cliente.toLowerCase() + '%'}`;
      if (reservaId) whereClause = sql`${whereClause} AND si.reserva_id::text = ${reservaId}`;

      const rows = await db.execute(sql`
        SELECT si.*,
               ${directInvoiceOperationProof} AS _direct_invoice_operation,
               ${nonFiscalAnnulmentProof} AS non_fiscal_annulment,
               CASE
                 WHEN ${area === "restaurant"} THEN 'restaurant'
                 WHEN si.reserva_id IS NOT NULL THEN 'recepcion'
                 WHEN si.restaurant_order_id IS NOT NULL THEN 'restaurant'
                 WHEN EXISTS(SELECT 1 FROM restaurant_event_collections rec WHERE rec.invoice_id IN (si.id,orig.id)) THEN 'restaurant'
                 ELSE pc.area
               END AS area_name,
               g.name AS group_name,
               g.group_code AS group_code,
               orig.tipo_comprobante AS original_tipo,
               orig.numero           AS original_numero,
               orig.punto_venta      AS original_punto_venta,
               orig.fecha_emision    AS original_fecha_emision,
               orig.monto_total      AS original_monto_total,
               orig.cliente_razon_social AS original_cliente_razon_social,
               orig.cae              AS original_cae,
               orig.modo_ficticio    AS original_modo_ficticio,
               orig.estado           AS original_estado,
               orig.cash_forma_pago AS original_cash_forma_pago,
               orig.cash_forma_pago_detalle AS original_cash_forma_pago_detalle,
               orig.credit_reapplication_intent AS original_credit_reapplication_intent,
               ${originalAccountChargeLinked} AS original_account_charge_linked,
               EXISTS (
                 SELECT 1 FROM group_invoices gi
                 WHERE gi.sales_invoice_id = si.id AND gi.group_id = si.group_id
               ) AS direct_group_reconciliation_linked,
               EXISTS (
                 SELECT 1
                 FROM group_payments gp
                 WHERE gp.invoice_id = si.id
               ) AS group_reconciliation_linked
        FROM sales_invoices si
        LEFT JOIN pos_configs pc ON pc.numero = si.punto_venta
        LEFT JOIN groups g ON g.id = si.group_id
        LEFT JOIN sales_invoices orig
               ON orig.id = si.nota_credito_id
              AND si.tipo_comprobante IN ('NCA','NCB','NCC','NCT','NCM','NCMB')
        WHERE ${whereClause}
        ORDER BY si.created_at DESC
        LIMIT 200
      `);
      res.json(rows.rows.map((row: any) => ({ ...exposeInvoiceReconciliation(row), canAnnulNonFiscal: canAnnulNonFiscalInvoice(row) && hasPermission(String(req.user?.role || ""), NON_FISCAL_VOID_PERMISSION) })));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Pending reservation and group NCs remain visible outside date filters:
  // an authorized fiscal correction must be actionable until its Folio
  // adjustment has been committed.
  app.get("/api/billing/credit-note-reconciliations/pending", requireAuth, requirePermission(NC_RECONCILIATION_RESOURCE_KEY), async (_req, res) => {
    try {
      const rows = await db.execute(sql`
        SELECT
          nc.*,
          orig.tipo_comprobante AS original_tipo_comprobante,
          orig.punto_venta AS original_punto_venta,
          orig.numero AS original_numero,
          orig.monto_total AS original_monto_total,
          orig.cliente_razon_social AS original_cliente_razon_social
        FROM sales_invoices nc
        JOIN sales_invoices orig ON orig.id = nc.nota_credito_id
        WHERE (nc.reserva_id IS NOT NULL OR nc.group_id IS NOT NULL)
          AND ${activeSalesRecord('invoice', sql`nc.id`)}
          AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
          AND nc.reconciliation_status = 'pendiente'
        ORDER BY nc.reconciliation_updated_at NULLS FIRST, nc.created_at ASC
        LIMIT 100
      `);
      res.json(rows.rows.map((row: any) => ({ ...exposeInvoiceReconciliation(row), canDiscardInvalidOriginalDraft: _req.user?.role === "admin" && isInvalidOriginalDraft(row, row.original_tipo_comprobante) })));
    } catch (error: any) {
      res.status(500).json({ error: error.message || "No se pudieron cargar las conciliaciones pendientes" });
    }
  });

  // Admin cleanup consults ARCA only; it must never authorize or apply the NC.
  app.post("/api/billing/credit-notes/:id/discard-invalid-draft", requireAuth, requireRole(["admin"]), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "NC inválida" });
    try {
      assertFinancialSchemaReady();
      const candidate = (await db.execute(sql`SELECT reserva_id FROM sales_invoices WHERE id=${id}`)).rows[0] as any;
      const config = await getBillingConfig();
      const identity = { environment: String(config.arcaAmbiente), issuer: String(config.arcaCuit || config.cuit).replace(/\D/g, "") };
      const discard = () => discardInvalidCreditDraft(pool, id, String(candidate?.reserva_id || ""), req.user?.id || null, identity, async nc => {
        if (!config.arcaCert || !config.arcaKey) throw new Error("Faltan credenciales para consultar ARCA. Se conserva el intento.");
        const { getTokenAuth } = await import("./wsaaClient");
        const { feCompConsultar } = await import("./wsfevClient");
        const { token, sign } = await getTokenAuth(config.arcaCert, config.arcaKey, identity.environment as "homologacion" | "produccion");
        const document = resolveFiscalRecipientDocument({ cuit: nc.cliente_cuit, dni: nc.cliente_dni, documentType: nc.cliente_document_type });
        return feCompConsultar({ tipo: nc.tipo_comprobante, puntoVenta: Number(nc.punto_venta), numero: Number(nc.numero), cuitEmisor: identity.issuer, token, sign },
          identity.environment as "homologacion" | "produccion", { total: Number(nc.monto_total), fecha: String(nc.fecha_emision).replaceAll("-", ""), docTipo: document.tipo, docNro: document.numero });
      });
      res.json(candidate?.reserva_id ? await withReservationInvoiceLock(String(candidate.reserva_id), discard) : await discard());
    } catch (error: any) { res.status(error?.statusCode || 502).json({ error: error?.message || "No se pudo verificar ARCA. Se conserva el intento." }); }
  });

  // Explicit recovery action for a pending reservation NC. It never creates a
  // new invoice: it resumes the persisted authorization number, then applies
  // the pending invoice/Folio transaction.
  app.post("/api/billing/credit-notes/:id/reconcile", requireAuth, requirePermission(NC_RECONCILIATION_RESOURCE_KEY), async (req, res) => {
    try {
      const ncId = Number(req.params.id);
      if (!Number.isInteger(ncId) || ncId <= 0) {
        return res.status(400).json({ error: "Identificador de Nota de Crédito inválido" });
      }

      const initial = await db.execute(sql`
        SELECT nc.id, nc.nota_credito_id AS original_invoice_id
        FROM sales_invoices nc
        JOIN sales_invoices orig ON orig.id = nc.nota_credito_id
        WHERE nc.id = ${ncId}
          AND (nc.reserva_id IS NOT NULL OR nc.group_id IS NOT NULL)
          AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
        LIMIT 1
      `);
      if (!initial.rows.length) {
        return res.status(404).json({ error: "No se encontró una NC de reserva o grupo pendiente" });
      }

      // Query aliases avoid accidental field shadowing in the joined row.
      const initialNc = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${ncId} LIMIT 1`);
      const initialOriginal = await db.execute(sql`
        SELECT * FROM sales_invoices
        WHERE id = ${Number((initial.rows[0] as any).original_invoice_id)}
        LIMIT 1
      `);
      const nc = initialNc.rows[0] as any;
      const original = initialOriginal.rows[0] as any;
      if (original && isDebitAnnulmentCredit(nc)) return res.json(await resumeDebitAnnulment(original, nc, req));
      if(original)requireFiscalInvoiceForCredit(original.tipo_comprobante);
      if (nc?.group_id && !nc.reserva_id && original?.group_id === nc.group_id) {
        return res.json(await recoverGroupCreditNote(ncId,(req as any).user));
      }
      if (!nc || !original || !original.reserva_id) {
        return res.status(404).json({ error: "No se encontró la factura original de la NC" });
      }
      if (nc.reconciliation_status === "conciliada") {
        const accountRecovery = await withReservationInvoiceLock(String(original.reserva_id), () =>
          db.transaction(tx => creditNoteAccountMovement(tx, original, nc)));
        if (accountRecovery.status === "applied") await audit(req, "update", "sales_invoices",
          `Recuperación del descuento de NC ${ncId} en cuenta corriente`, {entityType:"sales_invoice",entityId:String(ncId),details:{creditNoteId:ncId, originalInvoiceId:original.id, amount:accountRecovery.amount}});
        return res.json({ ...nc, reconciliationStatus: "conciliada", alreadyReconciled: true, accountRecovery });
      }
      if (nc.reconciliation_status !== "pendiente") {
        return res.status(409).json({ error: "La NC no está disponible para conciliación automática" });
      }

      const result = await withReservationInvoiceLock(String(original.reserva_id), async () => {
        const lockedNc = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${ncId} LIMIT 1`);
        const lockedOriginal = await db.execute(sql`
          SELECT * FROM sales_invoices
          WHERE id = ${Number((lockedNc.rows[0] as any)?.nota_credito_id)}
          LIMIT 1
        `);
        const currentNc = lockedNc.rows[0] as any;
        const currentOriginal = lockedOriginal.rows[0] as any;
        if (!currentNc || !currentOriginal) throw new Error("La factura vinculada ya no está disponible");
        return resumeReservationCreditNote(currentOriginal, currentNc, (req as any).user);
      });

      res.json({ ...result, reconciliationRecovered: true });
    } catch (error: any) {
      const message = String(error?.message || "No se pudo conciliar la Nota de Crédito");
      const ncId = Number(req.params.id);
      if (Number.isInteger(ncId) && ncId > 0) {
        await db.execute(sql`
          UPDATE sales_invoices
          SET reconciliation_error = ${message},
              reconciliation_updated_at = now()
          WHERE id = ${ncId}
            AND reconciliation_status = 'pendiente'
        `).catch(() => undefined);
      }
      res.status(409).json({
        // Keep the persisted ARCA/reconciliation message as the primary error
        // so retry clients can show exactly what ARCA returned.
        error: message,
        reconciliation_error: message,
        reconciliationError: message,
        pendingCreditNoteId: ncId,
        reconciliationStatus: "pendiente",
      });
    }
  });

  // ── Purga de comprobantes no fiscales ────────────────────────────────────────
  // GET /api/billing/invoices/non-fiscal/count?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
  app.get("/api/billing/invoices/non-fiscal/count", requireRole(["admin", "resp_administracion"]), async (req, res) => {
    try {
      const { startDate, endDate } = req.query as Record<string, string>;
      if (!startDate || !endDate) {
        return res.status(400).json({ error: "startDate y endDate son requeridos" });
      }
      const result = await db.execute(sql`
        SELECT COUNT(*)::int AS total
        FROM sales_invoices
        WHERE ${activeSalesRecord('invoice',sql`id`)} AND tipo_comprobante IN (${sql.join(NON_FISCAL_TIPOS.map((t) => sql`${t}`), sql`, `)})
          AND fecha_emision >= ${startDate}
          AND fecha_emision <= ${endDate}
      `);
      res.json({ count: (result.rows[0] as any)?.total ?? 0 });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Financial documents require an individual reason and an atomic Caja audit.
  app.delete("/api/billing/invoices/non-fiscal", requireRole(["admin", "resp_administracion"]), (_req, res) => {
    res.status(409).json({ error: "El borrado masivo fue reemplazado por la eliminación individual con motivo y registro en Caja. Usá Eliminar comprobante desde Facturación." });
  });

  app.post("/api/billing/invoices/:id/annul-non-fiscal", requireAuth, requirePermission(NON_FISCAL_VOID_PERMISSION), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "Comprobante inválido" });
    try {
      const reason = validateNonFiscalAnnulmentReason(req.body?.reason);
      assertFinancialSchemaReady();
      const invoice = (await db.execute(sql`SELECT * FROM sales_invoices WHERE id=${id}`)).rows[0] as any;
      if (!invoice) return res.status(404).json({ error: "Comprobante no encontrado" });
      if (!isNonFiscalTipo(invoice.tipo_comprobante)) return res.status(400).json({ error: "Solo se pueden eliminar comprobantes no fiscales por esta opción." });
      const run = async () => {
        const area = await nonFiscalAnnulmentArea(pool, invoice);
        const shift = await storage.getOrCreateActiveTurno(area);
        return annulNonFiscalInvoice(pool, id, reason, { id: req.user?.id || null, name: req.user?.fullName || req.user?.username || "Usuario" }, area, shift.id, invoice);
      };
      const owned = () => invoice.reserva_id ? withReservationInvoiceLock(String(invoice.reserva_id), run)
        : invoice.group_id ? withGroupInvoiceLock(String(invoice.group_id), run)
        : invoice.spa_account_id ? withSpaInvoiceLock(String(invoice.spa_account_id), run) : run();
      res.json(await withFinancialScopeLock(`non-fiscal-void:${id}`, owned));
    } catch (error: any) { res.status(error?.statusCode || 409).json({ error: error?.message || "No se pudo eliminar el comprobante. Se conservaron los datos." }); }
  });

  // GET /api/billing/invoices/:id
  app.get("/api/billing/invoices/:id", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const row = await db.execute(sql`
        SELECT si.*,
               ${directInvoiceOperationProof} AS _direct_invoice_operation,
               ${nonFiscalAnnulmentProof} AS non_fiscal_annulment,
               COALESCE((
                 SELECT jsonb_agg(nc.source_charge_amounts)
                 FROM sales_invoices nc
                 WHERE nc.nota_credito_id = si.id
                   AND nc.tipo_comprobante IN ('NCA','NCB','NCC','NCT','NCM','NCMB')
                   AND nc.estado IN ('emitida','parcial','anulada')
                   AND (nc.reconciliation_status IS NULL OR nc.reconciliation_status='conciliada')
               ), '[]'::jsonb) AS credit_source_charge_amounts,
               orig.tipo_comprobante AS original_tipo,
               orig.numero           AS original_numero,
               orig.punto_venta      AS original_punto_venta,
               orig.fecha_emision    AS original_fecha_emision,
               orig.monto_total      AS original_monto_total,
               orig.cliente_razon_social AS original_cliente_razon_social,
               orig.cae              AS original_cae,
               orig.modo_ficticio    AS original_modo_ficticio,
               orig.estado           AS original_estado,
               orig.cash_forma_pago AS original_cash_forma_pago,
               orig.cash_forma_pago_detalle AS original_cash_forma_pago_detalle,
               orig.credit_reapplication_intent AS original_credit_reapplication_intent,
               ${originalAccountChargeLinked} AS original_account_charge_linked,
               EXISTS (
                 SELECT 1 FROM group_invoices gi
                 WHERE gi.sales_invoice_id = si.id AND gi.group_id = si.group_id
               ) AS direct_group_reconciliation_linked,
               EXISTS (
                 SELECT 1
                 FROM group_payments gp
                 WHERE gp.invoice_id = si.id
               ) AS group_reconciliation_linked,
               ev.id AS event_id,
               (
                 SELECT ep.method FROM event_payments ep
                 WHERE ep.event_id = ev.id AND ep.status = 'active'
                 ORDER BY ep.paid_at LIMIT 1
               ) AS event_payment_method,
               gp.payment_method_detail->0->>'method' AS group_payment_method
        FROM sales_invoices si
        LEFT JOIN sales_invoices orig
               ON orig.id = si.nota_credito_id
              AND si.tipo_comprobante IN ('NCA','NCB','NCC','NCT','NCM','NCMB')
        LEFT JOIN events ev ON ev.invoice_id = si.id
        LEFT JOIN group_payments gp ON gp.id = si.group_payment_id
        WHERE si.id = ${id}
      `);
      if (!row.rows.length) return res.status(404).json({ error: "Factura no encontrada" });
      const invoice = row.rows[0] as any;
      const sourceAmounts = parseStoredJson(invoice.source_charge_amounts);
      let compositionGroupId = invoice.group_id;
      if (!compositionGroupId) {
        compositionGroupId = await findLegacyInvoiceGroupId(Number(invoice.id));
      }
      const hasSourceAmounts = sourceAmounts
        && typeof sourceAmounts === "object"
        && !Array.isArray(sourceAmounts)
        && Object.keys(sourceAmounts).length > 0;
      const composition = compositionGroupId
        ? hasSourceAmounts
          ? await getGroupInvoiceComposition(
              compositionGroupId,
              sourceAmounts,
              getPersistedGroupInvoiceCompositionSources(invoice.items),
            )
          : buildUnavailableGroupInvoiceComposition(invoice.monto_total)
        : undefined;
      res.json({
        ...exposeInvoiceReconciliation(invoice),
        ...(composition ? { groupComposition: composition } : {}),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Reintenta únicamente la liquidación persistida; jamás vuelve a pedir CAE.
  app.post("/api/billing/invoices/:id/settle-center", requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "Factura inválida" });
    try {
      await settleCenterSaleInvoice(id, (req as any).user?.id || (req as any).user?.username);
      return res.json({ ok: true, invoiceId: id });
    } catch (error: any) {
      return res.status(error?.statusCode || 409).json({ error: error?.message || "No se pudo completar el cobro" });
    }
  });

  // POST /api/billing/invoices
  registerReceptionOperationRoutes(app);
  registerAdvanceInvoiceReviewRoute(app);
  registerCashCardRectificationRoutes(app);
  registerCashTenderRectificationRoutes(app);

  app.get('/api/reservations/:id/payments/:paymentId/invoice-preview', requireAuth, requirePermission('sidebar:/reservations'), async (req, res) => {
    try { res.json(await groupRoomAdvanceInvoicePreview(req.params.id, req.params.paymentId)); }
    catch (error: any) { res.status(error.statusCode || 500).json({ error: error.message }); }
  });

  const emitInvoiceHandler = async (req: Request, res: Response) => {
    try {
      if(req.body.correctionOriginalInvoiceId!==undefined && res.locals.closedCorrectionId!==Number(req.body.correctionOriginalInvoiceId))return res.status(400).json({error:"La corrección fiscal debe iniciarse desde la reserva cerrada."});
      if(typeof req.body?.tipoComprobante==='string'&&req.body.tipoComprobante.startsWith('NC'))return res.status(400).json({error:'La Nota de Crédito debe emitirse desde su factura fiscal original, no desde la emisión genérica de comprobantes.'});
      let { tipoComprobante, cliente, items, recipientMode, recipientConsumerFinal, recipientEntity, reservaId, paymentId: rawPaymentId, groupId: rawGroupId, groupPaymentId: rawGroupPaymentId, groupPaymentIntent, spaAccountId: rawSpaAccountId, folioId, puntoVenta: pvBody, puntoVentaOverride, cashArea, cashFormaPago, cashFormaPagoDetalle, cashLabel: cashLabelBody, ccEntityType, ccEntityId, sourceChargeIds, sourceChargeAmounts, observaciones, folioContext, creditReapplications, ordinaryAdvanceApplications, creditOperationId, reservationSettlementMethod } = req.body;
      // Waiver evidence is generated under the financial lock, never accepted
      // from the browser as an authority to reduce a source or reverse a credit.
      if (Array.isArray(items)) items = items.map(({ tourismVat: _ignored, ...item }: any) => item);
      const giftExpiryError = giftVoucherItemsExpiryError(items);
      if (giftExpiryError) return res.status(400).json({ error: giftExpiryError });
      await assertRoomBatchInvoice(req.body);
      await assertGroupBillingAction(req.body);
      if (req.body.prefacturaRecovery?.version === 2 && !isNonFiscalTipo(String(tipoComprobante)) && reservaId && typeof creditOperationId === "string" && /^[0-9a-f-]{20,}$/i.test(creditOperationId)) {
        assertFinancialSchemaReady();
        const config = await getBillingConfig();
        await withReservationFinancialLock(String(reservaId), async () => {
          await assertNewGroupCollectionPreflight(req.body);
          if (["homologacion", "produccion"].includes(String(config.arcaAmbiente))) {
            const selected = puntoVentaOverride ?? pvBody ?? (config.arcaAmbiente === "homologacion" ? config.puntoVentaHomolog : config.puntoVenta);
            await beginBillingOperation(db, { ...req.body, requestSnapshot: req.body, creditReapplicationIntent: { operationId: creditOperationId } }, {
              environment: String(config.arcaAmbiente), issuer: String(config.arcaCuit || config.cuit).replace(/\D/g, ""), pointOfSale: Number(selected), type: String(tipoComprobante),
            });
          }
        });
      }
      const collectionError = nonFiscalCollectionError(tipoComprobante, Array.isArray(cashFormaPagoDetalle) && cashFormaPagoDetalle.length ? cashFormaPagoDetalle.filter((row:any)=>Number(row?.amount)>0).map((row:any)=>row.method) : [cashFormaPago]);
      if (collectionError) return res.status(400).json({error:collectionError});
      if (isEventCashArea(cashArea)) {
        return res.status(400).json({ error: "La caja de Eventos está desactivada. Los cobros se registran en Administración o Recepción." });
      }
      let checkoutDiscount: CheckoutDiscount | undefined;
      if (!tipoComprobante || !cliente || !items?.length) {
        return res.status(400).json({ error: "tipoComprobante, cliente e items son requeridos" });
      }
      validateOccasionalRecipient(req.body);
      if (recipientMode === "centro_comprobantes" && !recipientEntity && req.body.recipientOccasional !== true && !(
        recipientConsumerFinal === true
        && ["FB", "FMB"].includes(tipoComprobante)
        && String(cliente.razonSocial || "").trim().toLowerCase() === "consumidor final"
        && String(cliente.condicionIva || "").trim().toLowerCase().replace(/[\s-]+/g, "_") === "consumidor_final"
        && !cliente.cuit && !cliente.dni
      )) {
        return res.status(400).json({ error: "Elegí una ficha real, Cliente ocasional o Consumidor Final para Factura B antes de emitir" });
      }
      if (recipientMode === "centro_comprobantes") {
        const catalogError = await verifySaleCatalog(items);
        if (catalogError) return res.status(400).json({ error: catalogError });
        validateCenterSalePaymentDetail(cashFormaPagoDetalle, calcularMontos(items, tipoComprobante).montoTotal, cashArea, recipientEntity);
      }
      if (req.body.recipientOccasional === true && req.body.saveOccasionalRecipient) {
        const saved = await saveOccasionalRecipient(req.body, String(req.user?.role || ""));
        recipientEntity = { type: saved.type, id: saved.id };
        req.body.recipientEntity = recipientEntity;
        if (saved.created) await audit(req, "create", "billing", "Cliente guardado desde una emisión ocasional", { entityType: saved.type, entityId: saved.id });
      }
      let verifiedRecipientEntity: NewInvoiceData["recipientEntity"];
      if (recipientEntity !== undefined) {
        const type = recipientEntity?.type;
        const id = recipientEntity?.id;
        if (!["guest", "company", "agency"].includes(type) || typeof id !== "string" || !id.trim()) {
          return res.status(400).json({ error: "La ficha del receptor no es válida" });
        }
        const rows = type === "guest"
          ? await db.execute(sql`SELECT first_name || ' ' || last_name AS name, cuil_cuit AS cuit, document_number AS dni, vat_condition AS iva FROM guests WHERE id = ${id} AND active = true LIMIT 1`)
          : type === "company"
            ? await db.execute(sql`SELECT razon_social AS name, cuil_cuit AS cuit, NULL::text AS dni, condicion_iva AS iva FROM companies WHERE id = ${id} LIMIT 1`)
            : await db.execute(sql`SELECT razon_social AS name, cuil_cuit AS cuit, NULL::text AS dni, condicion_iva AS iva FROM agencies WHERE id = ${id} LIMIT 1`);
        const record = rows.rows[0] as { name: string; cuit: string | null; dni: string | null; iva: string | null } | undefined;
        if (!record) return res.status(400).json({ error: "La ficha del receptor no existe o está inactiva" });
        const normalizedName = (v: unknown) => String(v || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
        const digits = (v: unknown) => String(v || "").replace(/\D/g, "");
        const normalizedIva = (v: unknown) => String(v || "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/^monotributista$/, "monotributo");
        if (normalizedName(cliente.razonSocial) !== normalizedName(record.name)
          || digits(cliente.cuit) !== digits(record.cuit)
          || (record.dni && String(cliente.dni || "").trim() !== record.dni)
          || (record.iva && normalizedIva(cliente.condicionIva) !== normalizedIva(record.iva))) {
          return res.status(400).json({ error: "Los datos del receptor no coinciden con la ficha elegida. Volvé a seleccionarla antes de emitir." });
        }
        verifiedRecipientEntity = { type, id };
      }
      // Las Notas de Crédito/Débito siempre deben asociarse a una factura existente
      // (exigencia de ARCA). Este endpoint genérico no tiene ese vínculo — deben
      // emitirse por los endpoints dedicados que sí lo exigen por diseño (el id de
      // la factura origen va en la URL): POST /api/billing/invoices/:id/nota-credito
      // y POST /api/billing/invoices/:id/nota-debito.
      const NC_ND_TYPES = new Set(["NCA", "NCB", "NCC", "NCT", "NCM", "NCMB", "NDA", "NDB", "NDC", "NDT", "NDM", "NDMB"]);
      if (NC_ND_TYPES.has(String(tipoComprobante))) {
        return res.status(400).json({
          error: "Las Notas de Crédito y Débito deben emitirse desde la factura original (usá 'Nota de Crédito/Débito' sobre un comprobante existente, no como comprobante nuevo).",
        });
      }
      // An invoice for an existing CC advance does not create a new
      // settlement: the payment row already owns the debt and is linked below
      // as part of issuance.  Requiring the browser's recovery operation key
      // here would reject this normal path (and make retries depend on a
      // client-generated random key).  Keep the operation identity mandatory
      // only for a new reservation CC settlement/reapplication.
      const normalizedCashFormaPagoDetalle = Array.isArray(cashFormaPagoDetalle)
        ? cashFormaPagoDetalle
          .map((entry: any) => ({
            // Un anticipo cargado en otra pantalla (ej. pagos de grupo) puede
            // tener guardada la grafía en inglés de la forma de pago
            // ("transfer", "credit_card") — son alias válidos en el resto del
            // sistema, pero la factura fiscal solo reconoce la grafía en
            // español. Se normaliza acá para no rechazar un pago legítimo.
            method: typeof entry?.method === "string" ? normalizeToSpanishPaymentMethod(entry.method) : "",
            amount: Number(entry?.amount),
          }))
          .filter((entry: { method: string; amount: number }) =>
            entry.method.length > 0 && Number.isFinite(entry.amount) && entry.amount > 0)
        : undefined;
      const isReservationCcSettlement =
        recipientMode !== "centro_comprobantes" && (reservationSettlementMethod === "cuenta_corriente" ||
        cashFormaPago === "cuenta_corriente");
      if (isReservationCcSettlement &&
        (!["guest", "company", "agency"].includes(String(ccEntityType)) || !ccEntityId) && !rawPaymentId) {
        return res.status(400).json({ error: "Seleccione un huésped, empresa o agencia para cargar a Cuenta Corriente" });
      }
      if (reservaId && isReservationCcSettlement && !creditOperationId && !rawPaymentId) {
        return res.status(400).json({ error: "operationId es requerido para una liquidación CC recuperable" });
      }
      if (isReservationCcSettlement) assertFinancialSchemaReady();
      const reservationId = reservaId === undefined || reservaId === null
        ? ""
        : String(reservaId).trim();
      if (reservationId && req.body.groupDocumentationOnly!==true && req.body.closedStayDocumentationOnly!==true) {
        const invoiceTotal = calcularMontos(items, tipoComprobante).montoTotal;
        validateReservationInvoicePaymentDetail(normalizedCashFormaPagoDetalle, invoiceTotal);
      }
      const paymentId = rawPaymentId === undefined || rawPaymentId === null ? "" : String(rawPaymentId).trim();
      const groupId = rawGroupId === undefined || rawGroupId === null ? "" : String(rawGroupId).trim();
      const groupPaymentId = rawGroupPaymentId === undefined || rawGroupPaymentId === null ? "" : String(rawGroupPaymentId).trim();
      let individualGroupId:string|undefined;
      let individualGroupPayments:any[]|undefined;
      const groupDocumentationOnly=req.body.groupDocumentationOnly===true;
      const closedStayDocumentationOnly = req.body.closedStayDocumentationOnly === true;
      if (closedStayDocumentationOnly && !hasPermission(String(req.user?.role || ""), "sidebar:/billing")) {
        return res.status(403).json({ error: "No tenés permiso para facturar la estadía." });
      }
      if(groupDocumentationOnly){
        if(!reservationId||groupId||!['FA','FB','FC','FM','FMB'].includes(tipoComprobante)||req.body.prefacturaRecovery?.version!==2||req.body.prefacturaRecovery.payments?.length||rawPaymentId||cashArea||cashFormaPago||reservationSettlementMethod||normalizedCashFormaPagoDetalle?.length||!creditOperationId||creditReapplications?.length||ordinaryAdvanceApplications?.length)throw new FolioInvoiceValidationError('La documentación grupal no admite cobros, aplicaciones de crédito ni traslados de deuda.',400);
        const membership=(await db.execute(sql`SELECT group_id FROM group_reservation_links WHERE reservation_id=${reservationId}`)).rows as any[];
        if(membership.length!==1)throw new FolioInvoiceValidationError('La reserva debe pertenecer a un único grupo.',409);
        individualGroupId=String(membership[0].group_id);individualGroupPayments=[];
      }
      if (reservationId && !paymentId && !groupDocumentationOnly && !closedStayDocumentationOnly) {
        const directSettlementMethods = new Set([
          "efectivo", "cash", "tarjeta", "tarjeta_debito", "tarjeta_credito",
          "debito", "transferencia", "mercadopago", "cheque", "echeq",
        ]);
        const settlementMethods = normalizedCashFormaPagoDetalle?.map((entry) => entry.method)
          ?? (cashFormaPago ? [String(cashFormaPago)] : []);
        // Room closure moves existing debt; it neither collects money nor
        // requests a new group fiscal document. Other group issuance rules stay.
        const includesDirectSettlement = (isReservationCcSettlement && tipoComprobante !== "cierre_habitacion")
          || settlementMethods.some((method) => directSettlementMethods.has(String(method).toLowerCase()));
        const invoiceTotal = calcularMontos(items, tipoComprobante).montoTotal;
        const authoritativeAdvanceRequest = creditOperationId
          ? [
              ...(Array.isArray(creditReapplications) ? creditReapplications : []),
              ...(Array.isArray(ordinaryAdvanceApplications) ? ordinaryAdvanceApplications : []),
            ]
          : [];
        const appliedPriorMoney = authoritativeAdvanceRequest.reduce((sum: number, row: any) => {
          const amount = Number(row?.amount);
          return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
        }, 0);
        const newSettlement = Math.max(0, invoiceTotal - appliedPriorMoney);
        if (includesDirectSettlement && newSettlement > 0.009) {
          const linkedGroup = await db.execute(sql`
            SELECT group_id FROM group_reservation_links
            WHERE reservation_id = ${reservationId}
            LIMIT 1
          `);
          if (linkedGroup.rows.length > 0 && ['FA','FB','FC','FM','FMB'].includes(tipoComprobante) && req.body.prefacturaRecovery?.version===2 && !groupId && typeof creditOperationId==='string' && /^[0-9a-f-]{36}$/i.test(creditOperationId)) {
            individualGroupId=String((linkedGroup.rows[0] as any).group_id);
            // CC transfers debt through the existing reservation settlement;
            // it is not a new cash collection or a group-payment distribution.
            if (!isReservationCcSettlement) individualGroupPayments=validateIndividualGroupPlan(reservationId,req.body.prefacturaRecovery,newSettlement);
          } else if (linkedGroup.rows.length > 0) {
            return res.status(409).json({
              error: "No se permite una nueva cobranza directa de una reserva grupal. Registre el cobro desde el Folio Maestro/grupal; los extras personales se registran por separado.",
              code: "GROUP_RESERVATION_DIRECT_SETTLEMENT_BLOCKED",
            });
          }
        }
      }
      let groupRoomAdvance = false;
      let existingCcPayment = false;
      let existingPaymentAmount: number | null = null;
      const allowedGroupIntentEndpoints = new Set([
        `/api/groups/${groupId}/payment`,
        `/api/groups/${groupId}/master-payment`,
      ]);
      const sanitizedGroupPaymentIntent = groupId
        && groupPaymentIntent
        && typeof groupPaymentIntent === "object"
        && allowedGroupIntentEndpoints.has(String(groupPaymentIntent.endpoint || ""))
        && groupPaymentIntent.body
        && typeof groupPaymentIntent.body === "object"
          ? { endpoint: String(groupPaymentIntent.endpoint), body: groupPaymentIntent.body }
          : undefined;
      const spaAccountId = rawSpaAccountId === undefined || rawSpaAccountId === null ? "" : String(rawSpaAccountId).trim();
      if (groupPaymentId && !groupId) {
        return res.status(400).json({ error: "groupPaymentId requiere un groupId del mismo cobro grupal" });
      }
      if (paymentId) {
        const payment = await db.execute(sql`SELECT id, reservation_id, amount, method, billing_target, company_id, agency_id, status, invoice_ref
          FROM payments WHERE id = ${paymentId} LIMIT 1`);
        if (!payment.rows.length) return res.status(404).json({ error: "Pago no encontrado" });
        if (!reservationId || String((payment.rows[0] as any).reservation_id) !== reservationId) {
          return res.status(409).json({ error: "El pago no pertenece a la reserva facturada" });
        }
        const existing = payment.rows[0] as any;
        if (existing.status === 'anulado') return res.status(409).json({ error: 'El anticipo fue anulado. Actualizá el folio.' });
        const existingMethod = normalizeToSpanishPaymentMethod(existing.method);
        cashFormaPago = normalizeToSpanishPaymentMethod(cashFormaPago);
        const membership = (await db.execute(sql`SELECT group_id FROM group_reservation_links WHERE reservation_id=${reservationId}`)).rows as any[];
        if (membership.length > 1) throw new FolioInvoiceValidationError('La reserva debe pertenecer a un único grupo.',409);
        if (membership.length === 1) {
          if (groupId || groupPaymentId || spaAccountId || creditOperationId || creditReapplications?.length || ordinaryAdvanceApplications?.length || req.body.prefacturaRecovery || recipientMode === 'centro_comprobantes' || !['FA','FB','FC','FM','FMB'].includes(tipoComprobante)) throw new FolioInvoiceValidationError('La factura del anticipo grupal conserva únicamente el pago y los conceptos de esta habitación.',400);
          individualGroupId = String(membership[0].group_id);
          groupRoomAdvance = true;
        }
        if (existingMethod !== cashFormaPago) {
          return res.status(409).json({ error: "La forma de pago no coincide con el pago existente" });
        }
        existingCcPayment = existingMethod === "cuenta_corriente";
        existingPaymentAmount = Number(existing.amount);
        if (Math.abs(existingPaymentAmount - calcularMontos(items, tipoComprobante).montoTotal) > 0.02) {
          return res.status(409).json({ error: "El total de la factura debe coincidir con el anticipo" });
        }
        if (normalizedCashFormaPagoDetalle?.length !== 1 ||
            normalizedCashFormaPagoDetalle[0].method !== existingMethod ||
            Math.abs(normalizedCashFormaPagoDetalle[0].amount - existingPaymentAmount) > 0.02) {
          return res.status(409).json({ error: "El desglose de pago debe coincidir con el anticipo registrado" });
        }
        if (existingCcPayment) {
          const requestedType = String(ccEntityType || "");
          const requestedId = String(ccEntityId || "");
          const reservationRows = await db.execute(sql`
            SELECT company_id, agency_id, guest_id FROM reservations WHERE id = ${reservationId} LIMIT 1
          `);
          const reservation = reservationRows.rows[0] as any;
          const storedType = ["guest", "company", "agency"].includes(String(existing.billing_target))
            ? String(existing.billing_target) : "";
          const trustedType = storedType || (reservation?.company_id ? "company" : reservation?.agency_id ? "agency" : "guest");
          const trustedId = trustedType === "company"
            ? existing.company_id || reservation?.company_id
            : trustedType === "agency"
              ? existing.agency_id || reservation?.agency_id
              : reservation?.guest_id;
          if (!trustedId) return res.status(409).json({ error: "El pago no tiene una entidad CC confiable" });
          if (requestedType || requestedId) {
            if (requestedType !== trustedType || requestedId !== String(trustedId)) {
              return res.status(409).json({ error: "La entidad de Cuenta Corriente no coincide con el anticipo" });
            }
          } else {
            ccEntityType = trustedType;
            ccEntityId = String(trustedId);
          }
        }
      }
      if (spaAccountId && (cashArea !== "spa" || !cashFormaPago)) {
        return res.status(400).json({ error: "La factura SPA requiere área y forma de pago SPA" });
      }
      if (spaAccountId && !SPA_INVOICE_PAYMENT_METHODS.includes(String(cashFormaPago))) {
        return res.status(400).json({ error: "La forma de pago de la factura SPA no es válida" });
      }
      if (spaAccountId && !hasPermission(String((req as any).user?.role || ""), SPA_WRITE_RESOURCE_KEY)) {
        return res.status(403).json({ error: "No tenés permisos para facturar un folio SPA" });
      }
      let normalizedSourceChargeIds = Array.isArray(sourceChargeIds)
        ? [...new Set(sourceChargeIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
        : [];
      let sanitizedSourceChargeAmounts = sourceChargeAmounts && typeof sourceChargeAmounts === "object"
        ? Object.fromEntries(
          Object.entries(sourceChargeAmounts)
            .filter(([id, amount]) => typeof id === "string" && Number.isFinite(Number(amount)) && Number(amount) > 0)
            .map(([id, amount]) => [id, Number(amount)])
        )
        : {};
      if (paymentId && existingPaymentAmount !== null && !groupRoomAdvance) {
        // An advance is its own fiscal source. Ignore stale room-charge
        // selections from the browser, but retain the exact locked amount.
        normalizedSourceChargeIds = [`payment:${paymentId}`];
        sanitizedSourceChargeAmounts = { [`payment:${paymentId}`]: existingPaymentAmount };
      }
      if (req.body.checkoutDiscount !== undefined) {
        if (!reservationId || paymentId || groupId || !creditOperationId || !["FA", "FB", "FC", "FM", "FMB"].includes(tipoComprobante)) {
          return res.status(400).json({ error: "El descuento requiere una prefactura de reserva y una operación recuperable." });
        }
        try {
          const input = req.body.checkoutDiscount;
          checkoutDiscount = calculateCheckoutDiscount(input.originalSourceAmounts || {}, {
            type: input.type, value: Number(input.value), reason: input.reason });
          const originals = input.originalSourceAmounts;
          const ids = Object.keys(originals);
          if (ids.length !== normalizedSourceChargeIds.length || ids.some(id => !normalizedSourceChargeIds.includes(id) ||
              Math.abs(Number(originals[id]) - checkoutDiscount!.sourceAmounts[id] - Number(sanitizedSourceChargeAmounts[id])) > 0.009)) {
            throw new Error("El descuento no coincide con los cargos de la prefactura.");
          }
        } catch (error) { return res.status(400).json({ error: (error as Error).message }); }
      }
      const normalizeVat = (value: unknown) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
      const vatCondition = normalizeVat(cliente?.condicionIva);
      const cuitDigits = String(cliente?.cuit || "").replace(/\D/g, "");
      const isForeignGuest = !!folioContext &&
        folioContext.billingTarget === "guest" &&
        !!(String(folioContext.nationalityCode || "").trim() || String(folioContext.nationality || "").trim()) &&
        !["arg", "ar", "200"].includes(String(folioContext.nationalityCode || "").trim().toLowerCase()) &&
        !["argentina", "argentino", "argentina/a", "argentine"].includes(String(folioContext.nationality || "").trim().toLowerCase());

      // IVA Exento recipients use B without changing the service's VAT.
      // Other recipient classifications retain their existing validation.
      if (tipoComprobante === "FA" || tipoComprobante === "FM") {
        if (!(vatCondition === "responsable_inscripto") || cuitDigits.length !== 11) {
          return res.status(400).json({ error: "Factura A requiere CUIT válido y condición Responsable Inscripto" });
        }
      }
      if ((tipoComprobante === "FB" || tipoComprobante === "FMB") && (vatCondition === "responsable_inscripto")) {
        return res.status(400).json({ error: "Factura B no corresponde a receptores Responsable Inscripto" });
      }
      if (tipoComprobante === "FT" && !groupId && (!isForeignGuest || !folioContext?.hasAccommodation)) {
        return res.status(400).json({ error: "Factura T solo puede emitirse a un huésped extranjero por alojamiento" });
      }
      if (tipoComprobante === "FT" && groupId) {
        const group = await storage.getGroup(groupId);
        if (!group) return res.status(404).json({ error: "Grupo no encontrado" });
        assertMasterFacturaTAllowed("factura_t", (group as any).masterFolioConfig || "accommodation");
        if (!normalizedSourceChargeIds.length || normalizedSourceChargeIds.some((id) => !id.endsWith(":accommodation"))) {
          return res.status(400).json({ error: "Factura T grupal solo puede incluir conceptos de alojamiento del Folio Maestro." });
        }
        const normalizeDocument = (value: unknown) =>
          String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        const invoiceDocument = normalizeDocument(cliente?.dni || cliente?.cuit);
        if (!invoiceDocument) {
          return res.status(400).json({ error: "Factura T grupal requiere el documento del huésped extranjero." });
        }
        const trustedGuest = await db.execute(sql`
          SELECT g.id, g.nationality, g.nationality_code
          FROM group_reservation_links l
          JOIN reservations r ON r.id = l.reservation_id
          JOIN guests g ON g.id = r.guest_id
          WHERE l.group_id = ${groupId}
            AND r.status <> 'cancelled'
            AND (
              regexp_replace(upper(COALESCE(g.document_number, '')), '[^A-Z0-9]', '', 'g') = ${invoiceDocument}
              OR regexp_replace(upper(COALESCE(g.cuil_cuit, '')), '[^A-Z0-9]', '', 'g') = ${invoiceDocument}
            )
          LIMIT 1
        `);
        const guest = trustedGuest.rows[0] as any;
        const trustedNationality = String(guest?.nationality || "").trim().toLowerCase();
        const trustedNationalityCode = String(guest?.nationality_code || "").trim().toLowerCase();
        const trustedForeignGuest = !!guest
          && !!(trustedNationality || trustedNationalityCode)
          && !["arg", "ar", "200"].includes(trustedNationalityCode)
          && !["argentina", "argentino", "argentina/a", "argentine"].includes(trustedNationality);
        if (!trustedForeignGuest) {
          return res.status(400).json({ error: "Factura T grupal solo puede emitirse a un huésped extranjero alojado en el grupo." });
        }
        if (groupPaymentId) {
          const paymentResult = await db.execute(sql`
            SELECT destination, billing_entity_id, receiver_details
            FROM group_payments
            WHERE id = ${groupPaymentId} AND group_id = ${groupId}
            LIMIT 1
          `);
          const payment = paymentResult.rows[0] as any;
          const receiver = payment?.receiver_details || {};
          const receiverDocument = normalizeDocument(receiver.dni || receiver.cuit);
          if (!payment || payment.destination !== "master_folio" || payment.billing_entity_id || receiverDocument !== invoiceDocument) {
            return res.status(400).json({ error: "Factura T debe vincularse a un cobro del Folio Maestro del mismo huésped extranjero." });
          }
        }
      }

      let reusedExistingClaim = false;
      let paymentRecoveryInvoiceId: number | undefined;
      const emitInvoice = async () => {
        if (closedStayDocumentationOnly) assertClosedStayInvoiceRequest(await storage.getReservation(reservationId), req.body);
        await assertRoomBatchInvoice(req.body);
        if (groupRoomAdvance) {
          // Recover the receipt's exact document before recalculating mutable
          // capacity. Pending drafts already reserve their original sources.
          const claimed = (await db.execute(sql`SELECT * FROM sales_invoices WHERE payment_id=${paymentId} ORDER BY id DESC LIMIT 1`)).rows[0] as any;
          if (claimed) {
            if (claimed.reserva_id !== reservationId) throw new FolioInvoiceValidationError('El comprobante no pertenece a esta habitación.',409);
            if (claimed.estado === 'emitida') {
              reusedExistingClaim = true;
              return { ...claimed, tipoComprobante: claimed.tipo_comprobante, puntoVenta: claimed.punto_venta, montoTotal: claimed.monto_total };
            }
            if (claimed.estado !== 'autorizacion_pendiente') throw new FolioInvoiceValidationError('El anticipo ya tiene un comprobante fiscal. Revisalo desde la factura original.',409);
            const resumed = await emitirFactura({
              tipoComprobante: claimed.tipo_comprobante, reservaId: reservationId, paymentId,
              cliente: { razonSocial: claimed.cliente_razon_social, cuit: claimed.cliente_cuit || undefined, dni: claimed.cliente_dni || undefined, condicionIva: claimed.cliente_condicion_iva, domicilio: claimed.cliente_domicilio || undefined },
              items: claimed.items, puntoVentaOverride: Number(claimed.punto_venta),
              sourceChargeIds: claimed.source_charge_ids, sourceChargeAmounts: claimed.source_charge_amounts,
              cashFormaPago: claimed.cash_forma_pago, cashFormaPagoDetalle: claimed.cash_forma_pago_detalle,
              recoveryInvoiceId: Number(claimed.id),
            } as NewInvoiceData);
            reusedExistingClaim = true;
            return resumed;
          }
          const proposal = await groupRoomAdvanceInvoicePreview(reservationId, paymentId);
          if (proposal.groupId !== individualGroupId) throw new FolioInvoiceValidationError('La habitación cambió de grupo. Actualizá el folio.',409);
          // Older open tabs omit the map. New clients show and submit the
          // proposal; both paths use the same shared room/group source guard.
          if (!normalizedSourceChargeIds.length && !Object.keys(sanitizedSourceChargeAmounts).length) {
            sanitizedSourceChargeAmounts = proposal.sourceChargeAmounts;
            normalizedSourceChargeIds = Object.keys(sanitizedSourceChargeAmounts);
          }
          await assertIndividualGroupInvoice(individualGroupId!, reservationId, sanitizedSourceChargeAmounts, 0);
        }
        const correctionId=Number(req.body.correctionOriginalInvoiceId||0);
        if(req.body.correctionOriginalInvoiceId!==undefined&&(!Number.isSafeInteger(correctionId)||correctionId<=0))correctionError("Comprobante original inválido.",400);
        if(correctionId){
          if(!hasPermission(String(req.user?.role||""),NC_RECONCILIATION_RESOURCE_KEY))correctionError("No autorizado para corregir facturación.",403);
          if(!reservationId||!creditOperationId||cashArea||cashFormaPago||paymentId||groupId||spaAccountId||ordinaryAdvanceApplications?.length||req.body.checkoutDiscount)correctionError("La refacturación cerrada no admite nuevos cobros, traslados ni descuentos.",400);
          const proof=await loadClosedCorrection(reservationId,correctionId) as ReturnType<typeof closedCorrectionProof>;
          if(!['reissue','pending'].includes(proof.stage))correctionError("La factura ya fue reemplazada o su NC total no está conciliada.");
          if(proof.replacement&&proof.replacement.credit_reapplication_intent?.operationId!==creditOperationId)correctionError("Ya existe un intento de refacturación pendiente. Reanudalo desde la reserva.");
          const amountIds=Object.keys(sanitizedSourceChargeAmounts);
          if(amountIds.length!==proof.sourceIds.length||proof.sourceIds.some(id=>Math.round(Number(sanitizedSourceChargeAmounts[id])*100)!==Math.round(Number(proof.sourceAmounts[id])*100)))correctionError("La refacturación debe conservar todos los conceptos e importes de la factura original.");
          if(Math.round(calcularMontos(items,tipoComprobante).montoTotal*100)!==proof.totalCents)correctionError("La refacturación debe conservar el importe total original.");
        }
        if (reservationId && (!folioId || req.body.checkoutDiscount !== undefined)) {
          const reservationFolio = await storage.getOrCreateFolio("reservation", reservationId);
          folioId = reservationFolio.id;
        }
        let creditIntent: Record<string, unknown> | undefined;
        if (Array.isArray(creditReapplications) && creditReapplications.length > 0 && !creditOperationId) {
          throw new FolioInvoiceValidationError("creditOperationId es requerido al aplicar crédito", 400);
        }
        if (reservationId && creditOperationId) {
          if (typeof creditOperationId !== "string" || !/^[0-9a-f-]{20,}$/i.test(creditOperationId)) {
            throw new FolioInvoiceValidationError("Operación de crédito inválida", 400);
          }
          const requested = Array.isArray(creditReapplications) ? creditReapplications : [];
          const normalized = requested.map((row: any) => ({
            paymentId: String(row?.paymentId || ""),
            amount: Number(Number(row?.amount).toFixed(2)),
          }));
          if (normalized.some((row) => !row.paymentId || !Number.isFinite(row.amount) || row.amount <= 0) ||
            new Set(normalized.map((row) => row.paymentId)).size !== normalized.length) {
            if (normalized.length > 0) throw new FolioInvoiceValidationError("Selección de crédito inválida", 400);
          }
          const invoiceTotal = calcularMontos(items, tipoComprobante).montoTotal;
          const appliedCredit = normalized.reduce((sum, row) => sum + row.amount, 0);
          if (appliedCredit > invoiceTotal + 0.009) {
            throw new FolioInvoiceValidationError("El crédito supera el total de la factura", 409);
          }
          const requestedOrdinary = Array.isArray(ordinaryAdvanceApplications)
            ? ordinaryAdvanceApplications
            : [];
          const ordinaryAdvances = requestedOrdinary.map((row: any) => ({
            paymentId: String(row?.paymentId || ""),
            amount: Number(Number(row?.amount).toFixed(2)),
          }));
          if (ordinaryAdvances.some((row) =>
              !row.paymentId || !Number.isFinite(row.amount) || row.amount <= 0) ||
              new Set(ordinaryAdvances.map((row) => row.paymentId)).size !== ordinaryAdvances.length) {
            throw new FolioInvoiceValidationError("Selección de anticipos ordinarios inválida", 400);
          }
          if (appliedCredit + ordinaryAdvances.reduce((sum, row) => sum + row.amount, 0) >
              invoiceTotal + 0.009) {
            throw new FolioInvoiceValidationError("Los anticipos superan el total de la factura", 409);
          }
          // Recovery lookup must precede every mutable payment-availability
          // calculation. The persisted intent owns its exact ordinary advances.
          const prior = await db.execute(sql`
            SELECT *, credit_reapplication_intent
            FROM sales_invoices
            WHERE reserva_id = ${reservationId}
              AND credit_reapplication_intent->>'operationId' = ${creditOperationId}
            ORDER BY id DESC LIMIT 1
          `);
          const previous = prior.rows[0] as any;
          if (previous) {
            const snapshot = previous.credit_reapplication_intent;
            if (!!snapshot?.checkoutDiscount !== !!checkoutDiscount) throw new FolioInvoiceValidationError("El descuento no coincide con el intento original", 409);
            const requestIdentity = {
              tipoComprobante,
              recipient: {
                razonSocial: String(cliente?.razonSocial || ""),
                cuit: String(cliente?.cuit || ""),
                dni: String(cliente?.dni || ""),
                condicionIva: String(cliente?.condicionIva || ""),
              },
              items,
              sourceChargeIds: normalizedSourceChargeIds,
              sourceChargeAmounts: sanitizedSourceChargeAmounts,
              invoiceTotal: Number(invoiceTotal.toFixed(2)),
              payments: normalized,
              ...(checkoutDiscount ? { checkoutDiscount } : {}),
            };
            const storedIdentity = Object.fromEntries(Object.keys(requestIdentity)
              .map(key => [key, snapshot?.[key]]));
            if (!equalCreditSnapshots(storedIdentity, requestIdentity)) {
              throw new FolioInvoiceValidationError("La operación no coincide con su intento original", 409);
            }
            if (previous.estado === "autorizacion_pendiente") {
              const resumed = await emitirFactura({
                tipoComprobante: previous.tipo_comprobante,
                cliente: {
                  razonSocial: previous.cliente_razon_social,
                  cuit: previous.cliente_cuit || undefined,
                  dni: previous.cliente_dni || undefined,
                  documentType: previous.cliente_document_type || undefined,
                  condicionIva: previous.cliente_condicion_iva,
                  domicilio: previous.cliente_domicilio || undefined,
                },
                items: previous.items,
                reservaId: reservationId,
                puntoVentaOverride: Number(previous.punto_venta),
                sourceChargeIds: previous.source_charge_ids || undefined,
                sourceChargeAmounts: previous.source_charge_amounts || undefined,
                observaciones: previous.observaciones || undefined,
                recoveryInvoiceId: Number(previous.id),
                creditReapplicationIntent: snapshot,
              } as NewInvoiceData);
              await reconcileReservationCreditInvoice(Number(resumed.id));
              reusedExistingClaim = true;
              return {
                ...resumed,
                tipoComprobante: invoiceValue(resumed, "tipo_comprobante", "tipoComprobante"),
                puntoVenta: invoiceValue(resumed, "punto_venta", "puntoVenta"),
                montoTotal: invoiceValue(resumed, "monto_total", "montoTotal"),
              };
            }
            if (previous.estado === "emitida") {
              if (!(previous.reconciliation_status === "conciliada" && snapshot?.status === "completed")) {
                await reconcileReservationCreditInvoice(Number(previous.id));
              }
              reusedExistingClaim = true;
              return { ...previous, tipoComprobante: previous.tipo_comprobante, puntoVenta: previous.punto_venta, montoTotal: previous.monto_total };
            }
            if (["parcial", "anulada"].includes(String(previous.estado))) {
              reusedExistingClaim = true;
              return { ...previous, tipoComprobante: previous.tipo_comprobante, puntoVenta: previous.punto_venta, montoTotal: previous.monto_total };
            }
            throw new FolioInvoiceValidationError(
              `La operación ya pertenece a una factura en estado ${String(previous.estado)}`, 409,
            );
          }
          if(individualGroupId)await assertIndividualGroupInvoice(individualGroupId,reservationId,sanitizedSourceChargeAmounts,(individualGroupPayments||[]).reduce((n,p)=>n+Number(p.amount),0),req.body.acknowledgeUnassignedAdvance===true);
          const activePayments = await storage.getPayments(reservationId);
          const activePaymentById = new Map(activePayments.map((payment: any) => [String(payment.id), payment]));
          for (const allocation of ordinaryAdvances) {
            const payment: any = activePaymentById.get(allocation.paymentId);
            if (!payment || payment.invoiceRef || payment.invoice_ref ||
                normalizeToSpanishPaymentMethod(payment.method) === "cuenta_corriente" ||
                Math.abs(Number(payment.amount) - allocation.amount) > 0.009) {
              throw new FolioInvoiceValidationError("Un anticipo ordinario ya no está disponible", 409);
            }
          }
          const ordinaryAdvanceAmount = ordinaryAdvances.reduce((sum, row) => sum + row.amount, 0);
          const paymentDetailByMethod = new Map<string, number>();
          for (const row of normalizedCashFormaPagoDetalle || []) {
            paymentDetailByMethod.set(row.method, (paymentDetailByMethod.get(row.method) || 0) + row.amount);
          }
          // El pago aplicado (anticipo) puede tener guardada la grafía en
          // inglés (ver normalizeToSpanishPaymentMethod más arriba) — hay que
          // normalizarla igual que normalizedCashFormaPagoDetalle o esta
          // comparación nunca matchea aunque los montos coincidan.
          const requiredAdvanceByMethod = new Map<string, number>();
          for (const allocation of [...normalized, ...ordinaryAdvances]) {
            const payment: any = activePaymentById.get(allocation.paymentId);
            if (!payment?.method) {
              throw new FolioInvoiceValidationError("Un pago aplicado ya no está disponible", 409);
            }
            const normalizedMethod = normalizeToSpanishPaymentMethod(payment.method);
            requiredAdvanceByMethod.set(
              normalizedMethod,
              (requiredAdvanceByMethod.get(normalizedMethod) || 0) + allocation.amount,
            );
          }
          // Only the server-prepared correction can declare a new instrument
          // while keeping the receipt and its proven allocation unchanged.
          const correctionDeclaresMethod = correctionId &&
            res.locals.closedCorrectionPaymentChoice?.condition === 'contado';
          for (const [method, amount] of requiredAdvanceByMethod) {
            if (!correctionDeclaresMethod && (paymentDetailByMethod.get(method) || 0) + 0.009 < amount) {
              throw new FolioInvoiceValidationError(
                `La forma de pago ${method} no refleja los anticipos aplicados`,
                409,
              );
            }
          }
          if(individualGroupPayments&&!groupDocumentationOnly){
            const expectedMethods=new Map(requiredAdvanceByMethod);
            for(const p of individualGroupPayments){const method=normalizeToSpanishPaymentMethod(p.method);expectedMethods.set(method,(expectedMethods.get(method)||0)+Number(p.amount));}
            for(const [method,amount] of expectedMethods){if(Math.round(amount*100)!==Math.round((paymentDetailByMethod.get(method)||0)*100))throw new FolioInvoiceValidationError('Las formas de pago de la factura no coinciden con el intento original de esta habitación.',409);}
          }
          const uncoveredAmount = getUncoveredReservationSettlement(
            invoiceTotal,
            [{ amount: appliedCredit + Math.min(invoiceTotal - appliedCredit, ordinaryAdvanceAmount) }],
          );
          // Reject an already-covered group balance before a new invoice or
          // closure. The ledger rechecks under the parent row lock at commit.
          if (isReservationCcSettlement && uncoveredAmount > 0 && (individualGroupId || tipoComprobante === "cierre_habitacion")) {
            await db.transaction(async tx => {
              const linkedGroup = await lockAccountTransferGroup(tx, reservationId);
              if (linkedGroup) await assertGroupAccountTransferBalance(tx, linkedGroup, reservationId, uncoveredAmount.toFixed(2));
            });
          }
          const settlement = {
            destination: uncoveredAmount <= 0
              ? "none"
              : isReservationCcSettlement
                ? "cuenta_corriente"
                : cashArea && cashFormaPago
                  ? "cash"
                  : "none",
            amount: uncoveredAmount,
            method: isReservationCcSettlement ? "cuenta_corriente" : cashFormaPago || null,
            cashArea: cashArea || null,
            ccEntityType: ccEntityType || null,
            ccEntityId: ccEntityId || null,
            label: String(cashLabelBody || `Anticipo ${tipoComprobante} — ${String(cliente?.razonSocial || "").trim() || "Reserva " + reservationId}`),
            status: "pending",
            ...(res.locals.closedCorrectionAccount || {}),
          };
          if (isReservationCcSettlement &&
              Math.abs((paymentDetailByMethod.get("cuenta_corriente") || 0) - uncoveredAmount) > 0.02) {
            throw new FolioInvoiceValidationError(
              "El importe a Cuenta Corriente no coincide con el saldo descubierto",
              409,
            );
          }
          const immutableSnapshot = {
            tipoComprobante,
            recipient: {
              razonSocial: String(cliente?.razonSocial || ""),
              cuit: String(cliente?.cuit || ""),
              dni: String(cliente?.dni || ""),
              condicionIva: String(cliente?.condicionIva || ""),
            },
            items,
            sourceChargeIds: normalizedSourceChargeIds,
            sourceChargeAmounts: sanitizedSourceChargeAmounts,
            invoiceTotal: Number(invoiceTotal.toFixed(2)),
            payments: normalized,
            ordinaryAdvances,
            settlement,
            ...(checkoutDiscount ? { checkoutDiscount } : {}),
            ...(ordinaryAdvanceAmount > 0.009
              ? { ordinaryAdvanceAmount: Number(ordinaryAdvanceAmount.toFixed(2)) }
              : {}),
          };
          creditIntent = {
            ...(closedStayDocumentationOnly ? { closedStayDocumentationOnly: true } : {}),
            ...(groupDocumentationOnly?{groupDocumentationOnly:true,...(req.body.groupRoomInvoiceBatchId?{groupRoomInvoiceBatchId:req.body.groupRoomInvoiceBatchId}:{})}:{}),
            ...(individualGroupPayments&&!groupDocumentationOnly?{individualGroupSettlement:{groupId:individualGroupId,payments:individualGroupPayments,acknowledgeUnassignedAdvance:req.body.acknowledgeUnassignedAdvance===true}}:{}),
            ...(req.body.correctionOriginalInvoiceId ? {correctionOriginalInvoiceId:Number(req.body.correctionOriginalInvoiceId), ...(res.locals.closedCorrectionPaymentChoice ? {correctionPaymentChoice:res.locals.closedCorrectionPaymentChoice} : {})} : {}),
            operationId: creditOperationId,
            ...immutableSnapshot,
            status: "pending",
          };
        }
        let persistedGroupPaymentIntent = sanitizedGroupPaymentIntent;
        const directedRoom = sanitizedGroupPaymentIntent?.body?.paymentReservationId;
        if(directedRoom){
          if(sanitizedGroupPaymentIntent?.endpoint!==`/api/groups/${groupId}/payment`||!normalizedSourceChargeIds.length||normalizedSourceChargeIds.some(id=>!id.startsWith(`reservation:${String(directedRoom)}:`)))throw new FolioInvoiceValidationError('La factura de este cobro debe incluir únicamente conceptos de la habitación elegida.',409);
          const directedBody=sanitizedGroupPaymentIntent!.body;
          if(directedBody.closeAllRooms||directedBody.closeReservationIds?.length)throw new FolioInvoiceValidationError('El cobro de una habitación no admite cerrar reservas desde este circuito.',400);
          const directedRows=Array.isArray(directedBody.paymentRows)?directedBody.paymentRows:[];
          const directedTotal=directedRows.reduce((sum:number,row:any)=>sum+Number(row.amount||0)+Number(row.retention?.monto||0),0);
          const roomLedger=(await storage.getGroupReservationLedger(groupId)).find(row=>row.reservationId===String(directedRoom));
          const roomBalance=roomLedger?Math.max(0,Number(roomLedger.accommodationTotal)+Number(roomLedger.extrasTotal)-Number(roomLedger.paymentsTotal)):0;
          if(!Number.isFinite(directedTotal)||directedTotal<=0||Math.round(directedTotal*100)>Math.round(roomBalance*100))throw new FolioInvoiceValidationError('El cobro supera el saldo disponible de la habitación elegida.',409);
          const directedSnapshot=await getGroupInvoiceSnapshot(groupId);
          if(Number(directedSnapshot.financial?.nonFiscalAdvances||0)>0.009)throw new FolioInvoiceValidationError('Hay anticipos grupales sin facturar. Revisá su aplicación antes de facturar una sola habitación.',409);
          const linked=(await db.execute(sql`SELECT 1 FROM group_reservation_links gl JOIN reservations r ON r.id=gl.reservation_id WHERE gl.group_id=${groupId} AND gl.reservation_id=${String(directedRoom)} AND r.status IN ('confirmed','checked_in') LIMIT 1`)).rows;
          if(!linked.length)throw new FolioInvoiceValidationError('La habitación elegida no está activa en este grupo.',409);
        }

        // Every reservation invoice must declare the exact folio sources it
        // consumes. Without this, an older tab could bypass the residual guard.
        if (reservationId) {
          const amountIds = Object.keys(sanitizedSourceChargeAmounts);
          const hasSameSources = amountIds.length === normalizedSourceChargeIds.length &&
            amountIds.every((id) => normalizedSourceChargeIds.includes(id));
          if (!hasSameSources) {
            throw new FolioInvoiceValidationError(
              "Las facturas de folio deben incluir el importe de cada cargo seleccionado"
            );
          }

        const requestedTotal = Object.values(sanitizedSourceChargeAmounts)
          .reduce((sum, amount) => sum + Number(amount), 0);
        const itemsTotal = items.reduce((sum: number, item: any) => sum + (Number(item.subtotal) || 0), 0);
        if (Math.abs(requestedTotal - itemsTotal) > 0.02) {
            throw new FolioInvoiceValidationError("Los importes de los cargos no coinciden con el total del comprobante");
        }

          const reservation = await storage.getReservation(reservationId);
          if (!reservation) throw new FolioInvoiceValidationError("Reserva no encontrada", 404);
          // The same source guard also applies to fully paid invoices and old
          // clients that do not prepare a new collection in this request.
          const linkedGroupId=(reservation as any).groupId;
          if(linkedGroupId){
            if(paymentId&&!paymentRecoveryInvoiceId&&!groupRoomAdvance)throw new FolioInvoiceValidationError('Para facturar una habitación grupal, elegí los conceptos pendientes desde su folio; no emitas otro comprobante aislado por el pago.',409);
            if(!paymentId&&!individualGroupId)await assertIndividualGroupInvoice(String(linkedGroupId),reservationId,sanitizedSourceChargeAmounts,0);
          }
          const charges = await storage.getCharges(reservationId);
        const savedRoomTotal = parseFloat((reservation as any).totalRoomAmount || "0");
        const accommodationTotal = savedRoomTotal > 0
          ? savedRoomTotal
          : (parseFloat((reservation as any).finalRatePerNight || "0") * ((reservation as any).nights || 0));
        const nights = accommodationNights({ ...reservation, roomTotal: accommodationTotal });
        const requestsNights = normalizedSourceChargeIds.some(id=>id.startsWith('accommodation:'));
        if (requestsNights && (!nights.length || normalizedSourceChargeIds.includes('accommodation'))) throw new FolioInvoiceValidationError('No mezcles alojamiento agrupado con noches individuales; actualizá la prefactura',409);
        const requestsUnits = normalizedSourceChargeIds.some(id=>!!unitParent(id));
        const originalAmounts: Record<string, number> = requestsNights ? Object.fromEntries(nights.map(n=>[n.id,n.amount])) : { accommodation: accommodationTotal };
        if (paymentId && existingPaymentAmount !== null) {
          originalAmounts[`payment:${paymentId}`] = existingPaymentAmount;
        }
        for (const charge of charges) {
          // A normal positive adjustment is billable. A tagged NC adjustment
          // is audit-only: the credit restores fiscal capacity on its source.
          if (isInvoiceableReservationCharge(charge)) {
            const units=chargeUnits(charge);
            const selectedUnits=normalizedSourceChargeIds.some(id=>unitParent(id)===String(charge.id));
            if(selectedUnits && normalizedSourceChargeIds.includes(String(charge.id))) throw new FolioInvoiceValidationError('No mezcles un cargo agrupado con sus unidades; actualizá la prefactura',409);
            for(const source of selectedUnits ? units : [{...charge, amount: charge.billingTransfers?.length ? units.reduce((sum,unit)=>sum+Number(unit.amount),0) : charge.amount}]) originalAmounts[String(source.id)] = Number(source.amount) || 0;
          }
        }

        const priorInvoices = await db.execute(sql`
          SELECT si.id, si.tipo_comprobante, si.estado, source_charge_ids, source_charge_amounts, credit_reapplication_intent, items, monto_total, monto_acreditado,
                 COALESCE((
                   SELECT jsonb_agg(nc.source_charge_amounts)
                   FROM sales_invoices nc
                   WHERE nc.nota_credito_id = si.id
                     AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
                  ), '[]'::jsonb) AS credit_source_charge_amounts,
                  COALESCE((
                    SELECT jsonb_agg(nd.source_charge_amounts)
                    FROM sales_invoices nc
                    JOIN sales_invoices nd ON nd.nota_credito_id = nc.id
                    WHERE nc.nota_credito_id = si.id
                      AND nc.tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
                      AND nd.tipo_comprobante IN ('NDA', 'NDB', 'NDC', 'NDT', 'NDM', 'NDMB')
                      AND nd.estado <> 'anulada'
                  ), '[]'::jsonb) AS debit_source_charge_amounts
            FROM sales_invoices si
            WHERE si.reserva_id = ${reservationId}
            AND (${paymentId || null}::text IS NULL OR si.payment_id IS DISTINCT FROM ${paymentId || null})
            AND si.tipo_comprobante IN ('FA', 'FB', 'FC', 'FT', 'FM', 'FMB', 'cierre_habitacion')
            AND (
              si.estado IN ('emitida', 'parcial')
              OR (si.estado = 'anulada' AND si.credit_reapplication_intent->'checkoutDiscount' IS NOT NULL)
              OR (
                si.estado = 'autorizacion_pendiente'
                AND (
                  ${creditOperationId ? String(creditOperationId) : null}::text IS NULL
                  OR COALESCE(si.credit_reapplication_intent->>'operationId', '') <>
                     ${creditOperationId ? String(creditOperationId) : null}::text
                )
              )
            )
        `);
        let alreadyInvoiced: Record<string, number> = {};
        // A closed-stay fiscal invoice documents the existing operation; a
        // room voucher still protects operational pricing and collection, but
        // cannot consume fiscal source capacity.
        const roomClosureInvoiceIds: number[] = [];
        for (const invoice of priorInvoices.rows) {
          if (closedStayDocumentationOnly && invoice.tipo_comprobante === "cierre_habitacion") {
            if (invoice.estado !== "anulada") roomClosureInvoiceIds.push(Number(invoice.id));
            for (const [id, amount] of Object.entries(checkoutDiscountFromInvoice(invoice)?.sourceAmounts || {})) {
              alreadyInvoiced[id] = (alreadyInvoiced[id] || 0) + Number(amount);
            }
            continue;
          }
          const coverage = parseInvoiceSourceAmounts(invoice);
          if ((requestsNights || requestsUnits) && !Object.keys(coverage).length && Number((invoice as any).monto_total||0)>Number((invoice as any).monto_acreditado||0)) throw new FolioInvoiceValidationError('Hay comprobantes anteriores sin detalle de cargos. Revisá la cobertura antes de facturar por noche o unidad.',409);
          for (const [id, amount] of Object.entries(coverage)) {
            alreadyInvoiced[id] = (alreadyInvoiced[id] || 0) + tourismCoveredAmount(invoice, id, amount);
          }
        }

        if (closedStayDocumentationOnly && creditIntent && roomClosureInvoiceIds.length) {
          creditIntent.roomClosureInvoiceIds = roomClosureInvoiceIds.sort((a,b) => a-b);
        }
        alreadyInvoiced = requestsNights ? expandAccommodationCoverage(alreadyInvoiced,nights) : { ...alreadyInvoiced, accommodation: accommodationCoverageTotal(alreadyInvoiced) };

        const projectedUnits=charges.filter(isInvoiceableReservationCharge).flatMap(chargeUnits);
        const expandedUnitCoverage=expandChargeUnitCoverage(alreadyInvoiced,projectedUnits);
        for(const charge of charges){
          if(normalizedSourceChargeIds.some(id=>unitParent(id)===String(charge.id))){
            delete alreadyInvoiced[String(charge.id)];
            for(const unit of chargeUnits(charge)) alreadyInvoiced[unit.id]=expandedUnitCoverage[unit.id]||0;
          } else alreadyInvoiced[String(charge.id)]=groupedChargeCoverage(alreadyInvoiced,String(charge.id));
        }

        if (checkoutDiscount) {
          const pendingTotal = Object.entries(originalAmounts).reduce((sum, [id, amount]) => sum + Math.max(0, amount - (alreadyInvoiced[id] || 0)), 0);
          if (Math.abs(pendingTotal - checkoutDiscount.originalTotal) > 0.02) throw new FolioInvoiceValidationError("El descuento debe aplicarse a todos los cargos pendientes de la reserva", 409);
          const payments = await storage.getPayments(reservationId);
          const collected = payments.filter((payment: any) => payment.status !== "anulado").reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
          const operationalTotal = accommodationTotal + getOperationalReservationCharges(charges).reduce((sum: number, charge: any) => sum + Number(charge.amount || 0), 0);
          if (checkoutDiscount.amount > operationalTotal - collected + 0.02) throw new FolioInvoiceValidationError("El descuento supera el saldo pendiente después de los cobros registrados", 409);
        }
        let vatSnapshot: ReturnType<typeof tourismVatSnapshot> | undefined;
        if (tipoComprobante === 'FT' && !paymentId) {
          try {
            vatSnapshot = tourismVatSnapshot(Object.fromEntries(normalizedSourceChargeIds.map(id =>
              [id, Math.max(0, (originalAmounts[id] || 0) - (alreadyInvoiced[id] || 0))])),
              await loadReservationTourismVat(reservation), req.body.tourismVatConfirmation,
              String(req.user?.id || req.user?.username || ''));
            const declaredGross = req.body.tourismVatGrossAmounts;
            if (declaredGross !== undefined && (!declaredGross || typeof declaredGross !== 'object' || Array.isArray(declaredGross) ||
                Object.keys(declaredGross).length !== normalizedSourceChargeIds.length ||
                normalizedSourceChargeIds.some(id => !Object.hasOwn(declaredGross, id))))
              throw Error('El detalle del importe original de Factura T no coincide con los conceptos seleccionados.');
            vatSnapshot.sources = Object.fromEntries(normalizedSourceChargeIds.map(id => {
              const full = vatSnapshot!.sources[id], net = Number(sanitizedSourceChargeAmounts[id]);
              // Old tabs must refresh before a partial FT. Without this exact
              // gross/net pair a second discount is indistinguishable from a partial receipt.
              if (declaredGross === undefined && Math.round(net * 100) !== full.netCents)
                throw Error('El importe de Factura T no coincide con el IVA verificado. Actualizá la prefactura; no se descontará IVA dos veces.');
              const portion = tourismVatPortion(full, net);
              if (declaredGross !== undefined && Math.round(Number(declaredGross[id]) * 100) !== portion.grossCents)
                throw Error('El importe original y el IVA de Factura T no coinciden. Actualizá la prefactura.');
              return [id, portion];
            }));
          } catch (error) { throw new FolioInvoiceValidationError((error as Error).message, 409); }
        }
        for (const [id, amount] of Object.entries(sanitizedSourceChargeAmounts)) {
          const original = originalAmounts[id];
          const pending = original - (alreadyInvoiced[id] || 0);
          if (!Number.isFinite(original) || original <= 0) {
              throw new FolioInvoiceValidationError(`El cargo seleccionado (${id}) no existe o no es facturable`);
          }
          if (vatSnapshot && Math.round(Number(amount) * 100) !== vatSnapshot.sources[id]?.netCents) {
            throw new FolioInvoiceValidationError('El importe de Factura T no coincide con el IVA verificado y los conceptos pendientes. Actualizá la prefactura; no se descontará IVA dos veces.', 409);
          }
          const requestedSourceAmount = vatSnapshot ? vatSnapshot.sources[id].grossCents / 100 : Number(amount) + (checkoutDiscount?.sourceAmounts[id] || 0);
          const exceedsCapacity = unitParent(id)
            ? Math.round(requestedSourceAmount * 100) > Math.round(pending * 100)
            : requestedSourceAmount > pending + 0.02;
          if (exceedsCapacity) {
              throw new FolioInvoiceValidationError(
                `Este cargo ya está facturado o tiene una emisión en curso. No queda saldo suficiente para facturar el importe seleccionado ($${Math.max(0, pending).toFixed(2)} disponible). Actualizá la prefactura para ver su estado.`,
                409
              );
          }
        }
        if (vatSnapshot) {
          // A new array preserves the client's immutable recovery request while
          // the fiscal document retains server-validated waiver evidence.
          items = items.map((item: any, index: number) => index === 0 ? { ...item, tourismVat: vatSnapshot } : item);
        }
        }

        let persistedItems = items;
        let persistedCliente = cliente;
        let spaRecoveryInvoiceId: number | undefined;
        // A browser can disappear after ARCA responds.  The payment ownership
        // claim is already in sales_invoices, so return/retry that exact draft
        // instead of allocating a new number or authorizing a duplicate.
        if (paymentId) {
          const claimed = await db.execute(sql`
            SELECT * FROM sales_invoices
            WHERE payment_id = ${paymentId}
            ORDER BY created_at DESC, id DESC LIMIT 1
          `);
          const existing = claimed.rows[0] as any;
          if (existing) {
            if (existing.estado === "emitida") {
              reusedExistingClaim = true;
              return existing;
            }
            if (existing.estado !== "autorizacion_pendiente") {
              throw new FolioInvoiceValidationError("El pago ya tiene un comprobante fiscal en proceso", 409);
            }
            paymentRecoveryInvoiceId = Number(existing.id);
            persistedItems = Array.isArray(existing.items) ? existing.items : items;
            persistedCliente = {
              razonSocial: existing.cliente_razon_social,
              cuit: existing.cliente_cuit || undefined,
              dni: existing.cliente_dni || undefined,
              documentType: existing.cliente_document_type || undefined,
              condicionIva: existing.cliente_condicion_iva,
              domicilio: existing.cliente_domicilio || undefined,
            };
          }
        }
        // Group fiscal sources are claimed when the invoice is created, not in
        // the later UI link request. This makes a second open tab see the
        // first invoice before it can consume the same available concept.
        if (groupId) {
          const itemsTotal = calcularMontos(items, tipoComprobante).montoTotal;
          const amountIds = Object.keys(sanitizedSourceChargeAmounts);
          const hasSameSources = amountIds.length === normalizedSourceChargeIds.length
            && amountIds.every((id) => normalizedSourceChargeIds.includes(id));
          if (!hasSameSources) {
            throw new FolioInvoiceValidationError(
              "Las facturas grupales deben incluir el importe de cada concepto seleccionado."
            );
          }
          // Source amounts remain exact even when the operator chooses a
          // valid aggregate "Sin desglose" line. The source map, not the
          // number of visible fiscal rows, restores availability after an NC.
          await assertGroupInvoiceAllocation(groupId, sanitizedSourceChargeAmounts, itemsTotal);
          if (persistedGroupPaymentIntent) {
            const paymentRows = Array.isArray(persistedGroupPaymentIntent.body.paymentRows)
              ? persistedGroupPaymentIntent.body.paymentRows
              : [];
            const newCollection = paymentRows.reduce(
              (sum: number, row: any) =>
                sum + (Number(row?.amount) || 0) + (Number(row?.retention?.monto) || 0),
              0,
            );
            const invoiceSnapshot = await getGroupInvoiceSnapshot(groupId);
            const appliedAdvances = Math.min(
              itemsTotal,
              Math.max(0, Number(invoiceSnapshot.financial?.nonFiscalAdvances || 0)),
            );
            persistedGroupPaymentIntent = {
              ...persistedGroupPaymentIntent,
              body: {
                ...persistedGroupPaymentIntent.body,
                settlementBreakdown: {
                  documentTotal: itemsTotal,
                  appliedAdvances,
                  newCollection,
                },
              },
            };
          }
          if (groupPaymentId) {
            await assertGroupPaymentInvoiceEligibility(groupId, groupPaymentId, itemsTotal);
          }
          const selectedIds = new Set(amountIds);
          const compositionSources = (await getGroupInvoiceCompositionSources(groupId))
            .filter((source) => selectedIds.has(source.id));
          persistedItems = attachGroupInvoiceCompositionSources(items, compositionSources);
        }

        if (spaAccountId) {
          const spaRows = await db.execute(sql`
            SELECT
              sa.id,
              sa.status,
              sa.invoice_id,
              COALESCE(SUM(sai.subtotal::numeric), 0) AS total,
              EXISTS (
                SELECT 1
                FROM spa_payments sp
                WHERE sp.account_id = sa.id
                  AND sp.status = 'active'
                  AND sp.amount::numeric > 0
              ) AS has_payments,
              (
                SELECT si.id
                FROM sales_invoices si
                WHERE si.spa_account_id = sa.id
                ORDER BY si.created_at DESC, si.id DESC
                LIMIT 1
              ) AS existing_invoice_id
            FROM spa_accounts sa
            LEFT JOIN spa_account_items sai ON sai.account_id = sa.id
            WHERE sa.id = ${spaAccountId}
            GROUP BY sa.id, sa.status, sa.invoice_id
          `);
          const spaAccount = spaRows.rows[0] as any;
          if (!spaAccount) {
            throw new FolioInvoiceValidationError("El folio SPA no existe", 404);
          }
          if (spaAccount.status !== "open" || spaAccount.invoice_id) {
            throw new FolioInvoiceValidationError("El folio SPA ya está cerrado o facturado", 409);
          }
          if (spaAccount.has_payments) {
            throw new FolioInvoiceValidationError("El folio SPA ya tiene pagos registrados", 409);
          }
          const invoiceTotal = calcularMontos(items, tipoComprobante).montoTotal;
          if (Math.abs(Number(spaAccount.total) - invoiceTotal) > 0.02) {
            throw new FolioInvoiceValidationError("El total de la factura no coincide con el folio SPA", 409);
          }
          if (spaAccount.existing_invoice_id) {
            const existingRows = await db.execute(sql`
              SELECT *
              FROM sales_invoices
              WHERE id = ${Number(spaAccount.existing_invoice_id)}
                AND spa_account_id = ${spaAccountId}
              LIMIT 1
            `);
            const existing = existingRows.rows[0] as any;
            if (!existing || existing.estado !== "autorizacion_pendiente") {
              throw new FolioInvoiceValidationError("El folio SPA ya tiene una factura emitida pendiente de vincular", 409);
            }
            if (
              existing.tipo_comprobante !== tipoComprobante
              || existing.cash_forma_pago !== cashFormaPago
              || Math.abs(Number(existing.monto_total) - invoiceTotal) > 0.02
            ) {
              throw new FolioInvoiceValidationError("La reanudación no coincide con la factura SPA pendiente", 409);
            }
            spaRecoveryInvoiceId = Number(existing.id);
            persistedItems = Array.isArray(existing.items) ? existing.items : items;
            persistedCliente = {
              razonSocial: existing.cliente_razon_social,
              cuit: existing.cliente_cuit || undefined,
              dni: existing.cliente_dni || undefined,
              documentType: existing.cliente_document_type || undefined,
              condicionIva: existing.cliente_condicion_iva,
              domicilio: existing.cliente_domicilio || undefined,
            };
          }
        }

        // Las facturas de reserva que se cobran a la Cuenta Corriente de una
        // empresa/agencia (ccEntityType/ccEntityId, usado para generar el
        // cargo en account_movements) no pasan por el flujo de "ficha
        // vinculada" de Centro de Comprobantes, así que nunca llenaban
        // recipientEntityType/Id en sales_invoices — y por eso no aparecían
        // en "Seguimiento de Facturas CC", que filtra por esas columnas.
        // No las sometemos a la validación estricta de esa ficha (líneas
        // arriba): ccEntityId ya se usa para generar el cargo real en Cta.
        // Cte., así que confiamos en que identifica la cuenta correcta.
        const correctionAccount = res.locals.closedCorrectionAccount;
        const correctionRecipient = correctionAccount && ['company','agency'].includes(correctionAccount.ccEntityType)
          ? {type:correctionAccount.ccEntityType as 'company'|'agency',id:String(correctionAccount.ccEntityId)}
          : undefined;
        const fallbackRecipientEntity = correctionRecipient || ((!verifiedRecipientEntity && ccEntityType && ccEntityType !== "guest" && ccEntityId)
          ? { type: ccEntityType as "company" | "agency", id: String(ccEntityId) }
          : verifiedRecipientEntity);

        const user = (req as any).user;
        const emitted = await emitirFactura({
          tipoComprobante,
          operationId: typeof req.body.operationId === "string" ? req.body.operationId : creditOperationId,
          requestSnapshot: req.body,
          expectedFiscalIdentity: req.body.expectedFiscalIdentity,
          cliente: persistedCliente,
          recipientEntity: fallbackRecipientEntity,
          centerSettlementArea: recipientMode === "centro_comprobantes" ? String(cashArea) : undefined,
          items: persistedItems,
          reservaId: reservationId || undefined,
          paymentId: paymentId || undefined,
          groupId: groupId || undefined,
          groupPaymentId: groupPaymentId || undefined,
          groupPaymentIntent: persistedGroupPaymentIntent,
          spaAccountId: spaAccountId || undefined,
          folioId,
          operador: user?.fullName || user?.username,
          puntoVentaOverride: (puntoVentaOverride ?? pvBody) ? Number(puntoVentaOverride ?? pvBody) : undefined,
          // A closed correction declares its new invoice condition without
          // requesting a collection or changing any existing receipt.
          cashFormaPago: correctionId ? (normalizedCashFormaPagoDetalle?.length === 1 ? normalizedCashFormaPagoDetalle[0].method : "pago_dividido") : cashFormaPago || undefined,
          cashFormaPagoDetalle: normalizedCashFormaPagoDetalle?.length
            ? normalizedCashFormaPagoDetalle
            : undefined,
          sourceChargeIds: normalizedSourceChargeIds.length > 0 ? normalizedSourceChargeIds : undefined,
          sourceChargeAmounts: Object.keys(sanitizedSourceChargeAmounts).length > 0 ? sanitizedSourceChargeAmounts : undefined,
          observaciones: [typeof observaciones === "string" ? observaciones.trim() : "",
            checkoutDiscount ? `Descuento ${checkoutDiscount.type === "percent" ? checkoutDiscount.value + "%" : "$" + checkoutDiscount.amount.toFixed(2)}: ${checkoutDiscount.reason}. Total original $${checkoutDiscount.originalTotal.toFixed(2)}; descuento $${checkoutDiscount.amount.toFixed(2)}.` : ""].filter(Boolean).join("\n") || undefined,
          recoveryInvoiceId: spaRecoveryInvoiceId ?? paymentRecoveryInvoiceId,
          creditReapplicationIntent: creditIntent,
          beforeDraftInsert: reservationId && creditIntent &&
            (((creditIntent.payments as any[])?.length || 0) + ((creditIntent.ordinaryAdvances as any[])?.length || 0) > 0)
            ? async (tx, draft) => {
                try {
                  await prepareReservationCreditIntent(
                    reservationId,
                    creditIntent as ReservationCreditIntent,
                  )(tx, draft);
                } catch (error: any) {
                  throw new FolioInvoiceValidationError(error?.message || "No se pudo reservar el crédito", 409);
                }
              }
            : undefined,
        } as NewInvoiceData);
        // "Turnos vendidos": si algún ítem viene de "Agregar desde catálogo" ▸
        // Spa, quedó marcado con spaTreatmentId — se vendió el tratamiento
        // aunque todavía no exista (o no haga falta) un turno agendado. Se
        // registra por índice de ítem, idempotente ante un reintento.
        if (Array.isArray(persistedItems)) {
          for (const [index, item] of persistedItems.entries()) {
            const treatmentId = (item as any)?.spaTreatmentId;
            if (!treatmentId) continue;
            const quantity = Number((item as any)?.cantidad) || 0;
            if (quantity <= 0) continue;
            await db.execute(sql`
              INSERT INTO spa_treatment_sales (
                sales_invoice_id, invoice_item_index, treatment_id, buyer_name,
                quantity_purchased, unit_price_frozen
              )
              SELECT
                ${emitted.id}, ${index}, ${treatmentId}, ${persistedCliente?.razonSocial},
                ${quantity}, ${Number((item as any)?.precioUnitario) || 0}
              WHERE NOT EXISTS (
                SELECT 1 FROM spa_treatment_sales
                WHERE sales_invoice_id = ${emitted.id} AND invoice_item_index = ${index}
              )
            `);

            // "Voucher por prestación": el ítem se marcó como regalo — crea un
            // gift voucher descriptivo vinculado a esta venta, a nombre del
            // beneficiario cargado. Idempotente ante un reintento (chequea si
            // ya existe un voucher para esta venta antes de crear otro).
            const beneficiaryName = String((item as any)?.giftBeneficiaryName || "").trim();
            if (beneficiaryName) {
              const saleRows = await db.execute(sql`
                SELECT id FROM spa_treatment_sales
                WHERE sales_invoice_id = ${emitted.id} AND invoice_item_index = ${index}
              `);
              const saleId = (saleRows.rows[0] as any)?.id;
              if (saleId) {
                const existingVoucher = await db.execute(sql`
                  SELECT id FROM gift_vouchers WHERE linked_treatment_sale_id = ${saleId}
                `);
                if (existingVoucher.rows.length === 0) {
                  const treatmentRows = await db.execute(sql`
                    SELECT name FROM spa_treatments WHERE id = ${treatmentId}
                  `);
                  const treatmentName = (treatmentRows.rows[0] as any)?.name || "Tratamiento SPA";
                  const code = await storage.generateVoucherCode();
                  await storage.createGiftVoucher({
                    voucherCode: code,
                    area: "spa",
                    description: treatmentName,
                    valueType: "descriptivo",
                    buyerName: persistedCliente?.razonSocial || "—",
                    beneficiaryName,
                    expiresAt: (item as any)?.giftExpiresAt || null,
                    pricePaid: ((Number((item as any)?.precioUnitario) || 0) * quantity).toFixed(2),
                    saleInvoiceId: emitted.id,
                    linkedTreatmentSaleId: saleId,
                    createdBy: user?.fullName || user?.username || null,
                  } as InsertGiftVoucher);
                }
              }
            }
          }
        }
        // Apply the exact persisted waiver, not another percentage of a net OTA amount.
        await applyTourismVatWaiver(emitted, user?.fullName || user?.username);
        if (reservationId && creditIntent) {
          try {
            await reconcileReservationCreditInvoice(Number(emitted.id));
          } catch (completionError: any) {
            throw new FolioInvoiceValidationError(
              `Factura emitida; reaplicación pendiente de recuperación (invoice ${emitted.id})`,
              409,
            );
          }
        }
        return emitted;
      };

      const factura = reservationId
        ? await (individualGroupId?withGroupInvoiceLock(individualGroupId,()=>withReservationInvoiceLock(reservationId,emitInvoice)):withReservationInvoiceLock(reservationId, emitInvoice))
        : groupId
          ? await withGroupInvoiceLock(groupId, emitInvoice)
          : spaAccountId
            ? await withSpaInvoiceLock(spaAccountId, emitInvoice)
            : await emitInvoice();
      const user = (req as any).user;
      let cashMovementError: string | undefined;
      if (groupId && ["FA", "FB", "FC", "FT", "FM", "FMB"].includes(factura.tipoComprobante)) {
        try {
          await db.transaction(tx => ensureGroupFiscalCashInformation(tx, {
            id: factura.id,
            groupId,
            tipoComprobante: factura.tipoComprobante,
            puntoVenta: factura.puntoVenta,
            numero: factura.numero,
            montoTotal: factura.montoTotal,
            clienteRazonSocial: factura.clienteRazonSocial,
          }, user?.fullName || user?.username));
        } catch (error: any) {
          // ARCA has already authorized the document. Keep its identity and
          // report the missing information; retrying must not emit it again.
          cashMovementError = error?.message || "No se pudo registrar el comprobante informativo del grupo en Caja";
          await audit(req, "update", "sales_invoices",
            `Factura de grupo ${factura.id} emitida; registro informativo de Caja pendiente`,
            { entityType: "sales_invoice", entityId: String(factura.id), details: { error: cashMovementError } },
          ).catch(() => undefined);
        }
      }
      const invoiceTotalForSettlement = parseFloat(String(
        (factura as any).montoTotal ?? (factura as any).monto_total ?? "0",
      ));
      const uncoveredSettlement = getUncoveredReservationSettlement(
        invoiceTotalForSettlement,
        reservationId && Array.isArray(creditReapplications) ? creditReapplications : [],
      );
      // The original CC debt or group collection already owns this receipt.
      // Link it server-side so a lost response cannot orphan the document;
      // the later PATCH is only an idempotent confirmation.
      if ((existingCcPayment || groupRoomAdvance) && paymentId) {
        await db.execute(sql`
          UPDATE payments
          SET invoice_ref = ${JSON.stringify({
            id: (factura as any).id,
            tipoComprobante: (factura as any).tipoComprobante ?? (factura as any).tipo_comprobante,
            puntoVenta: (factura as any).puntoVenta ?? (factura as any).punto_venta,
            numero: (factura as any).numero,
            cae: (factura as any).cae,
            total: (factura as any).montoTotal ?? (factura as any).monto_total,
          })}
          WHERE id = ${paymentId}
            AND invoice_ref IS NULL
        `);
      }

      // Applied reservation credit is itself a settlement. Only its uncovered
      // remainder may create new debt or a Caja collection.
      // A group invoice documents sources only. Its collection was (or will
      // be) recorded through the group payment endpoints, so it must never
      // create a second Caja/CC movement.
      if (reservationId && creditOperationId) {
        await reconcileReservationCreditSettlement(Number(factura.id));
      } else if (recipientMode !== "centro_comprobantes" && !existingCcPayment && !groupId && isReservationCcSettlement && ccEntityType && ccEntityId) {
        const total = uncoveredSettlement;
        if (total > 0) {
          const nroFac = `${factura.tipoComprobante}-${String(factura.numero).padStart(8, "0")}`;
          const ccEntityLabel = String(cliente?.razonSocial || "").trim();
          const defaultCcLabel = ccEntityLabel ? `${nroFac} — ${ccEntityLabel}` : nroFac;
          const reservationForSettlement = reservationId
            ? await storage.getReservation(reservationId)
            : null;
          if (reservationId && !reservationForSettlement) {
            throw new FolioInvoiceValidationError("No se encontró la reserva para registrar la liquidación CC", 409);
          }
          if (reservationForSettlement) {
            await storage.createReservationPaymentWithLedger({
              payment: {
                reservationId,
                amount: total.toFixed(2),
                method: "cuenta_corriente",
                date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
                reference: nroFac,
                notes: cashLabelBody || defaultCcLabel,
                invoiceRef: JSON.stringify({
                  id: factura.id,
                  tipoComprobante: factura.tipoComprobante,
                  puntoVenta: factura.puntoVenta,
                  numero: factura.numero,
                  cae: factura.cae,
                  total: factura.montoTotal,
                }),
              } as any,
              sourceLabel: `Reserva ${reservationForSettlement.reservationCode} — ${defaultCcLabel}`,
              registeredBy: user?.username,
              receiptType: factura.tipoComprobante,
              accountSettlement: {
                entityType: ccEntityType,
                entityId: ccEntityId,
                description: cashLabelBody || defaultCcLabel,
                reference: nroFac,
                createdBy: user?.id || null,
                invoiceId: Number(factura.id),
              },
            });
          } else {
            // Liquidación CC sin reserva vinculada (p. ej. una empresa o agencia
            // facturada directamente desde el Centro de Comprobantes): el cargo
            // va directo contra la cuenta corriente de la entidad, sin folio ni
            // pago de reserva — el mismo mecanismo que ya usa el cobro CC de
            // comandas de restaurante sin reserva (server/routes/restaurant.ts).
            const existingCargos = await storage.getAccountMovements(ccEntityType, ccEntityId);
            const alreadyCharged = existingCargos.some((m) => m.type === "cargo" && m.reference === nroFac);
            if (!alreadyCharged) {
              // cashArea ya identifica desde qué área se está facturando (Centro
              // de Comprobantes de restaurant/spa/eventos/recepción); se traduce
              // 1 a 1 al área de la cuenta corriente en vez de adivinarla.
              const CASH_AREA_TO_ACCOUNT_AREA: Record<string, AccountMovementArea> = {
                reception: "recepcion",
                restaurant: "restaurant",
                spa: "spa",
                event: "eventos",
              };
              await storage.createAccountMovement({
                entityType: ccEntityType,
                entityId: ccEntityId,
                date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }),
                type: "cargo",
                description: cashLabelBody || defaultCcLabel,
                amount: total.toFixed(2),
                reference: nroFac,
                createdBy: user?.id || null,
                area: CASH_AREA_TO_ACCOUNT_AREA[String(cashArea || "")] || "otros",
              } as any);
            }
          }
        }
      } else if (recipientMode === "centro_comprobantes") {
        try {
          await settleCenterSaleInvoice(Number(factura.id), user?.id || user?.username);
        } catch (cashErr: any) {
          cashMovementError = String(cashErr?.message || "No se pudo completar el cobro");
          await audit(req, "update", "sales_invoices",
            `Factura ${factura.tipoComprobante} ${factura.numero} emitida; cobro pendiente de conciliación`,
            { entityType: "sales_invoice", entityId: String(factura.id), details: { error: cashMovementError } },
          ).catch(() => undefined);
        }
      } else if (!reusedExistingClaim && !paymentId && !groupId && cashArea && cashFormaPago && !spaAccountId) {
        // Registrar movimiento de caja si se especificó un área. La factura ya
        // está emitida (y puede tener CAE real de ARCA) en este punto — no hay
        // forma segura de "deshacerla" si esto falla, así que la respuesta
        // sigue siendo 201, pero el fallo ya NO se traga en silencio: queda en
        // audit_logs (visible en Administración) y viaja en la respuesta para
        // que la pantalla que llamó a este endpoint pueda avisar al usuario.
        try {
          const total = uncoveredSettlement;
          if (total > 0) {
            const nroFac = `${factura.tipoComprobante}-${String(factura.numero).padStart(8, "0")}`;
            if(isStandaloneSpaCashReceipt(factura,String(cashArea))){
              Object.assign(factura,await settleStandaloneSpaCashReceipt(Number(factura.id),user?.fullName||user?.username,user?.id,cashLabelBody||nroFac));
            }else await storage.registerCashMovement(
              cashArea,
              "comprobante",
              String(factura.id),
              cashLabelBody || nroFac,
              cashFormaPago,
              String(total.toFixed(2)),
              "income",
              user?.fullName || user?.username,
              factura.tipoComprobante
            );
          }
        } catch (cashErr: any) {
          console.error("[Billing] Error registrando movimiento de caja:", cashErr);
          cashMovementError = cashErr?.message || "No se pudo registrar el movimiento de caja";
          await audit(req, "update", "sales_invoices",
            `Factura ${factura.tipoComprobante} ${String(factura.puntoVenta).padStart(4, "0")}-${String(factura.numero).padStart(8, "0")} emitida, pero falló el registro del movimiento de caja — requiere revisión manual`,
            { entityType: "sales_invoice", entityId: String(factura.id), details: { cashArea, cashFormaPago, error: cashMovementError } },
          );
        }
      }

      res.status(201).json(cashMovementError ? { ...factura, cashMovementError } : factura);
    } catch (e: any) {
      const status = e?.statusCode || e?.status;
      if (e instanceof FolioInvoiceValidationError || Number(status) >= 400) {
        return res.status(status || 400).json({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.safeToReset===true ? {safeToReset:true} : {}) });
      }
      res.status(500).json({ error: e?.code === "23505" ? "Hay un registro fiscal en conflicto. Conservamos la operación; verificá el intento pendiente antes de volver a emitir." : e.message, ...(e.code === "23505" ? { code: "BILLING_RECORD_CONFLICT" } : {}) });
    }
  };
  app.post("/api/billing/invoices", requireAuth, emitInvoiceHandler);
  app.post("/api/billing/invoices/:id/correct-rejected-center", requireAuth, requireActiveInvoice, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error:"Factura inválida" });
    try {
      return res.json(await correctRejectedCenterInvoice(id, { id:req.user?.id, name:req.user?.fullName || req.user?.username, role:req.user?.role || "", ip:req.ip }));
    } catch (error: any) {
      return res.status(error?.statusCode || 502).json({ error:error?.message || "No se pudo verificar el rechazo; se conserva el intento." });
    }
  });
  app.post("/api/billing/invoices/:id/recover-center", requireAuth, requireActiveInvoice, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "Factura inválida" });
    try {
      const invoice = (await db.execute(sql`SELECT * FROM sales_invoices WHERE id=${id}`)).rows[0] as any;
      if (!invoice) return res.status(404).json({ error: "Comprobante no encontrado" });
      if (!["recepcion", "restaurant", "spa"].includes(invoice.center_settlement_area)
        || !hasPermission(req.user?.role || "", `api:emitir-comprobante:${invoice.center_settlement_area}`)) {
        return res.status(403).json({ error: "No autorizado para recuperar comprobantes de esta área" });
      }
      const operation = await operationForInvoice(db, id);
      req.body = centerInvoiceRecoveryRequest(invoice, operation);
      // The ordinary path verifies the frozen recipient/catalog, resumes the
      // same journal/number and commits settlement once. No caller fields.
      return await emitInvoiceHandler(req, res);
    } catch (error: any) {
      return res.status(error?.statusCode || 409).json({ error: error?.message || "No se pudo recuperar el intento original" });
    }
  });
  app.get("/api/reservations/:reservationId/billing-corrections",requireAuth,requirePermission(NC_RECONCILIATION_RESOURCE_KEY),async(req,res)=>{
    try {
      const {reservation,all}=await loadClosedCorrection(req.params.reservationId) as any;
      const invoices=all.filter((i:any)=>['FA','FB','FC','FT','FM','FMB'].includes(i.tipo_comprobante)).map((original:any)=>{
        try {const proof=closedCorrectionProof(reservation,original,all);return {...proof,blocked:null};}
        catch(e:any){return {original,blocked:e.message};}
      });res.json({reservationId:reservation.id,invoices});
    }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}
  });
  app.post("/api/reservations/:reservationId/billing-corrections/:invoiceId/reissue",requireAuth,requirePermission(NC_RECONCILIATION_RESOURCE_KEY),async(req,res)=>{
    try {
      await withReservationInvoiceLock(req.params.reservationId,async()=>{
        const prepared=await correctionInvoiceBody(req.params.reservationId,Number(req.params.invoiceId),req.body);
        if(prepared.existing){res.json(prepared.existing);return;}
        req.body=prepared.body;res.locals.closedCorrectionPaymentChoice=prepared.paymentChoice;res.locals.closedCorrectionAccount=prepared.accountSettlement;res.locals.closedCorrectionId=Number(req.params.invoiceId);await emitInvoiceHandler(req,res);
      });
    }catch(e:any){res.status(e.statusCode||500).json({error:e.message});}
  });

  // Registra un comprobante que ya se emitió fuera del sistema (p. ej. una
  // Factura T sin reserva asociada) — no llama a ARCA, no pide CAE, y solo
  // puede cargarse contra un Punto de Venta manual (pos_configs.tipo =
  // "manual"). Es simplemente copiar a mano lo que ya dice ese comprobante,
  // para que quede en los informes; nada del flujo de emisión real cambia.
  app.post("/api/billing/invoices/registrar", requireAuth, async (req, res) => {
    try {
      const { tipoComprobante, puntoVenta, numero, fechaEmision, cliente, items } = req.body;
      if (!tipoComprobante || !puntoVenta || !String(numero || "").trim() || !fechaEmision
        || !cliente?.razonSocial?.trim() || !cliente?.condicionIva || !items?.length) {
        return res.status(400).json({ error: "Faltan datos del comprobante" });
      }
      const numeroStr = String(numero).trim();
      if (!/^\d+$/.test(numeroStr)) {
        return res.status(400).json({ error: "El número de comprobante debe ser numérico" });
      }
      const numeroInt = parseInt(numeroStr, 10);
      const puntoVentaInt = Number(puntoVenta);

      const [pv] = await db.select().from(posConfigs)
        .where(and(eq(posConfigs.numero, puntoVentaInt), eq(posConfigs.tipo, "manual"), eq(posConfigs.activo, true)));
      if (!pv) {
        return res.status(400).json({ error: "El Punto de Venta indicado no es un Punto de Venta manual activo" });
      }

      const dup = await db.execute(sql`
        SELECT id FROM sales_invoices
        WHERE tipo_comprobante = ${tipoComprobante} AND punto_venta = ${puntoVentaInt} AND numero = ${numeroInt}
          AND (modo_ficticio IS NOT TRUE OR fiscal_identity IS NOT NULL)
        LIMIT 1
      `);
      if (dup.rows.length > 0) {
        return res.status(400).json({ error: "Ya hay un comprobante registrado con ese tipo, Punto de Venta y número" });
      }

      const montos = calcularMontos(items, tipoComprobante);
      const user = (req as any).user;
      const [created] = await db.insert(salesInvoices).values({
        tipoComprobante,
        puntoVenta: puntoVentaInt,
        numero: numeroInt,
        fechaEmision,
        clienteRazonSocial: String(cliente.razonSocial).trim(),
        clienteCuit: cliente.cuit ? String(cliente.cuit).trim() : null,
        clienteDni: cliente.dni ? String(cliente.dni).trim() : null,
        clienteCondicionIva: cliente.condicionIva,
        montoNeto: montos.montoNeto.toFixed(2),
        montoIva21: montos.montoIva21.toFixed(2),
        montoIva105: montos.montoIva105.toFixed(2),
        montoExento: montos.montoExento.toFixed(2),
        montoNoGravado: montos.montoNoGravado.toFixed(2),
        montoTotal: montos.montoTotal.toFixed(2),
        cae: null,
        caeFechaVto: null,
        modoFicticio: false,
        estado: "registrada",
        items,
        operador: user?.fullName || user?.username,
        observaciones: "Registrado — comprobante emitido fuera del sistema",
      }).returning();

      res.status(201).json(created);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Edición post-emisión de un comprobante de venta. Alcance deliberadamente
  // acotado a lo que se puede corregir sin arriesgar la integridad contable
  // (investigado antes de escribir esto: emitirFactura() nunca toca Caja/CC
  // por sí sola, cada circuito de venta lo hace distinto):
  //  · Comprobante ARCA cobrado desde el Centro de Comprobantes: solo forma
  //    de pago, revirtiendo y rehaciendo los movimientos reales de Caja/CC
  //    (editCenterSaleInvoicePaymentMethod en centerSaleSettlement.ts).
  //  · Factura de reserva cobrada con UN medio real de Caja: solo forma de
  //    pago entre medios reales, sin pasar a Cuenta Corriente todavía
  //    (editReservationInvoiceCashMethod).
  //  · Pedido de Restaurante cobrado con UN medio real de Caja: ídem,
  //    revirtiendo y rehaciendo también el pago del folio del pedido
  //    (editRestaurantInvoiceCashMethod).
  //  · Factura de Evento con UN único pago activo, con un medio real de
  //    Caja: ídem, revirtiendo y rehaciendo también el event_payment y el
  //    pago del folio del evento (editEventInvoiceCashMethod). El vínculo
  //    acá es al revés (events.invoice_id, no una columna en sales_invoices).
  //  · Factura de SPA (siempre un único pago real, por diseño de
  //    link-invoice): ídem, revirtiendo y rehaciendo también el spa_payment
  //    y el pago del folio de la cuenta SPA (editSpaInvoiceCashMethod).
  //  · Factura de Grupo con un único método real de Caja, sin retención:
  //    ídem — Grupos no tiene folio, así que revierte y rehace las N filas
  //    de payments (una por reserva asignada) en vez de folio_movements
  //    (editGroupInvoiceCashMethod).
  //  · "Evento por Mesa": todavía afuera de este alcance.
  //  · Comprobante "registrado" (cargado a mano, sin CAE real): solo forma
  //    de pago, puramente informativa (nunca generó movimientos reales).
  //  · Voucher no fiscal: solo los datos del cliente.
  //  · NC/ND: no se editan — se corrigen emitiendo otra si hace falta.
  app.patch("/api/billing/invoices/:id", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id}`);
      const invoice = existing.rows[0] as any;
      if (!invoice) return res.status(404).json({ error: "Comprobante no encontrado" });
      if (invoice.estado === "anulada") return res.status(403).json({ error: "No se puede editar un comprobante anulado" });

      const tipo = String(invoice.tipo_comprobante);
      const NC_ND_TYPES = new Set(["NCA", "NCB", "NCC", "NCT", "NCM", "NCMB", "NDA", "NDB", "NDC", "NDT", "NDM", "NDMB"]);
      if (NC_ND_TYPES.has(tipo)) {
        return res.status(403).json({ error: "Las Notas de Crédito/Débito no se editan — emití otra si hace falta corregir algo." });
      }

      const user = (req as any).user;
      const operator = user?.fullName || user?.username || "sistema";

      if ((NON_FISCAL_TIPOS as readonly string[]).includes(tipo)) {
        const { cliente } = req.body;
        if (!cliente || typeof cliente !== "object" || !String(cliente.razonSocial || "").trim()) {
          return res.status(400).json({ error: "La razón social del cliente es requerida" });
        }
        const [updated] = await db.update(salesInvoices).set({
          clienteRazonSocial: String(cliente.razonSocial).trim(),
          clienteCuit: cliente.cuit ? String(cliente.cuit).trim() : null,
          clienteDni: cliente.dni ? String(cliente.dni).trim() : null,
          clienteCondicionIva: cliente.condicionIva ? String(cliente.condicionIva) : invoice.cliente_condicion_iva,
          clienteDomicilio: cliente.domicilio ? String(cliente.domicilio).trim() : null,
        }).where(eq(salesInvoices.id, id)).returning();
        await audit(req, "update", "sales_invoices", `Datos de cliente editados — comprobante ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { razonSocial: cliente.razonSocial } });
        return res.json(updated);
      }

      if (invoice.estado === "registrada") {
        const { cashFormaPago, cashFormaPagoDetalle } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const detalle = Array.isArray(cashFormaPagoDetalle) && cashFormaPagoDetalle.length
          ? cashFormaPagoDetalle
          : [{ method: cashFormaPago, amount: Number(invoice.monto_total) }];
        const [updated] = await db.update(salesInvoices).set({
          cashFormaPago: String(cashFormaPago),
          cashFormaPagoDetalle: detalle,
        }).where(eq(salesInvoices.id, id)).returning();
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante registrado ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      if (invoice.center_settlement_area) {
        const { cashFormaPagoDetalle } = req.body;
        if (!Array.isArray(cashFormaPagoDetalle)) return res.status(400).json({ error: "Falta el detalle de forma de pago" });
        const updated = await editCenterSaleInvoicePaymentMethod(id, cashFormaPagoDetalle, operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPagoDetalle } });
        return res.json(updated);
      }

      if (invoice.reserva_id) {
        const { cashFormaPago } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const updated = await editReservationInvoiceCashMethod(id, String(cashFormaPago), operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante de reserva ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      if (invoice.restaurant_order_id) {
        const { cashFormaPago } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const updated = await editRestaurantInvoiceCashMethod(id, String(cashFormaPago), operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante de restaurant ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      if (invoice.spa_account_id) {
        const { cashFormaPago } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const updated = await editSpaInvoiceCashMethod(id, String(cashFormaPago), operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante de SPA ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      if (invoice.group_payment_id) {
        const { cashFormaPago } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const updated = await editGroupInvoiceCashMethod(id, String(cashFormaPago), operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante de grupo ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      const linkedEvent = await db.execute(sql`SELECT id FROM events WHERE invoice_id = ${id} LIMIT 1`);
      if (linkedEvent.rows.length > 0) {
        const { cashFormaPago } = req.body;
        if (!String(cashFormaPago || "").trim()) return res.status(400).json({ error: "Falta la forma de pago" });
        const updated = await editEventInvoiceCashMethod(id, String(cashFormaPago), operator);
        await audit(req, "update", "sales_invoices", `Forma de pago editada — comprobante de evento ${tipo} ${id}`,
          { entityType: "sales_invoice", entityId: String(id), details: { cashFormaPago } });
        return res.json(updated);
      }

      return res.status(400).json({ error: "Este comprobante no se cobró desde el Centro de Comprobantes ni está vinculado a una reserva, pedido de Restaurante, cuenta de SPA, Grupo o Evento — todavía no se puede editar la forma de pago desde acá." });
    } catch (e: any) {
      const status = e?.statusCode || e?.status;
      if (Number(status) >= 400) return res.status(status).json({ error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  // Read-only discovery also works after changing browser/session. Never retries ARCA authorization.
  app.get("/api/billing/reservations/:reservationId/rejected-exempt-attempt", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    try { res.json(await findRejectedExemptAttempt(pool, req.params.reservationId)); }
    catch { res.status(500).json({ error: "No se pudo consultar el intento fiscal pendiente." }); }
  });

  // User-triggered correction: consults ARCA, never authorizes or records money.
  app.post("/api/billing/reservations/:reservationId/operations/:operationId/correct-exempt-rejection", requireAuth, requirePermission("sidebar:/reservations"), async (req, res) => {
    const { reservationId, operationId } = req.params;
    if (!/^[0-9a-f-]{20,}$/i.test(operationId)) return res.status(400).json({ error: "Operación inválida" });
    try {
      const config = await getBillingConfig();
      const environment = config.arcaAmbiente || "ficticio";
      const issuer = String(config.arcaCuit || config.cuit || "").replace(/\D/g, "");
      const user = req.user as any;
      const result = await discardRejectedExemptInvoice(pool, reservationId, operationId,
        { id: user?.id, name: user?.fullName || user?.username, ip: req.ip }, { environment, issuer }, async invoice => {
          const { getTokenAuth } = await import("./wsaaClient");
          const { feCompConsultar } = await import("./wsfevClient");
          const { token, sign } = await getTokenAuth(config.arcaCert!, config.arcaKey!, environment as "produccion" | "homologacion");
          return feCompConsultar({ tipo: invoice.tipo_comprobante, puntoVenta: Number(invoice.punto_venta), numero: Number(invoice.numero), cuitEmisor: issuer, token, sign }, environment as "produccion" | "homologacion");
        }, req.body?.serverRecovery === true);
      res.json(result);
    } catch (error: any) { res.status(error.statusCode || 502).json({ error: error.message || "No se pudo verificar el rechazo. Conservamos la operación." }); }
  });

  // Read-only proof for a definitively rejected submission. The browser must
  // never discard a retry identity merely because it did not receive an invoice.
  app.get("/api/billing/reservations/:reservationId/operations/:operationId/status", requireAuth, async (req, res) => {
    const { reservationId, operationId } = req.params;
    if (!/^[0-9a-f-]{20,}$/i.test(operationId)) {
      return res.status(400).json({ error: "Operación de liquidación inválida" });
    }
    try {
      const exists = await withReservationInvoiceLock(reservationId, async () => {
        const result = await db.execute(sql`
          SELECT id FROM sales_invoices
          WHERE reserva_id = ${reservationId}
            AND credit_reapplication_intent->>'operationId' = ${operationId}
          LIMIT 1
        `);
        return result.rows.length > 0;
      });
      res.json({ exists });
    } catch (error: any) {
      res.status(500).json({ error: error.message || "No se pudo verificar la operación" });
    }
  });

  // Resume only the local, server-side settlement saga. This endpoint never
  // allocates a number or contacts ARCA.
  app.post("/api/billing/reservations/:reservationId/operations/:operationId/recover", requireAuth, async (req, res) => {
    const { reservationId, operationId } = req.params;
    if (!/^[0-9a-z-]{20,}$/i.test(operationId)) {
      return res.status(400).json({ error: "Operación de liquidación inválida" });
    }
    try {
      const recovered = await withReservationInvoiceLock(reservationId, async () => {
        const result = await db.execute(sql`
          SELECT *
          FROM sales_invoices
          WHERE reserva_id = ${reservationId}
            AND credit_reapplication_intent->>'operationId' = ${operationId}
          ORDER BY id DESC
          LIMIT 1
        `);
        const invoice = result.rows[0] as any;
        if (!invoice) return null;
        if (String(invoice.reserva_id) !== reservationId ||
            String(invoice.credit_reapplication_intent?.operationId) !== operationId) {
          throw new FolioInvoiceValidationError("La operación no pertenece a la reserva", 409);
        }
        let emitted = invoice;
        if (invoice.estado === "autorizacion_pendiente") {
          emitted = await emitirFactura({
            tipoComprobante: invoice.tipo_comprobante,
            cliente: {
              razonSocial: invoice.cliente_razon_social,
              cuit: invoice.cliente_cuit || undefined,
              dni: invoice.cliente_dni || undefined,
              documentType: invoice.cliente_document_type || undefined,
              condicionIva: invoice.cliente_condicion_iva,
              domicilio: invoice.cliente_domicilio || undefined,
            },
            items: invoice.items,
            reservaId: reservationId,
            puntoVentaOverride: Number(invoice.punto_venta),
            sourceChargeIds: invoice.source_charge_ids || undefined,
            sourceChargeAmounts: invoice.source_charge_amounts || undefined,
            observaciones: invoice.observaciones || undefined,
            recoveryInvoiceId: Number(invoice.id),
            creditReapplicationIntent: invoice.credit_reapplication_intent,
          } as NewInvoiceData);
        } else {
          assertReservationInvoiceRecoverable(invoice);
        }
        await reconcileReservationCreditInvoice(Number(emitted.id));
        await reconcileReservationCreditSettlement(Number(emitted.id), true);
        const refreshed = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${Number(invoice.id)}`);
        return refreshed.rows[0] as any;
      });
      if (!recovered) return res.status(404).json({ error: "No existe una operación persistida para recuperar" });
      res.json({
        recovered: true,
        invoice: {
          id: recovered.id,
          tipoComprobante: recovered.tipo_comprobante,
          puntoVenta: recovered.punto_venta,
          numero: recovered.numero,
          montoTotal: recovered.monto_total,
          paymentId: recovered.payment_id,
        },
      });
    } catch (error: any) {
      res.status(error?.statusCode || error?.status || 500).json({
        error: error?.message || "No se pudo recuperar la liquidación",
      });
    }
  });

  app.post("/api/billing/reservations/:reservationId/legacy-cc/recover", requireAuth, async (req, res) => {
    const { reservationId } = req.params;
    try {
      const adopted = await withReservationInvoiceLock(reservationId, async () => {
        const reservation = await storage.getReservation(reservationId);
        if (!reservation) throw new FolioInvoiceValidationError("Reserva no encontrada", 404);
        const entityType = reservation.companyId ? "company" : reservation.agencyId ? "agency" : "guest";
        const entityId = reservation.companyId || reservation.agencyId || reservation.guestId;
        if (!entityId) throw new FolioInvoiceValidationError("La reserva no tiene titular de Cuenta Corriente", 409);
        // A current settlement can outlive the browser session that created its
        // operationId. Recover it by reservation when it is the only pending CC
        // intent. This completes the missing folio payment/Caja informational
        // movement without creating a second account-current cargo. Prioritize
        // this durable intent over any already-linked historical repair.
        const pendingIntents = await db.execute(sql`
          SELECT id
          FROM sales_invoices
          WHERE reserva_id = ${reservationId}
            AND cash_forma_pago = 'cuenta_corriente'
            AND estado IN ('emitida','parcial')
            AND credit_reapplication_intent IS NOT NULL
            AND COALESCE(credit_reapplication_intent->'settlement'->>'status', 'pending') <> 'completed'
          ORDER BY id DESC
          LIMIT 2
        `);
        if (pendingIntents.rows.length > 1) {
          throw new FolioInvoiceValidationError("Hay más de una liquidación CC pendiente para esta reserva", 409);
        }
        if (pendingIntents.rows.length === 1) {
          const invoiceId = Number((pendingIntents.rows[0] as any).id);
          await reconcileReservationCreditInvoice(invoiceId);
          await reconcileReservationCreditSettlement(invoiceId, true);
          const completed = await db.execute(sql`
            SELECT id, tipo_comprobante, punto_venta, numero, monto_total, payment_id
            FROM sales_invoices WHERE id = ${invoiceId}
          `);
          const invoice = completed.rows[0] as any;
          const paymentId = String(invoice?.payment_id || "");
          if (!paymentId) {
            throw new FolioInvoiceValidationError("La liquidación CC se concilió sin vincular el pago del folio", 409);
          }
          return { payment: { id: paymentId }, invoiceId, invoice };
        }
        const operationalCharges = getOperationalReservationCharges(await storage.getCharges(reservationId));
        const chargesTotal = operationalCharges.reduce((sum, charge) => sum + (Number(charge.amount) || 0), 0);
        const paymentsTotal = await storage.getPaymentsTotal(reservationId);
        const savedRoomTotal = Number(reservation.totalRoomAmount || "0");
        const roomTotal = savedRoomTotal > 0
          ? savedRoomTotal
          : Number(reservation.finalRatePerNight || "0") * (reservation.nights || 0);
        const balance = roomTotal + chargesTotal - paymentsTotal;
        const repaired = await db.execute(sql`
          SELECT si.id AS invoice_id, si.tipo_comprobante, si.punto_venta, si.numero, si.monto_total,
                 p.id AS payment_id
          FROM sales_invoices si
          JOIN payments p ON p.id = si.payment_id
          WHERE si.reserva_id = ${reservationId}
            AND si.cash_forma_pago = 'cuenta_corriente'
            AND si.estado IN ('emitida','parcial')
            AND p.reservation_id = ${reservationId}
            AND p.method IN ('cuenta_corriente','current_account')
            AND (p.status IS NULL OR p.status = 'active')
          ORDER BY si.id DESC
          LIMIT 2
        `);
        if (balance <= 0.01 && repaired.rows.length > 1) {
          throw new FolioInvoiceValidationError("Hay más de una reparación CC histórica posible", 409);
        }
        if (balance <= 0.01 && repaired.rows.length === 1) {
          // A previously linked invoice is recoverable only while it still
          // settles the current folio. Do not let a stale invoice mask a new
          // unpaid balance; leave that balance for the normal issuance flow.
          const row = repaired.rows[0] as any;
          return {
            payment: { id: row.payment_id },
            invoiceId: Number(row.invoice_id),
            invoice: row,
          };
        }
        const invoices = await db.execute(sql`
          SELECT * FROM sales_invoices
          WHERE reserva_id = ${reservationId}
            AND estado IN ('emitida','parcial')
            AND payment_id IS NULL
            AND credit_reapplication_intent IS NULL
            AND cash_forma_pago = 'cuenta_corriente'
          ORDER BY id DESC
        `);
        const matches: any[] = [];
        for (const invoice of invoices.rows as any[]) {
          const legacyRef = `${invoice.tipo_comprobante}-${String(invoice.numero).padStart(8, "0")}`;
          const canonicalRef = `invoice:${invoice.id}:${invoice.tipo_comprobante}:${invoice.punto_venta}:${invoice.numero}`;
          const cargos = await db.execute(sql`
            SELECT * FROM account_movements
            WHERE (reservation_id = ${reservationId} OR reservation_id IS NULL)
              AND entity_type = ${entityType}
              AND entity_id = ${entityId}
              AND type = 'cargo'
              AND reference IN (${legacyRef}, ${canonicalRef})
            FOR UPDATE
          `);
          if (cargos.rows.length > 1) throw new FolioInvoiceValidationError("La liquidación CC histórica es ambigua", 409);
          if (!cargos.rows.length) continue;
          const cargo = cargos.rows[0] as any;
          if (cargo.reference === legacyRef) {
            const fiscalMatches = await db.execute(sql`
              SELECT count(*)::int AS count
              FROM sales_invoices
              WHERE tipo_comprobante = ${invoice.tipo_comprobante}
                AND numero = ${invoice.numero}
                AND estado IN ('emitida','parcial')
            `);
            if (Number((fiscalMatches.rows[0] as any)?.count) !== 1) {
              throw new FolioInvoiceValidationError("La referencia histórica sin punto de venta es ambigua", 409);
            }
          }
          const requiredAdvanceCents = Math.round((Number(invoice.monto_total) - Number(cargo.amount)) * 100);
          if (requiredAdvanceCents < 0) continue;
          const advances = await db.execute(sql`
            SELECT * FROM payments
            WHERE reservation_id = ${reservationId}
              AND method NOT IN ('cuenta_corriente','current_account')
              AND (status IS NULL OR status = 'active')
              AND (
                invoice_ref IS NULL
                OR (
                  invoice_link_failed = true
                  AND invoice_ref IS NOT NULL
                  AND invoice_ref::jsonb->>'id' = ${String(invoice.id)}
                )
                OR (
                  COALESCE(invoice_link_failed, false) = false
                  AND invoice_ref IS NOT NULL
                  AND invoice_ref::jsonb->>'id' = ${String(invoice.id)}
                )
              )
            ORDER BY date, id
          `);
          const rows = advances.rows as any[];
          for (const advance of rows) {
            if (!advance.invoice_ref) continue;
            let metadata: any;
            try { metadata = JSON.parse(advance.invoice_ref); } catch {
              throw new FolioInvoiceValidationError("Un anticipo conserva metadatos fiscales inválidos", 409);
            }
            const metadataType = metadata.tipoComprobante ?? metadata.tipo_comprobante;
            const metadataPv = metadata.puntoVenta ?? metadata.punto_venta;
            if (Number(metadata.id) !== Number(invoice.id) ||
                (metadataType && String(metadataType) !== String(invoice.tipo_comprobante)) ||
                (metadataPv != null && Number(metadataPv) !== Number(invoice.punto_venta)) ||
                (metadata.numero != null && Number(metadata.numero) !== Number(invoice.numero))) {
              throw new FolioInvoiceValidationError("Un anticipo fallido referencia otro comprobante fiscal", 409);
            }
          }
          if (rows.length > 20) throw new FolioInvoiceValidationError("Demasiados anticipos para una reparación automática segura", 409);
          const fixed = rows.filter(p => p.invoice_ref && !p.invoice_link_failed);
          const selectable = rows.filter(p => !p.invoice_ref || p.invoice_link_failed);
          const fixedCents = fixed.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0);
          const target = requiredAdvanceCents - fixedCents;
          let selected: any[] | null;
          try {
            selected = findUniqueWholeAdvanceAllocation(selectable, target / 100);
          } catch (error: any) {
            throw new FolioInvoiceValidationError(error?.message || "Los anticipos históricos son ambiguos", 409);
          }
          if (!selected) continue;
          matches.push({
            invoice,
            legacyRef,
            canonicalRef,
            residual: Number(cargo.amount),
            advances: [...fixed, ...selected],
            cargo,
          });
        }
        if (!matches.length) return null;
        if (matches.length > 1) throw new FolioInvoiceValidationError("Hay más de una factura CC histórica candidata", 409);
        const match = matches[0];
        const payment = await storage.createReservationPaymentWithLedger({
          payment: {
            reservationId,
            amount: match.residual.toFixed(2),
            method: "cuenta_corriente",
            date: getArgentinaToday(),
            reference: match.canonicalRef,
            notes: `Adopción CC histórica ${match.legacyRef}`,
            invoiceRef: JSON.stringify({
              id: match.invoice.id,
              tipoComprobante: match.invoice.tipo_comprobante,
              puntoVenta: match.invoice.punto_venta,
              numero: match.invoice.numero,
              total: match.invoice.monto_total,
            }),
          } as any,
          sourceLabel: [
            reservation.company?.razonSocial || reservation.company?.nombreFantasia
              || reservation.agency?.razonSocial || reservation.agency?.nombreFantasia
              || null,
            `Reserva ${reservation.reservationCode}`,
            reservation.room?.roomNumber ? `Hab. ${reservation.room.roomNumber}` : null,
            reservation.guest
              ? `${reservation.guest.lastName}${reservation.guest.firstName ? ", " + reservation.guest.firstName : ""}`
              : null,
            `Adopción CC histórica ${match.legacyRef}`,
          ].filter(Boolean).join(" — "),
          registeredBy: (req as any).user?.username,
          accountSettlement: {
            entityType: entityType as any,
            entityId,
            description: `Adopción CC histórica ${match.legacyRef}`,
            reference: match.legacyRef,
            invoiceId: Number(match.invoice.id),
            existingCargoId: String(match.cargo.id),
            advancePaymentIds: match.advances.map((advance: any) => String(advance.id)),
            adoptedCanonicalReference: match.canonicalRef,
            advanceInvoiceRef: JSON.stringify({
              id: match.invoice.id,
              tipoComprobante: match.invoice.tipo_comprobante,
              puntoVenta: match.invoice.punto_venta,
              numero: match.invoice.numero,
              total: match.invoice.monto_total,
            }),
          },
        });
        return { payment, invoiceId: Number(match.invoice.id), invoice: match.invoice };
      });
      if (!adopted) return res.status(404).json({ error: "No existe una liquidación CC histórica inequívoca" });
      await audit(req, "update", "sales_invoices", `Liquidación CC histórica reparada — factura ${adopted.invoiceId}`, {
        entityType: "reservation", entityId: reservationId,
      });
      const invoice = adopted.invoice as any;
      res.json({
        recovered: true,
        invoiceId: adopted.invoiceId,
        paymentId: adopted.payment.id,
        invoice: {
          id: invoice.id ?? invoice.invoice_id ?? adopted.invoiceId,
          tipoComprobante: invoice.tipo_comprobante ?? invoice.tipoComprobante,
          puntoVenta: invoice.punto_venta ?? invoice.puntoVenta,
          numero: invoice.numero,
          montoTotal: invoice.monto_total ?? invoice.montoTotal,
          paymentId: adopted.payment.id,
        },
      });
    } catch (error: any) {
      res.status(error?.statusCode || error?.status || 500).json({ error: error?.message || "No se pudo adoptar la liquidación CC" });
    }
  });

  // GET /api/billing/invoices/:id/pdf
  app.get("/api/billing/invoices/:id/pdf", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const row = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id}`);
      if (!row.rows.length) return res.status(404).json({ error: "Factura no encontrada" });
      const factura = row.rows[0] as any;
      if (factura.estado === "autorizacion_pendiente" && !isNonFiscalTipo(factura.tipo_comprobante)) {
        return res.status(409).json({ error: "La autorización de ARCA está pendiente. Recuperá el intento original antes de descargar la factura." });
      }
      const config = await getBillingConfig();
      const tipo = factura.tipo_comprobante ?? "F";

      // Voucher de alojamiento: PDF mejorado con detalle de folio
      if (tipo === "cierre_habitacion" && factura.reserva_id) {
        const reservaId = factura.reserva_id;
        const [reservation, chargesList, paymentsList] = await Promise.all([
          storage.getReservation(reservaId),
          storage.getCharges(reservaId),
          storage.getPayments(reservaId),
        ]);
        if (reservation) {
          // Fetch void adjustments and ND charges from folio_movements
          let voidAdjustments: Array<{ description: string; date: string; amount: string }> = [];
          let ndCharges: Array<{ description: string; date: string; amount: string; category?: string }> = [];
          try {
            const folioRow = await db.execute(
              sql`SELECT id FROM folios WHERE entity_type = 'reservation' AND entity_id = ${reservaId} LIMIT 1`
            );
            const folioRec = (folioRow.rows as any[])?.[0];
            if (folioRec) {
              const [voidRows, ndRows] = await Promise.all([
                db.execute(
                  sql`SELECT description, amount, created_at FROM folio_movements WHERE folio_id = ${folioRec.id} AND type = 'void' ORDER BY created_at ASC`
                ),
                db.execute(
                  sql`SELECT description, amount, created_at FROM folio_movements WHERE folio_id = ${folioRec.id} AND type = 'charge' AND source_type = 'nota_debito' ORDER BY created_at ASC`
                ),
              ]);
              voidAdjustments = (voidRows.rows as any[]).map((r) => ({
                description: r.description as string,
                date: (r.created_at instanceof Date ? r.created_at : new Date(r.created_at)).toISOString().split("T")[0],
                amount: String(r.amount),
              }));
              ndCharges = (ndRows.rows as any[]).map((r) => ({
                description: r.description as string,
                date: (r.created_at instanceof Date ? r.created_at : new Date(r.created_at)).toISOString().split("T")[0],
                amount: String(r.amount),
                category: "nota_debito",
              }));
            }
          } catch (adjErr: any) {
            console.warn("[voucher-pdf] could not load folio movements (non-fatal):", adjErr?.message);
          }

          const allCharges = [...chargesList.map(c => ({ description: c.description, date: c.date, amount: c.amount, category: c.category ?? undefined })), ...ndCharges];
          const roomTotal = parseFloat(reservation.totalRoomAmount || "0");
          const grandTotal = roomTotal + allCharges.reduce((s, c) => s + parseFloat(c.amount), 0);
          const totalPayments = paymentsList.filter(p => p.status === "active").reduce((s, p) => s + parseFloat(p.amount), 0);
          const voucherData: VoucherHabitacionData = {
            eliminated: factura.estado === "anulada",
            numero: Number(factura.numero),
            puntoVenta: Number(factura.punto_venta),
            fechaEmision: factura.fecha_emision,
            reservationCode: reservation.reservationCode,
            guestName: `${reservation.guest?.firstName ?? ""} ${reservation.guest?.lastName ?? ""}`.trim(),
            roomNumber: reservation.room?.roomNumber ?? "",
            checkInDate: reservation.checkInDate,
            checkOutDate: reservation.checkOutDate,
            nights: reservation.nights ?? 1,
            roomRate: parseFloat(reservation.finalRatePerNight || "0"),
            roomTotal,
            charges: allCharges,
            payments: paymentsList.filter(p => p.status === "active").map(p => ({ date: p.date, method: p.method, amount: p.amount, reference: p.reference, notes: p.notes })),
            adjustments: voidAdjustments.length > 0 ? voidAdjustments : undefined,
            grandTotal,
            totalPayments,
            balance: grandTotal - totalPayments,
          };
          const pdfBuf = await generarVoucherHabitacionPDF(voucherData, config);
          res.setHeader("Content-Type", "application/pdf");
          res.setHeader("Content-Disposition", `attachment; filename="Voucher_${factura.punto_venta}_${factura.numero}.pdf"`);
          return res.send(pdfBuf);
        }
      }

      // Fetch linked NC if present — only for original Factura types, never for NC/ND documents
      const FACTURA_TIPOS = ["FA", "FB", "FC", "FT", "FM", "FMB"];
      let notaCreditoInfo: NotaCreditoInfo | undefined;
      if (factura.nota_credito_id && FACTURA_TIPOS.includes(tipo)) {
        try {
          const ncRow = await db.execute(sql`SELECT tipo_comprobante, punto_venta, numero, fecha_emision, monto_total FROM sales_invoices WHERE id = ${factura.nota_credito_id}`);
          const nc = ncRow.rows[0] as any;
          if (nc) {
            notaCreditoInfo = {
              tipoComprobante: nc.tipo_comprobante ?? "",
              puntoVenta: Number(nc.punto_venta ?? 1),
              numero: Number(nc.numero ?? 0),
              fechaEmision: nc.fecha_emision,
              montoTotal: parseFloat(nc.monto_total ?? "0"),
            };
          }
        } catch (ncErr: any) {
          console.warn("[invoice-pdf] could not fetch linked NC (non-fatal):", ncErr?.message);
        }
      }

      // Enrich with guest/room data from linked reservation when available
      let guestData: InvoiceGuestData | undefined;
      let retenciones: FacturaRetenciones | undefined;

      if (factura.reserva_id) {
        try {
          const [rsv, pmts] = await Promise.all([
            storage.getReservation(factura.reserva_id),
            storage.getPayments(factura.reserva_id),
          ]);
          if (rsv) {
            guestData = {
              guestName: `${rsv.guest?.lastName ?? ""} ${rsv.guest?.firstName ?? ""}`.trim() || (rsv.guest as any)?.razonSocial || "",
              guestDni: (rsv.guest as any)?.documentNumber ?? null,
              roomNumber: rsv.room?.roomNumber ?? null,
              checkInDate: rsv.checkInDate ?? null,
              checkOutDate: rsv.checkOutDate ?? null,
              numberOfGuests: rsv.numberOfGuests ?? null,
            };
          }
          retenciones = groupRetentionTotals(pmts ?? []);
        } catch { /* non-fatal — guest data is optional */ }
      } else if (factura.group_id && factura.group_payment_id) {
        // Group invoices carry no reserva_id, so the retención withheld by
        // the payer must be read from the room-level payments allocated
        // under this invoice's group payment (same { retencion } shape),
        // PLUS the group_payments row's own retention_detail — the portion
        // withheld against the Folio Maestro / group-charges balance itself
        // (a "__"-prefixed target, not a real room) has no payments.notes
        // row to live on and is recorded there instead.
        try {
          const [pmtRows, gpRows] = await Promise.all([
            db.execute(sql`SELECT notes FROM payments WHERE group_payment_id = ${factura.group_payment_id}`),
            db.execute(sql`SELECT retention_detail FROM group_payments WHERE id = ${factura.group_payment_id}`),
          ]);
          retenciones = groupRetentionTotals(pmtRows.rows as any[], (gpRows.rows[0] as any)?.retention_detail);
        } catch { /* non-fatal — retención display is optional */ }
      }

      const logoBuffer = await loadLogoBuffer((config as any).logoUrl);
      const sourceAmounts = parseStoredJson(factura.source_charge_amounts);
      let compositionGroupId = factura.group_id;
      if (!compositionGroupId) {
        compositionGroupId = await findLegacyInvoiceGroupId(Number(factura.id));
      }
      const hasSourceAmounts = sourceAmounts
        && typeof sourceAmounts === "object"
        && !Array.isArray(sourceAmounts)
        && Object.keys(sourceAmounts).length > 0;
      const groupComposition = compositionGroupId
        ? hasSourceAmounts
          ? await getGroupInvoiceComposition(
              compositionGroupId,
              sourceAmounts,
              getPersistedGroupInvoiceCompositionSources(factura.items),
            )
          : buildUnavailableGroupInvoiceComposition(factura.monto_total)
        : undefined;
      const pdfBuf = await generarFacturaPDF(factura, config, notaCreditoInfo, guestData, logoBuffer, retenciones, groupComposition);
      const pv = String(factura.punto_venta ?? 1).padStart(4, "0");
      const nro = String(factura.numero ?? 0).padStart(8, "0");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${tipo}_${pv}_${nro}.pdf"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // POST /api/billing/test-connection — prueba la conexión con ARCA (solo WSAA)
  app.post("/api/billing/test-connection", requireAuth, async (req, res) => {
    try {
      const config = await getBillingConfig();
      const ambiente = ((config as any).arcaAmbiente ?? "ficticio") as string;

      if (ambiente === "ficticio") {
        return res.status(400).json({ error: "Modo ficticio activo. Seleccionar homologación o producción." });
      }
      if (!config.arcaCert || !config.arcaKey) {
        return res.status(400).json({ error: "Faltan certificado y/o clave privada." });
      }

      const { getTokenAuth } = await import("./wsaaClient");
      const ta = await getTokenAuth(
        config.arcaCert,
        config.arcaKey,
        ambiente as "homologacion" | "produccion"
      );

      res.json({
        ok: true,
        ambiente,
        mensaje: `Conexión exitosa con ARCA (${ambiente}). Token obtenido correctamente.`,
        tokenPreview: ta.token.slice(0, 30) + "...",
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // POST /api/billing/invoices/:id/nota-credito
  app.post("/api/billing/invoices/:id/nota-credito", requireAuth, requireCreditNoteAccess, async (req, res) => {
    let creditLockClient: any = null;
    let creditLockKey: string | null = null;
    try {
      const id = parseInt(req.params.id);
      const row = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id}`);
      if (!row.rows.length) return res.status(404).json({ error: "Factura no encontrada" });
      let original = row.rows[0] as any;
      const eligibleCreditType=creditTypeForInvoice(original.tipo_comprobante);
      if(!eligibleCreditType)return res.status(400).json({error:'La Nota de Crédito fiscal debe asociarse a la factura fiscal original. Ningún comprobante no fiscal admite una NC fiscal.'});
      let legacyGroupId: string | null = null;
      if (!original.group_id && !original.reserva_id) {
        legacyGroupId = await findLegacyInvoiceGroupId(id);
        if (legacyGroupId) original = { ...original, group_id: legacyGroupId };
      }

      // Serialize every invoice/NC operation for a reservation or group across app
      // instances. Re-read after acquiring the lock so a second request sees
      // any NC emitted by the first one before validating its available amount.
      if (original.reserva_id || original.group_id) {
        creditLockClient = await pool.connect();
        creditLockKey = original.reserva_id
          ? `folio-invoice:${original.reserva_id}`
          : `group-invoice:${original.group_id}`;
        await creditLockClient.query("SELECT pg_advisory_lock(hashtext($1))", [creditLockKey]);
        const lockedRow = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id}`);
        if (!lockedRow.rows.length) return res.status(404).json({ error: "Factura no encontrada" });
        original = {
          ...(lockedRow.rows[0] as any),
          ...(legacyGroupId ? { group_id: legacyGroupId } : {}),
        };
      }

      if (original.estado === "anulada") {
        return res.status(400).json({ error: "La factura ya fue anulada completamente" });
      }

      // Note: we intentionally allow multiple NCs on the same invoice as long as the
      // remaining balance (monto_total - monto_acreditado) allows it. The old guard that
      // blocked any NC when nota_credito_id was set prevented legitimate partial-NC workflows
      // (e.g., two separate partial credits weeks apart for the same invoice).

      if(req.body.closedReservationCorrection){
        if(req.body.paymentIdsToVoid?.length||req.body.folioMovementIdsToVoid?.length)correctionError("La corrección de una reserva cerrada conserva sus cobros.",400);
        if(String(req.body.motivo||"").trim().length<3||String(req.body.motivo||"").length>1000)correctionError("Ingresá un motivo de entre 3 y 1000 caracteres.",400);
        const proof=await loadClosedCorrection(String(req.body.closedReservationCorrection),id) as ReturnType<typeof closedCorrectionProof>;
        if(!["credit","pending_credit"].includes(proof.stage))correctionError("La factura ya tiene una corrección. Actualizá la reserva.");
        const selected=req.body.items;
        if(!Array.isArray(selected)||selected.length!==proof.sourceIds.length||new Set(selected.map((i:any)=>i.sourceId)).size!==proof.sourceIds.length||proof.sourceIds.some(source=>!selected.some((i:any)=>i.sourceId===source&&Math.round(Number(i.amount)*100)===Math.round(Number(proof.sourceAmounts[source])*100))))correctionError("Este circuito requiere una NC total con todos los conceptos originales.",400);
      }
      const { motivo, items, monto, paymentIdsToVoid, folioMovementIdsToVoid } = req.body;
      const tipoNC = eligibleCreditType;
      const user = (req as any).user;

      const montoTotal = parseFloat(original.monto_total);
      const montoYaAcreditado = parseFloat(original.monto_acreditado || "0");
      const saldoPendiente = montoTotal - montoYaAcreditado;

      if (!Number.isFinite(montoTotal) || montoTotal <= 0.009) {
        return res.status(400).json({ error: "No se puede emitir una Nota de Crédito sobre un comprobante sin importe" });
      }
      // Guard: invoice already fully credited
      if (montoYaAcreditado >= montoTotal - 0.009) {
        return res.status(400).json({ error: "La factura ya fue acreditada en su totalidad" });
      }
      if (!String(motivo || "").trim()) {
        return res.status(400).json({ error: "El motivo de la Nota de Crédito es obligatorio" });
      }
      // Una NC fiscal corrige el cargo, no el pago. Rechazamos explícitamente el
      // contrato anterior para que ninguna llamada residual anule un cobro.
      if (original.reserva_id && Array.isArray(paymentIdsToVoid) && paymentIdsToVoid.length > 0) {
        return res.status(400).json({ error: "La Nota de Crédito no anula pagos. Registrá la devolución o anulación en una operación separada." });
      }

      // A reservation can have only one unresolved fiscal correction at a time.
      // Retrying the action resumes that same NC (and its original number) rather
      // than sending another authorization request to ARCA.
      if (original.reserva_id) {
        const pendingResult = await db.execute(sql`
          SELECT *
          FROM sales_invoices
          WHERE nota_credito_id = ${id}
            AND reserva_id = ${String(original.reserva_id)}
            AND tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
            AND reconciliation_status = 'pendiente'
          ORDER BY id DESC
          LIMIT 1
        `);
        const pendingNc = pendingResult.rows[0] as any;
        if (pendingNc) {
          try {
            const reconciled = await resumeReservationCreditNote(original, pendingNc, user);
            return res.status(200).json({
              ...reconciled,
              reconciliationRecovered: true,
            });
          } catch (error: any) {
            const message = String(error?.message || "No se pudo completar la conciliación de la NC pendiente");
            await db.execute(sql`
              UPDATE sales_invoices
              SET reconciliation_error = ${message},
                  reconciliation_updated_at = now()
              WHERE id = ${Number(pendingNc.id)}
            `).catch(() => undefined);
            return res.status(409).json({
              error: message,
              reconciliation_error: message,
              reconciliationError: message,
              pendingCreditNoteId: Number(pendingNc.id),
              reconciliationStatus: "pendiente",
            });
          }
        }
      }

      if(original.group_id && !original.reserva_id){
        const pendingGroup=await db.execute(sql`SELECT id FROM sales_invoices WHERE nota_credito_id=${id} AND group_id=${String(original.group_id)} AND tipo_comprobante IN ('NCA','NCB','NCC','NCT','NCM','NCMB') AND reconciliation_status='pendiente' ORDER BY id LIMIT 1`);
        if(pendingGroup.rows.length)return res.status(409).json({error:"Hay una Nota de Crédito del grupo pendiente. Usá Reintentar y conciliar en Facturación; no emitas otra NC.",pendingCreditNoteId:Number((pendingGroup.rows[0] as any).id),reconciliationStatus:"pendiente"});
      }

      let sourceChargeAmounts: Record<string, number> = {};
      let sourceItemById = new Map<string, any>();
      let ncItems: any[] = [];
      let montoNC = 0;
      let esParcial = false;

      // Every current group invoice carries exact service-source amounts,
      // regardless of whether it is direct or linked to a group payment.
      // Historical payment-linked rows without a source map retain the generic
      // monetary NC path because their source allocation cannot be reconstructed.
      const isMappedGroupInvoice = Boolean(original.group_id && original.source_charge_amounts);
      if (!original.reserva_id && !isMappedGroupInvoice) {
        // Keep the existing generic NC behavior for Restaurant, SPA and Events.
        // Reservation invoices use the stricter per-charge contract below.
        const montoParcial = monto !== undefined && monto !== null ? parseFloat(monto) : undefined;
        if (montoParcial !== undefined && (!Number.isFinite(montoParcial) || montoParcial <= 0 || montoParcial > saldoPendiente + 0.009)) {
          return res.status(400).json({ error: "El importe de la Nota de Crédito no es válido" });
        }
        montoNC = montoParcial ?? saldoPendiente;
        esParcial = montoNC < saldoPendiente - 0.009;
        const originalItems = Array.isArray(original.items) ? original.items : [];
        ncItems = esParcial
          ? [{
              descripcion: `Anulación parcial de comprobante ${original.tipo_comprobante} ${String(original.punto_venta).padStart(4, "0")}-${String(original.numero).padStart(8, "0")}${motivo ? ` — ${motivo}` : ""}`,
              cantidad: 1, precioUnitario: montoNC, alicuotaIva: "no_gravado",
              subtotalNeto: 0, subtotal: montoNC,
            }]
          : originalItems;
      } else {
      const parseJson = (value: unknown): any => {
        if (typeof value !== "string") return value;
        try { return JSON.parse(value); } catch { return null; }
      };
      const explicitSourceAmounts = parseJson(original.source_charge_amounts);
      if (!explicitSourceAmounts || typeof explicitSourceAmounts !== "object" || Array.isArray(explicitSourceAmounts)) {
        return res.status(409).json({
          error: "Esta factura histórica no tiene un detalle explícito por cargo. No se puede emitir una NC automática desde el Folio.",
        });
      }
      const sourceAmounts = parseInvoiceSourceAmounts({ ...original, monto_acreditado: "0" });
      const sourceIds = parseJson(original.source_charge_ids);
      const normalizedSourceIds = Array.isArray(sourceIds) ? sourceIds.map(String) : [];
      const originalItems = parseJson(original.items);
      if ((!original.reserva_id && !isMappedGroupInvoice) || Object.keys(sourceAmounts).length === 0 || !Array.isArray(originalItems)) {
        return res.status(409).json({
          error: "Esta factura histórica no tiene una relación segura con sus cargos. No se puede emitir una NC desde el Folio sin revisar el vínculo original.",
        });
      }

      const priorCreditsResult = await db.execute(sql`
        SELECT source_charge_amounts, monto_total
        FROM sales_invoices
        WHERE nota_credito_id = ${original.id}
          AND tipo_comprobante IN ('NCA', 'NCB', 'NCC', 'NCT', 'NCM', 'NCMB')
          AND estado IN ('emitida','parcial','anulada')
          AND (reconciliation_status IS NULL OR reconciliation_status='conciliada')
      `);
      const creditedBySource: Record<string, number> = {};
      let creditedWithNoSourceMap = 0;
      for (const priorCredit of priorCreditsResult.rows as any[]) {
        const priorMap = parseJson(priorCredit.source_charge_amounts);
        if (!priorMap || typeof priorMap !== "object" || Array.isArray(priorMap)) {
          creditedWithNoSourceMap += parseFloat(String(priorCredit.monto_total || 0)) || 0;
          continue;
        }
        for (const [sourceId, value] of Object.entries(priorMap)) {
          creditedBySource[sourceId] = (creditedBySource[sourceId] || 0) + (parseFloat(String(value)) || 0);
        }
      }
      if (creditedWithNoSourceMap > 0.009) {
        return res.status(409).json({
          error: "La factura tiene Notas de Crédito anteriores sin detalle por cargo. No se puede calcular un nuevo ajuste de Folio con seguridad.",
        });
      }
      const totalMappedCredits = Object.values(creditedBySource).reduce((total, amount) => total + amount, 0);
      if (Math.abs(totalMappedCredits - montoYaAcreditado) > 0.01) {
        return res.status(409).json({
          error: "El detalle por cargo de las Notas de Crédito no coincide con el total acreditado. Revisá el historial antes de continuar.",
        });
      }

      // Legacy billing screens can still request a *total* NC without sending
      // per-charge rows. It is safe only when crediting every remaining source;
      // a partial NC must be created from the Folio, where the user selects the
      // exact concept being corrected.
      const rawRequestedItems = Array.isArray(items)
        ? items
        : monto === undefined || monto === null
          ? Object.entries(sourceAmounts)
              .filter(([, amount]) => (parseFloat(String(amount)) || 0) > 0)
              .map(([sourceId, amount]) => ({
                sourceId,
                amount: Math.max(0, (parseFloat(String(amount)) || 0) - (creditedBySource[sourceId] || 0)),
              }))
          : [];
      const requestedBySource = new Map<string, number>();
      for (const item of rawRequestedItems) {
        const sourceId = typeof item?.sourceId === "string" ? item.sourceId.trim() : "";
        const amount = parseFloat(String(item?.amount ?? item?.subtotal ?? 0));
        if (!sourceId || !Number.isFinite(amount) || amount <= 0) {
          return res.status(400).json({ error: "Seleccioná conceptos válidos y un importe mayor a cero para la NC" });
        }
        if (requestedBySource.has(sourceId)) {
          return res.status(400).json({ error: "Cada cargo sólo puede incluirse una vez en la misma Nota de Crédito" });
        }
        requestedBySource.set(sourceId, amount);
      }
      if (requestedBySource.size === 0) {
        return res.status(400).json({ error: "Seleccioná al menos un concepto de la factura original" });
      }

      sourceItemById = new Map<string, any>();
      if (originalItems.length === 1 && originalItems[0]) {
        // "Sin desglose" intentionally keeps one visible fiscal line while
        // source_charge_amounts retains every exact folio source. Reuse that
        // line's tax treatment for each source selected in a later NC.
        for (const sourceId of normalizedSourceIds) sourceItemById.set(sourceId, originalItems[0]);
      } else {
        for (const [index, sourceId] of normalizedSourceIds.entries()) {
          if (!sourceItemById.has(sourceId) && originalItems[index]) sourceItemById.set(sourceId, originalItems[index]);
        }
      }

      sourceChargeAmounts = {};
      ncItems = [];
      montoNC = 0;
      for (const [sourceId, requestedAmount] of requestedBySource.entries()) {
        const originalAmount = sourceAmounts[sourceId];
        const available = (originalAmount ?? 0) - (creditedBySource[sourceId] || 0);
        const originalItem = sourceItemById.get(sourceId);
        if (!Number.isFinite(originalAmount) || available <= 0.009 || requestedAmount > available + 0.009) {
          return res.status(400).json({ error: `El importe solicitado para el cargo seleccionado supera el saldo acreditable (${sourceId}).` });
        }
        if (!originalItem) {
          return res.status(409).json({ error: "No se pudo conservar el concepto fiscal original para uno de los cargos seleccionados." });
        }
        const alicuotaIva = ["21", "10.5", "exento", "no_gravado"].includes(String(originalItem.alicuotaIva))
          ? originalItem.alicuotaIva
          : "no_gravado";
        const divisor = alicuotaIva === "21" ? 1.21 : alicuotaIva === "10.5" ? 1.105 : 1;
        const amount = Number(requestedAmount.toFixed(2));
        sourceChargeAmounts[sourceId] = amount;
        montoNC += amount;
        ncItems.push({
          descripcion: originalItem.descripcion || `Ajuste de ${sourceId}`,
          cantidad: 1,
          precioUnitario: amount,
          alicuotaIva,
          subtotalNeto: Number((amount / divisor).toFixed(2)),
          subtotal: amount,
        });
      }
      if (monto !== undefined && Math.abs((parseFloat(String(monto)) || 0) - montoNC) > 0.01) {
        return res.status(400).json({ error: "El total de la NC no coincide con los conceptos seleccionados" });
      }
      const savedTourismVat = tourismVatFromInvoice(original);
      if (original.tipo_comprobante === 'FT' && savedTourismVat) {
        const creditVat = tourismCreditSnapshot(savedTourismVat, creditedBySource, sourceChargeAmounts);
        ncItems[0] = { ...ncItems[0], tourismVat: creditVat };
      }
      if (montoNC > saldoPendiente + 0.009) {
        return res.status(400).json({ error: `El monto a acreditar ($${montoNC.toFixed(2)}) supera el saldo pendiente de la factura ($${saldoPendiente.toFixed(2)})` });
      }
      esParcial = montoNC < saldoPendiente - 0.009;
      }

      const originalCompositionSources = getPersistedGroupInvoiceCompositionSources(original.items);
      const selectedCompositionIds = new Set(Object.keys(sourceChargeAmounts));
      const persistedNcItems = isMappedGroupInvoice
        ? attachGroupInvoiceCompositionSources(
            ncItems,
            originalCompositionSources.filter((source) => selectedCompositionIds.has(source.id)),
          )
        : ncItems;
      const nc = await emitirFactura({
        tipoComprobante: tipoNC as any,
        cliente: {
          razonSocial: original.cliente_razon_social,
          cuit: original.cliente_cuit,
          dni: original.cliente_dni,
          documentType: original.cliente_document_type,
          condicionIva: original.cliente_condicion_iva,
          domicilio: original.cliente_domicilio,
        },
        items: persistedNcItems,
        facturaOriginalId: original.id,
        comprobanteAsociado: buildComprobanteAsociado(original),
        operador: user?.fullName || user?.username,
        puntoVentaOverride: original.punto_venta,
        reservaId: original.reserva_id || undefined,
        groupId: original.group_id || undefined,
        folioId: original.folio_id || undefined,
        cashFormaPago: original.cash_forma_pago,
        sourceChargeIds: original.reserva_id || isMappedGroupInvoice ? Object.keys(sourceChargeAmounts) : undefined,
        sourceChargeAmounts: original.reserva_id || isMappedGroupInvoice ? sourceChargeAmounts : undefined,
        recoverableCreditNote: Boolean(original.reserva_id),
      } as NewInvoiceData);

      // El cargo original nunca se modifica: se registra una corrección negativa
      // trazable por cada concepto de la NC. Esto permite ver el importe original,
      // el ajuste fiscal y el importe vigente en el Folio.
      // A reservation NC is stored before ARCA authorization, then these local
      // writes succeed or fail as one recoverable reconciliation.
      if (original.reserva_id) {
        try {
          const reconciled = await reconcileReservationCreditNote(original, nc, user);
          return res.status(201).json(reconciled);
        } catch (error: any) {
          const message = String(error?.message || "No se pudo conciliar la NC con el Folio");
          await db.execute(sql`
            UPDATE sales_invoices
            SET reconciliation_error = ${message},
                reconciliation_updated_at = now()
            WHERE id = ${Number((nc as any).id)}
          `).catch(() => undefined);
          return res.status(409).json({
            error: message,
            reconciliation_error: message,
            reconciliationError: message,
            pendingCreditNoteId: Number((nc as any).id),
            reconciliationStatus: "pendiente",
          });
        }
      }

      const nuevoAcreditado = Math.min(montoTotal, montoYaAcreditado + montoNC);
      const nuevoEstado = nuevoAcreditado >= montoTotal - 0.009 ? "anulada" : "parcial";
      await db.transaction(async (tx) => {
        if (original.group_id) {
          await ensureGroupFiscalCashInformation(tx, {
            id: Number(nc.id),
            groupId: String(original.group_id),
            tipoComprobante: nc.tipoComprobante,
            puntoVenta: nc.puntoVenta,
            numero: nc.numero,
            montoTotal: nc.montoTotal,
            clienteRazonSocial: original.cliente_razon_social,
            originalReference: `${original.tipo_comprobante} ${String(original.punto_venta).padStart(4, "0")}-${String(original.numero).padStart(8, "0")}`,
          }, user?.fullName || user?.username);
        }
        await tx.execute(sql`
          UPDATE sales_invoices
            SET nota_credito_id = ${nc.id},
                monto_acreditado = ${nuevoAcreditado.toFixed(2)},
                estado = ${nuevoEstado}
          WHERE id = ${id}
        `);
        if (original.group_id) await tx.execute(sql`UPDATE sales_invoices SET reconciliation_status='conciliada',reconciliation_error=NULL,reconciliation_updated_at=NOW() WHERE id=${nc.id}`);
      });

      if (original.group_id) Object.assign(nc,{reconciliationStatus:'conciliada',reconciliation_status:'conciliada'});

      // A reservation NC changes the fiscal amount and Folio balance only. It
      // must not create a cash outflow while its payments remain active.
      // Non-reservation NCs are informative-only in Caja: emitting a NC never
      // moves cash by itself (any real refund is its own separate movement,
      // e.g. payment_void below) — it just needs to be visible for control.
      // Group NCs were recorded transactionally above in Reception. Only
      // other non-reservation modules use their POS area here.
      if (!original.reserva_id && !original.group_id) {
        try {
          const pvRow = await db.execute(sql`SELECT area FROM pos_configs WHERE numero = ${nc.puntoVenta} AND activo = true LIMIT 1`);
          const pvArea = (pvRow.rows[0] as any)?.area || (original.group_id ? "recepcion" : "restaurant");
          const totalNC = parseFloat(String((nc as any).montoTotal || "0"));
          if (totalNC > 0 && !isEventCashArea(pvArea)) {
            const nroOriginal = `${original.tipo_comprobante}-${String(original.numero).padStart(8, "0")}`;
            const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
            await storage.registerCashMovement(
              pvArea, "nota_credito", String(nc.id),
              `${nroNC} s/${nroOriginal}${motivo ? ` — ${motivo}` : ""}`,
              "nc", String(totalNC.toFixed(2)), "informational",
              user?.fullName || user?.username, nc.tipoComprobante
            );
          }
        } catch (cashErr) {
          console.error("[NC] Error registrando movimiento de caja:", cashErr);
        }
      }

      // A credit note deliberately leaves all payments untouched. Any return of
      // funds or cancellation of a payment is a separate, explicit operation.
      const voidedPaymentIds: number[] = [];

      // Write void movement to restaurant_order folio when the NC reverses a restaurant invoice
      if (original.restaurant_order_id) {
        try {
          const operador = user?.fullName || user?.username || "sistema";
          const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
          const voidDesc = `Anulación — ${nroNC}${motivo ? ` — ${motivo}` : ""}`;
          const folioRow = await db.execute(sql`
            SELECT id FROM folios
            WHERE entity_type = 'restaurant_order' AND entity_id = ${String(original.restaurant_order_id)}
            LIMIT 1
          `);
          const folioRec = (folioRow.rows?.[0] as any);
          if (folioRec) {
            await storage.addFolioAdjustment(
              folioRec.id, "void", parseFloat(String((nc as any).montoTotal || montoNC)),
              voidDesc, operador, undefined, voidDesc
            );
          }
        } catch (e) {
          console.error("[nc-void-restaurant] folio void adjustment:", e);
        }
      }

      // Write void movement to spa_account folio when the NC reverses a SPA invoice
      if (!original.restaurant_order_id && !original.reserva_id) {
        try {
          const operador = user?.fullName || user?.username || "sistema";
          const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
          const voidDesc = `Anulación — ${nroNC}${motivo ? ` — ${motivo}` : ""}`;
          const spaRow = await db.execute(sql`
            SELECT id FROM spa_accounts WHERE invoice_id = ${original.id} LIMIT 1
          `);
          const spaAccountId = (spaRow.rows?.[0] as any)?.id;
          if (spaAccountId) {
            const folioRow = await db.execute(sql`
              SELECT id FROM folios
              WHERE entity_type = 'spa_account' AND entity_id = ${String(spaAccountId)}
              LIMIT 1
            `);
            const folioRec = (folioRow.rows?.[0] as any);
            if (folioRec) {
              await storage.addFolioAdjustment(
                folioRec.id, "void", parseFloat(String((nc as any).montoTotal || montoNC)),
                voidDesc, operador, undefined, voidDesc
              );
            }
          }
        } catch (e) {
          console.error("[nc-void-spa] folio void adjustment:", e);
        }
      }

      // Write void movement to event folio when the NC reverses an Event invoice
      if (!original.restaurant_order_id && !original.reserva_id) {
        try {
          const operador = user?.fullName || user?.username || "sistema";
          const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
          const voidDesc = `Anulación — ${nroNC}${motivo ? ` — ${motivo}` : ""}`;
          const eventRow = await db.execute(sql`
            SELECT id FROM events WHERE invoice_id = ${original.id} LIMIT 1
          `);
          const eventId = (eventRow.rows?.[0] as any)?.id;
          if (eventId) {
            const folioRow = await db.execute(sql`
              SELECT id FROM folios
              WHERE entity_type = 'event' AND entity_id = ${String(eventId)}
              LIMIT 1
            `);
            const folioRec = (folioRow.rows?.[0] as any);
            if (folioRec) {
              await storage.addFolioAdjustment(
                folioRec.id, "void", parseFloat(String((nc as any).montoTotal || montoNC)),
                voidDesc, operador, undefined, voidDesc
              );
            }
          }
        } catch (e) {
          console.error("[nc-void-event] folio void adjustment:", e);
        }
      }

      // Void selected folio payment movements (restaurant, SPA, or event) to restore the folio balance
      const voidedFolioMovementIds: string[] = [];
      if (Array.isArray(folioMovementIdsToVoid) && folioMovementIdsToVoid.length > 0) {
        try {
          const operador = user?.fullName || user?.username || "sistema";
          const nroNC = `${nc.tipoComprobante}-${String(nc.numero).padStart(8, "0")}`;
          const voidMotivo = `Nota de Crédito ${nroNC}${motivo ? ` — ${motivo}` : ""}`;

          // Resolve the folio for the entity type linked to this invoice
          let targetFolio: any = null;
          let cashArea: string = "restaurant";

          if (original.restaurant_order_id) {
            // Restaurant order folio
            const row = await db.execute(sql`
              SELECT id FROM folios
              WHERE entity_type = 'restaurant_order' AND entity_id = ${String(original.restaurant_order_id)}
              LIMIT 1
            `);
            targetFolio = row.rows?.[0] ?? null;
            cashArea = "restaurant";
          } else {
            // Try SPA account folio
            const spaRow = await db.execute(sql`
              SELECT id FROM spa_accounts WHERE invoice_id = ${original.id} LIMIT 1
            `);
            const spaAccountId = (spaRow.rows?.[0] as any)?.id;
            if (spaAccountId) {
              const folioRow = await db.execute(sql`
                SELECT id FROM folios
                WHERE entity_type = 'spa_account' AND entity_id = ${String(spaAccountId)}
                LIMIT 1
              `);
              targetFolio = folioRow.rows?.[0] ?? null;
              cashArea = "spa";
            }

            // Try event folio if SPA not found
            if (!targetFolio) {
              const eventRow = await db.execute(sql`
                SELECT id FROM events WHERE invoice_id = ${original.id} LIMIT 1
              `);
              const eventId = (eventRow.rows?.[0] as any)?.id;
              if (eventId) {
                const folioRow = await db.execute(sql`
                  SELECT id FROM folios
                  WHERE entity_type = 'event' AND entity_id = ${String(eventId)}
                  LIMIT 1
                `);
                targetFolio = folioRow.rows?.[0] ?? null;
                cashArea = "event";
              }
            }
          }

          if (targetFolio) {
            const validMovementIds = (folioMovementIdsToVoid as any[]).filter((id: any) =>
              typeof id === "string" && id.trim()
            );

            for (const movId of validMovementIds) {
              try {
                // Fetch the movement and verify ownership + type
                const movRow = await db.execute(sql`
                  SELECT * FROM folio_movements
                  WHERE id = ${movId} AND folio_id = ${targetFolio.id} AND type = 'payment'
                  LIMIT 1
                `);
                const mov = (movRow.rows?.[0] as any);
                if (!mov) {
                  console.warn(`[nc-void-folio-payment] movement ${movId} not found in ${cashArea} folio — skipped`);
                  continue;
                }

                // Skip if already voided
                const alreadyVoided = await db.execute(sql`
                  SELECT 1 FROM folio_movements
                  WHERE voided_movement_id = ${movId} AND type = 'void'
                  LIMIT 1
                `);
                if (alreadyVoided.rows.length > 0) {
                  console.warn(`[nc-void-folio-payment] movement ${movId} already voided — skipped`);
                  continue;
                }

                const methodLabel: Record<string, string> = {
                  efectivo: "Efectivo", tarjeta_debito: "Tarj. Débito", tarjeta_credito: "Tarj. Crédito",
                  transferencia: "Transferencia", mercadopago: "MercadoPago", cuenta_corriente: "Cta. Corriente",
                  gift_voucher: "Voucher Regalo", consumo_interno: "Consumo Interno",
                };
                const payLabel = methodLabel[mov.payment_method] || mov.payment_method || "Pago";

                // Insert void folio movement
                await db.insert(folioMovements).values({
                  folioId: targetFolio.id,
                  type: "void",
                  amount: String(mov.amount),
                  description: `Anulación ${payLabel} — ${voidMotivo}`,
                  sourceType: "nc_void",
                  sourceId: String(nc.id),
                  paymentMethod: mov.payment_method,
                  voidedMovementId: movId,
                  voidReason: voidMotivo,
                  registeredBy: operador,
                });
                voidedFolioMovementIds.push(movId);

                // Cash reversal for the voided payment
                try {
                  if (cashArea !== "event" && !isEventCashArea(cashArea)) await storage.registerCashMovement(
                    cashArea, "payment_void", movId,
                    `Anulación pago ${cashArea} ${payLabel} — ${nroNC}`,
                    mov.payment_method, String(mov.amount), "expense", operador
                  );
                } catch (cashErr) {
                  console.error(`[nc-void-folio-payment] cash reversal (${cashArea}):`, cashErr);
                }
              } catch (e) {
                console.error(`[nc-void-folio-payment] failed for movement ${movId}:`, e);
              }
            }
          }
        } catch (e) {
          console.error("[nc-void-folio-payment] outer:", e);
        }
      }

      // Propagate NC reference to any group_payments linked to this original invoice.
      // The invoice_ref column stores JSON with an "id" field equal to the sales_invoice id.
      // This is server-side and non-fatal: if it fails the NC itself is already emitted.
      try {
        await db.execute(sql`
          UPDATE group_payments
          SET invoice_nc_ref = ${JSON.stringify(nc)}
          WHERE invoice_ref IS NOT NULL
            AND invoice_ref::jsonb->>'id' = ${String(id)}
            AND invoice_nc_ref IS NULL
        `);
      } catch (propagateErr) {
        console.error("[NC] Failed to propagate invoice_nc_ref to group_payments:", propagateErr);
      }

      res.status(201).json({ ...nc, voidedPaymentIds, voidedFolioMovementIds });
    } catch (e: any) {
      res.status(e.statusCode || 500).json({ error: e.message });
    } finally {
      if (creditLockClient && creditLockKey) {
        await creditLockClient.query("SELECT pg_advisory_unlock(hashtext($1))", [creditLockKey]).catch(() => undefined);
        creditLockClient.release();
      }
    }
  });

  // POST /api/billing/invoices/:id/nota-debito
  app.post("/api/billing/invoices/:id/nota-debito", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const row = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id}`);
      if (!row.rows.length) return res.status(404).json({ error: "Factura no encontrada" });
      const original = row.rows[0] as any;

      // Reservation debit notes reverse an active credit note. They restore the
      // original invoice's fiscal allocation; they are not a new operational
      // charge and do not collect cash by themselves.
      if (["NCA", "NCB", "NCC", "NCT", "NCM", "NCMB"].includes(original.tipo_comprobante) && original.reserva_id) {
        const { motivo, monto } = req.body;
        const requestedAmount = parseFloat(String(monto || "0"));
        if (!String(motivo || "").trim()) {
          return res.status(400).json({ error: "El motivo de la Nota de Débito es obligatorio" });
        }

        try {
          const result = await withReservationInvoiceLock(String(original.reserva_id), async () => {
          const lockedNcResult = await db.execute(sql`SELECT * FROM sales_invoices WHERE id = ${id} LIMIT 1`);
          const nc = lockedNcResult.rows[0] as any;
          if (!nc || !["NCA", "NCB", "NCC", "NCT", "NCM", "NCMB"].includes(nc.tipo_comprobante)) {
            throw new Error("La Nota de Crédito seleccionada ya no está disponible");
          }
          if (nc.reconciliation_status && nc.reconciliation_status !== "conciliada") {
            throw new Error("La Nota de Crédito todavía no está conciliada con el Folio");
          }
          if (isDebitAnnulmentCredit(nc)) return restoreAnnulledDebitCredit(nc, req.body, req);

          const sourceInvoiceResult = await db.execute(sql`
            SELECT * FROM sales_invoices WHERE id = ${Number(nc.nota_credito_id)} LIMIT 1
          `);
          const sourceInvoice = sourceInvoiceResult.rows[0] as any;
          if (!sourceInvoice || String(sourceInvoice.reserva_id) !== String(nc.reserva_id)) {
            throw new Error("No se encontró la factura original vinculada a la Nota de Crédito");
          }

          const parseJson = (value: unknown): any => {
            if (typeof value !== "string") return value;
            try { return JSON.parse(value); } catch { return null; }
          };
          const reconcileDebitNote = async (nd: any) => {
            if (nd.reconciliation_status === "conciliada") {
              return { ...nd, reversedCreditNoteId: nc.id, originalInvoiceId: sourceInvoice.id };
            }
            const debitAmount = parseFloat(String(nd.monto_total ?? nd.montoTotal ?? 0));
            const ncTotal = parseFloat(String(nc.monto_total || 0));
            const ncAlreadyReversed = parseFloat(String(nc.monto_acreditado || 0));
            const newNcReversed = Math.min(ncTotal, ncAlreadyReversed + debitAmount);
            const originalTotal = parseFloat(String(sourceInvoice.monto_total || 0));
            const originalCredited = parseFloat(String(sourceInvoice.monto_acreditado || 0));
            const newOriginalCredited = Math.max(0, originalCredited - debitAmount);
            await db.transaction(async tx => {
              await reclaimReservationCredit(tx,sourceInvoice,nd);
              await tx.execute(sql`
                UPDATE sales_invoices
                SET monto_acreditado = ${newNcReversed.toFixed(2)},
                    estado = ${newNcReversed >= ncTotal - 0.009 ? "anulada" : "parcial"}
                WHERE id = ${nc.id}
              `);
              await tx.execute(sql`
                UPDATE sales_invoices
                SET monto_acreditado = ${newOriginalCredited.toFixed(2)},
                    estado = ${newOriginalCredited <= 0.009 ? "emitida" : newOriginalCredited >= originalTotal - 0.009 ? "anulada" : "parcial"}
                WHERE id = ${sourceInvoice.id}
              `);
              await tx.execute(sql`
                UPDATE sales_invoices
                SET reconciliation_status = 'conciliada',
                    reconciliation_error = NULL,
                    reconciliation_updated_at = now()
                WHERE id = ${Number(nd.id)}
              `);
            });
            // Informativo en Caja de Recepción para control — igual que la NC
            // que revierte, esta ND de reserva solo ajusta el Folio, no cobra.
            try {
              if (debitAmount > 0) {
                const nroND = `${nd.tipo_comprobante ?? nd.tipoComprobante}-${String(nd.numero).padStart(8, "0")}`;
                const nroOriginal = `${sourceInvoice.tipo_comprobante}-${String(sourceInvoice.numero).padStart(8, "0")}`;
                const reqUser = (req as any).user;
                await storage.registerCashMovement(
                  "recepcion", "nota_debito", String(nd.id),
                  `${nroND} s/${nroOriginal}`,
                  "nd", String(debitAmount.toFixed(2)), "informational",
                  reqUser?.fullName || reqUser?.username,
                );
              }
            } catch (cashErr) {
              console.error("[ND reserva] Error registrando movimiento de caja:", cashErr);
            }
            return {
              ...nd,
              reconciliation_status: "conciliada",
              reversedCreditNoteId: nc.id,
              originalInvoiceId: sourceInvoice.id,
            };
          };

          const pendingDebitResult = await db.execute(sql`
            SELECT *
            FROM sales_invoices
            WHERE nota_credito_id = ${id}
              AND tipo_comprobante IN ('NDA', 'NDB', 'NDC', 'NDT', 'NDM', 'NDMB')
              AND reconciliation_status = 'pendiente'
            ORDER BY id DESC
            LIMIT 1
          `);
          const pendingDebit = pendingDebitResult.rows[0] as any;
          if (pendingDebit) {
            let authorizedDebit = pendingDebit;
            if (pendingDebit.estado === "autorizacion_pendiente") {
              authorizedDebit = await emitirFactura({
                tipoComprobante: pendingDebit.tipo_comprobante,
                cliente: {
                  razonSocial: pendingDebit.cliente_razon_social,
                  cuit: pendingDebit.cliente_cuit,
                  dni: pendingDebit.cliente_dni,
                  documentType: pendingDebit.cliente_document_type,
                  condicionIva: pendingDebit.cliente_condicion_iva,
                  domicilio: pendingDebit.cliente_domicilio,
                },
                items: parseJson(pendingDebit.items),
                reservaId: pendingDebit.reserva_id,
                facturaOriginalId: nc.id,
                comprobanteAsociado: buildComprobanteAsociado(nc),
                operador: pendingDebit.operador,
                puntoVentaOverride: pendingDebit.punto_venta,
                cashFormaPago: pendingDebit.cash_forma_pago,
                sourceChargeIds: parseJson(pendingDebit.source_charge_ids),
                sourceChargeAmounts: parseJson(pendingDebit.source_charge_amounts),
                observaciones: pendingDebit.observaciones,
                recoverableDebitNote: true,
                recoveryInvoiceId: Number(pendingDebit.id),
              } as NewInvoiceData);
            }
            return reconcileDebitNote(authorizedDebit);
          }

          const priorDebitResult = await db.execute(sql`
            SELECT source_charge_amounts, monto_total
            FROM sales_invoices
            WHERE nota_credito_id = ${id}
              AND tipo_comprobante IN ('NDA', 'NDB', 'NDC', 'NDT', 'NDM', 'NDMB')
              AND estado <> 'anulada'
          `);
          const creditedBySource = parseJson(nc.source_charge_amounts);
          if (!creditedBySource || typeof creditedBySource !== "object" || Array.isArray(creditedBySource)) {
            throw new Error("La Nota de Crédito no tiene un detalle seguro por cargo y no puede revertirse automáticamente");
          }
          const reversedBySource: Record<string, number> = {};
          for (const debit of priorDebitResult.rows as any[]) {
            const debitMap = parseJson(debit.source_charge_amounts);
            if (!debitMap || typeof debitMap !== "object" || Array.isArray(debitMap)) {
              throw new Error("Una Nota de Débito anterior no tiene detalle por cargo. Revisá el historial antes de continuar");
            }
            for (const [sourceId, value] of Object.entries(debitMap)) {
              reversedBySource[sourceId] = (reversedBySource[sourceId] || 0) + (parseFloat(String(value)) || 0);
            }
          }

          const sourceChargeAmounts = allocateDebitReversalBySource(
            creditedBySource as Record<string, number>,
            reversedBySource,
            requestedAmount,
          );
          const sourceIds = Object.keys(sourceChargeAmounts);
          const ncSourceIds = parseJson(nc.source_charge_ids);
          const ncItems = parseJson(nc.items);
          if (!Array.isArray(ncSourceIds) || !Array.isArray(ncItems)) {
            throw new Error("La Nota de Crédito no conserva sus conceptos fiscales originales");
          }
          const normalizedNcSourceIds = ncSourceIds.map(String);
          const ndItems = sourceIds.map(sourceId => {
            const index = normalizedNcSourceIds.indexOf(sourceId);
            const sourceItem = ncItems[index] || (ncItems.length === 1 ? ncItems[0] : null);
            if (!sourceItem) throw new Error("No se pudo reconstruir un concepto fiscal de la Nota de Crédito");
            const amount = sourceChargeAmounts[sourceId];
            const alicuotaIva = ["21", "10.5", "exento", "no_gravado"].includes(String(sourceItem.alicuotaIva))
              ? sourceItem.alicuotaIva
              : "no_gravado";
            const divisor = alicuotaIva === "21" ? 1.21 : alicuotaIva === "10.5" ? 1.105 : 1;
            return {
              descripcion: `${sourceItem.descripcion || `Reversión ${sourceId}`} — ${String(motivo).trim()}`,
              cantidad: 1,
              precioUnitario: amount,
              alicuotaIva,
              subtotalNeto: Number((amount / divisor).toFixed(2)),
              subtotal: amount,
            };
          });
          const sourceType = String(sourceInvoice.tipo_comprobante);
          const tipoND =
            sourceType === "FA" ? "NDA" :
            sourceType === "FT" ? "NDT" :
            sourceType === "FM" ? "NDM" :
            sourceType === "FMB" ? "NDMB" :
            sourceType === "FC" ? "NDC" : "NDB";
          const user = (req as any).user;
          const nd = await emitirFactura({
            tipoComprobante: tipoND as any,
            cliente: {
              razonSocial: sourceInvoice.cliente_razon_social,
              cuit: sourceInvoice.cliente_cuit,
              dni: sourceInvoice.cliente_dni,
              documentType: sourceInvoice.cliente_document_type,
              condicionIva: sourceInvoice.cliente_condicion_iva,
              domicilio: sourceInvoice.cliente_domicilio,
            },
            items: ndItems,
            reservaId: sourceInvoice.reserva_id,
            facturaOriginalId: nc.id,
            comprobanteAsociado: buildComprobanteAsociado(nc),
            operador: user?.fullName || user?.username,
            puntoVentaOverride: sourceInvoice.punto_venta,
            cashFormaPago: sourceInvoice.cash_forma_pago,
            sourceChargeIds: sourceIds,
            sourceChargeAmounts,
            observaciones: `Reversión de ${nc.tipo_comprobante} ${String(nc.punto_venta).padStart(4, "0")}-${String(nc.numero).padStart(8, "0")}`,
            recoverableDebitNote: true,
          });

          return reconcileDebitNote(nd);
          });
          return res.status(201).json(result);
        } catch (error: any) {
          return res.status(409).json({ error: error?.message || "No se pudo revertir la Nota de Crédito" });
        }
      }

      let groupId = original.group_id ? String(original.group_id) : null;
      if (!groupId) {
        groupId = await findLegacyInvoiceGroupId(id);
      }

      if (original.estado === "anulada") {
        return res.status(400).json({ error: "No se puede emitir una ND sobre una factura anulada" });
      }

      const montoTotalND = parseFloat(original.monto_total || "0");
      const montoAcreditadoND = parseFloat(original.monto_acreditado || "0");
      if (montoAcreditadoND >= montoTotalND - 0.009) {
        return res.status(400).json({ error: "La factura ya fue acreditada en su totalidad mediante una Nota de Crédito" });
      }

      // AFIP rule: NDs may only reference original invoices (FA/FB/FT/FM/FC), not NCs or other NDs
      const NC_TYPES = new Set(["NCA", "NCB", "NCT", "NCM", "NCMB", "NCC"]);
      const ND_TYPES = new Set(["NDA", "NDB", "NDT", "NDM", "NDMB", "NDC"]);
      if (NC_TYPES.has(original.tipo_comprobante)) {
        return res.status(400).json({ error: "No se puede emitir una Nota de Débito sobre una Nota de Crédito" });
      }
      if (ND_TYPES.has(original.tipo_comprobante)) {
        return res.status(400).json({ error: "No se puede emitir una Nota de Débito sobre otra Nota de Débito" });
      }

      const { motivo, monto } = req.body;
      if (!monto || parseFloat(monto) <= 0) {
        return res.status(400).json({ error: "El monto de la Nota de Débito debe ser mayor a $0" });
      }
      if (!motivo || !String(motivo).trim()) {
        return res.status(400).json({ error: "El motivo es requerido" });
      }

      // Derive ND type from original invoice: FA → NDA, FT → NDT, FM → NDM, FMB → NDMB, FB → NDB, FC → NDC
      const tipoND =
        original.tipo_comprobante === "FA" ? "NDA" :
        original.tipo_comprobante === "FT" ? "NDT" :
        original.tipo_comprobante === "FM" ? "NDM" :
        original.tipo_comprobante === "FMB" ? "NDMB" :
        original.tipo_comprobante === "FC" ? "NDC" : "NDB";
      const user = (req as any).user;

      const montoParsed = parseFloat(monto);
      const nroOriginal = `${original.tipo_comprobante} ${String(original.punto_venta).padStart(4, "0")}-${String(original.numero).padStart(8, "0")}`;

      const groupDebitSourceId = groupId ? `group-debit:${original.id}` : null;
      const ndItems = attachGroupInvoiceCompositionSources([{
        descripcion: `${String(motivo).trim()} — s/${nroOriginal}`,
        cantidad: 1,
        precioUnitario: montoParsed,
        alicuotaIva: "no_gravado" as const,
        subtotalNeto: 0,
        subtotal: montoParsed,
      }], groupDebitSourceId ? [{
        id: groupDebitSourceId,
        kind: "group_charge",
        concept: String(motivo).trim(),
        destination: "Grupo",
      }] : []);

      const nd = await emitirFactura({
        tipoComprobante: tipoND as "NDA" | "NDB" | "NDT" | "NDM" | "NDMB" | "NDC",
        cliente: {
          razonSocial: original.cliente_razon_social,
          cuit: original.cliente_cuit,
          dni: original.cliente_dni,
          documentType: original.cliente_document_type,
          condicionIva: original.cliente_condicion_iva,
          domicilio: original.cliente_domicilio,
        },
        items: ndItems,
        reservaId: original.reserva_id || undefined,
        groupId: groupId || undefined,
        folioId: original.folio_id || undefined,
        facturaOriginalId: original.id,
        comprobanteAsociado: buildComprobanteAsociado(original),
        operador: user?.fullName || user?.username,
        puntoVentaOverride: original.punto_venta,
        sourceChargeIds: groupDebitSourceId ? [groupDebitSourceId] : undefined,
        sourceChargeAmounts: groupDebitSourceId ? { [groupDebitSourceId]: montoParsed } : undefined,
      } as any);

      // Register the ND in Caja as informative-only: emitting a ND increases
      // what's owed, it never collects cash by itself (that's a separate,
      // later cobro/recibo) — informational still keeps it visible for control.
      try {
        const pvRow = await db.execute(sql`SELECT area FROM pos_configs WHERE numero = ${nd.puntoVenta} AND activo = true LIMIT 1`);
        const pvArea = (pvRow.rows[0] as any)?.area || "recepcion";
        const totalND = parseFloat(String((nd as any).montoTotal || "0"));
        if (totalND > 0 && !isEventCashArea(pvArea)) {
          const nroND = `${nd.tipoComprobante}-${String(nd.numero).padStart(8, "0")}`;
          await storage.registerCashMovement(
            pvArea,
            "nota_debito",
            String(nd.id),
            `${nroND} s/${nroOriginal}${motivo ? ` — ${motivo}` : ""}`,
            "nd",
            String(totalND.toFixed(2)),
            "informational",
            user?.fullName || user?.username,
            nd.tipoComprobante
          );
        }
      } catch (cashErr) {
        console.error("[ND] Error registrando movimiento de caja:", cashErr);
      }

      // Add folio charge movement so the ND amount appears in the folio PDF.
      // sales_invoices.folio_id is an integer (not the folio UUID), so we resolve
      // the actual folio UUID via the reservation entity when reserva_id is present.
      // For SPA accounts and Events the invoice is linked in the other direction
      // (spa_accounts.invoice_id / events.invoice_id), so we do a reverse lookup.
      let actualFolioId: string | null = null;
      if (original.reserva_id) {
        try {
          const folioRow = await db.execute(sql`
            SELECT id FROM folios
            WHERE entity_type = 'reservation' AND entity_id = ${String(original.reserva_id)}
            LIMIT 1
          `);
          actualFolioId = (folioRow.rows?.[0] as any)?.id ?? null;
        } catch (e) {
          console.error("[ND] Error resolving folio by reserva_id:", e);
        }
      }
      // SPA account folio (reverse lookup via spa_accounts.invoice_id)
      if (!actualFolioId) {
        try {
          const spaRow = await db.execute(sql`
            SELECT id FROM spa_accounts WHERE invoice_id = ${original.id} LIMIT 1
          `);
          const spaAccountId = (spaRow.rows?.[0] as any)?.id;
          if (spaAccountId) {
            const folioRow = await db.execute(sql`
              SELECT id FROM folios
              WHERE entity_type = 'spa_account' AND entity_id = ${String(spaAccountId)}
              LIMIT 1
            `);
            actualFolioId = (folioRow.rows?.[0] as any)?.id ?? null;
          }
        } catch (e) {
          console.error("[ND] Error resolving folio by spa_account invoice_id:", e);
        }
      }
      // Event folio (reverse lookup via events.invoice_id)
      if (!actualFolioId) {
        try {
          const eventRow = await db.execute(sql`
            SELECT id FROM events WHERE invoice_id = ${original.id} LIMIT 1
          `);
          const eventId = (eventRow.rows?.[0] as any)?.id;
          if (eventId) {
            const folioRow = await db.execute(sql`
              SELECT id FROM folios
              WHERE entity_type = 'event' AND entity_id = ${String(eventId)}
              LIMIT 1
            `);
            actualFolioId = (folioRow.rows?.[0] as any)?.id ?? null;
          }
        } catch (e) {
          console.error("[ND] Error resolving folio by event invoice_id:", e);
        }
      }
      if (actualFolioId) {
        try {
          const nroND = `${nd.tipoComprobante} ${String(nd.puntoVenta).padStart(4, "0")}-${String(nd.numero).padStart(8, "0")}`;
          const totalND = parseFloat(String((nd as any).montoTotal || "0"));
          await db.insert(folioMovements).values({
            folioId: actualFolioId,
            type: "charge",
            amount: totalND.toFixed(2),
            description: `Nota de Débito ${nroND}${motivo ? ` — ${motivo}` : ""}`,
            sourceType: "nota_debito",
            sourceId: String(nd.id),
            receiptType: nd.tipoComprobante,
            registeredBy: user?.fullName || user?.username || null,
          });
          await (storage as any).recalcFolioBalance(actualFolioId);
        } catch (folioErr) {
          console.error("[ND] Error adding folio movement:", folioErr);
        }
      }

      res.status(201).json(nd);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
}
