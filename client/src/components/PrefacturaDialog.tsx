import {SelectedChargeTransferDialog,type SelectedTransferSource} from "./selected-charge-transfer";
import { OperationalCheckoutConfirmation } from './operational-checkout-confirmation';
import { RoomChargeHospitalityPreview,useRoomChargeHospitality } from "@/components/room-charge-hospitality";
import type { ChargeType } from "@shared/schema";
import { CancelledCollectionCorrection } from "./cancelled-collection-correction";
import { RestaurantConsumptionDetail, restaurantOrderNumberForCharge } from "./restaurant-consumption-detail";
import { compareReservationsByRoom } from "@/lib/reservation-list-order";
import { prefacturaCollectionDifference,reservationCollectionReceiptPath } from '@shared/prefacturaCollection';
import { isPostCheckoutCharge } from "@shared/postCheckout";
import {GroupRoomAccount} from './group-room-account';
import { chargeUnits, chargeUnitsForDisplay, expandChargeUnitCoverage, unitParent } from '@shared/chargeUnits';
import { expandAccommodationCoverage, isAccommodationSource, type AccommodationNight } from '@shared/accommodationNights';
import { PrefacturaNightEdit } from './prefactura-night-edit';
import { billingPointOptions, billingPointError } from "@shared/billing-point-of-sale";
import { useAuth } from "@/App";
import { ReservationChargeVoid } from "@/components/reservation-charge-void";
import { nonFiscalCollectionError, isCashMethod } from "@shared/cash-document-classification";
import { CompanySelector } from "@/components/entity-selector";
import { ReservationChargeEdit } from "@/components/reservation-charge-edit";
import { isDebitAnnulmentCredit } from "@shared/debitNoteActions";
import { calculateCheckoutDiscount, checkoutDiscountFromInvoice } from "@shared/checkoutDiscount";
import { tourismVatQuote, tourismVatPortion, tourismCoveredAmount, type TourismVatBasis, type TourismVatConfirmation } from '@shared/tourismVat';
import { useState, useMemo, useEffect, useRef } from "react";
import { createPrefacturaSubmission, type PrefacturaAttempt } from "@/lib/prefactura-submission";
import { automaticPrefacturaAction } from "@/lib/prefactura-auto-recovery";
import { readPrefacturaSelection, savePrefacturaSelection, retainedPrefacturaSelection, pendingPrefacturaSourceIds, originalPrefacturaLines } from "@/lib/prefactura-selection";
import { useMutation, useQuery } from "@tanstack/react-query";
import { queryClient, apiRequest, parseApiError, parseApiErrorPayload } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { getLocalToday, fmtMoney, formatDateAR } from "@/lib/utils";
import {
  buildAppliedPaymentApplications,
  buildAppliedPaymentMethodDetails,
  buildInvoicePaymentMethods,
} from "@/lib/invoice-payment-methods";
import type { ReservationWithDetails, PaymentMethod, Company, InsertCompany } from "@shared/schema";
import {
  getAvailableReservationAdvancePayments,
  isReservationCreditNoteAdjustment,
  isReservationFiscalInvoice,
  parseReservationInvoiceRef,
} from "@shared/reservationFolio";
import {
  LogOut, Receipt, Printer, Plus, Trash2, ChevronLeft, ChevronRight, ChevronDown, ChevronUp,
  CircleCheck, AlertCircle, Loader2, Building2, User,
   Eye, Edit2, Check, X, FileText, AlertTriangle, MinusCircle, PlusCircle, ArrowRightLeft, RotateCcw,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";

// ─── Types ────────────────────────────────────────────────────────────────────

interface PrefacturaFolioData {
  tourismVat?: TourismVatBasis;
  groupId?: string | null;
  groupName?: string | null;
  reservationCode: string;
  guestName: string;
  roomNumber: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  roomRate: string;
  roomTotal: number;
  accommodationNights?: AccommodationNight[];
  pricingRevision?: number;
  charges: any[];
  fiscalAdjustments?: any[];
  totalCharges: number;
  payments: any[];
  totalPayments: number;
  grandTotal: number;
  balance: number;
  financialSummary?: {
    operationalServices: number;
    netInvoiced: number;
    historicalPayments: number;
    activeHistoricalSettlements?: number;
    releasedAvailableAdvance: number;
    availableReleasedCredit?: number;
    pendingGrossInvoice: number;
    pendingInvoicing?: number;
    pendingFiscalInvoicing?: number;
    operationalFolioBalance?: number;
    appliedCreditForSelection?: number;
    newCollectionNeeded: number;
  };
}

interface PaymentRow {
  id: string;
  amount: string;
  method: PaymentMethod;
  reference: string;
  retencionEnabled: boolean;
  retencionTipo: "iibb" | "ganancias";
  retencionMonto: string;
  date?: string;
}

function newSettlementOperationId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `settlement-${Date.now()}`;
}

function settlementOperationKey(reservationId: string | number) {
  return `reservation-settlement-operation:${String(reservationId)}`;
}

type SaleCondition = "contado" | "cuenta_corriente";

export interface PrefacturaDialogProps {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  reservation?: ReservationWithDetails | null;
  mode: "checkout" | "billing";
  onCheckoutComplete?: () => void;
  /** New consumption only; never select historical accommodation on a departed stay. */
  postCheckoutOnly?: boolean;
  /** Existing unbilled stay sources; issue only, preserving departure and money. */
  closedStayOnly?: boolean;
}

export interface SelectedFolioItem {
  id: string;
  amount: number;
  description: string;
  originalAmount: number;
}

type InvoiceSource = {
  tipo_comprobante?: string | null;
  estado?: string | null;
  credit_reapplication_intent?: unknown;
  source_charge_ids?: unknown;
  source_charge_amounts?: unknown;
  credit_source_charge_amounts?: unknown;
  debit_source_charge_amounts?: unknown;
  items?: unknown;
  monto_total?: string | number | null;
  monto_acreditado?: string | number | null;
};

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
}

function getSourceIds(invoice: InvoiceSource): string[] {
  const ids = parseJsonValue(invoice.source_charge_ids);
  return Array.isArray(ids) ? ids.map(String) : [];
}

/**
 * Returns the still-active invoiced amount per source charge. New invoices
 * persist this mapping explicitly. For invoices issued before the mapping
 * existed, the saved item order is used as a backwards-compatible fallback.
 * Closed-stay fiscal documentation excludes room-voucher amounts while
 * retaining the original commercial discount. Operational closure uses both.
 */
export function getInvoicedAmountsByCharge(invoices: InvoiceSource[], fiscalOnly = false): Record<string, number> {
  const amounts: Record<string, number> = {};

  for (const invoice of invoices) {
    if (invoice.tipo_comprobante === "cierre_habitacion" && invoice.estado === "anulada") continue;
    for (const [id, amount] of Object.entries(checkoutDiscountFromInvoice(invoice)?.sourceAmounts || {})) amounts[id] = (amounts[id] || 0) + Number(amount);
    if (fiscalOnly && !isReservationFiscalInvoice(invoice)) continue;
    const total = parseFloat(String(invoice.monto_total || 0)) || 0;
    const credited = parseFloat(String(invoice.monto_acreditado || 0)) || 0;
    const explicit = parseJsonValue(invoice.source_charge_amounts);
    const creditMaps = parseJsonValue(invoice.credit_source_charge_amounts);
    const debitMaps = parseJsonValue(invoice.debit_source_charge_amounts);
    const hasPerSourceCredits = Array.isArray(creditMaps);

    if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
      for (const [id, value] of Object.entries(explicit as Record<string, unknown>)) {
        const amount = parseFloat(String(value)) || 0;
        const grossCredit = hasPerSourceCredits
          ? creditMaps.reduce((sum, map) => sum + (parseFloat(String((map as Record<string, unknown>)?.[id])) || 0), 0)
          : amount * (total > 0 ? credited / total : 0);
        const debitReversal = Array.isArray(debitMaps)
          ? debitMaps.reduce((sum, map) => sum + (parseFloat(String((map as Record<string, unknown>)?.[id])) || 0), 0)
          : 0;
        const netCredit = Math.max(0, grossCredit - debitReversal);
        if (amount > 0) amounts[id] = (amounts[id] || 0) + tourismCoveredAmount(invoice, id, Math.max(0, amount - netCredit));
      }
      continue;
    }

    const activeRatio = total > 0 ? Math.max(0, total - credited) / total : 1;
    const ids = getSourceIds(invoice);
    const invoiceItems = parseJsonValue(invoice.items);
    if (Array.isArray(invoiceItems) && invoiceItems.length === ids.length) {
      ids.forEach((id, index) => {
        const item = invoiceItems[index] as any;
        const amount = parseFloat(String(item?.subtotal ?? item?.precioUnitario ?? 0)) || 0;
        if (amount > 0) amounts[id] = (amounts[id] || 0) + amount * activeRatio;
      });
    } else if (ids.length === 1 && total > 0) {
      amounts[ids[0]] = (amounts[ids[0]] || 0) + (total - credited);
    }
  }

  return amounts;
}

export function getRemainingChargeAmounts(
  allOriginalItems: SelectedFolioItem[],
  invoicedAmounts: Record<string, number>,
): Record<string, number> {
  invoicedAmounts = expandChargeUnitCoverage(expandAccommodationCoverage(invoicedAmounts, allOriginalItems.filter(item=>item.id.startsWith("accommodation:"))), allOriginalItems);
  return Object.fromEntries(allOriginalItems.map((item) => [
    item.id,
    Math.max(0, item.amount - (invoicedAmounts[item.id] || 0)),
  ]));
}

/**
 * Credit notes retain the original charge and append a tagged audit adjustment.
 * That fiscal adjustment must not change the operational amount that can be
 * billed again after the original invoice has been fully credited.
 */
export function getEffectiveFolioItemAmounts(
  folio: Pick<PrefacturaFolioData, "roomTotal" | "charges" | "accommodationNights">,
): Record<string, number> {
  const amounts: Record<string, number> = folio.accommodationNights?.length ? Object.fromEntries(folio.accommodationNights.map(n=>[n.id,n.amount])) : { accommodation: folio.roomTotal };
  for (const charge of (folio.charges || []).flatMap(chargeUnits)) {
    const id = String(charge.id);
    const amount = parseFloat(String(charge.amount)) || 0;
    // Ordinary positive adjustments (e.g. a surcharge) are real folio charges.
    // Only tagged credit-note adjustments are fiscal audit history.
    if (isReservationCreditNoteAdjustment(charge)) continue;
    if (charge.category !== "transfer_out" && charge.category !== "transfer_in") {
      amounts[id] = amount;
    }
  }
  return amounts;
}

/**
 * Single source of truth for the items selected in Prefactura.
 * Transfer movements are folio adjustments and are never billable.
 */
export function getSelectedFolioItems(
  selectedIds: Set<string>,
  folio: Pick<PrefacturaFolioData, "roomTotal" | "roomNumber" | "nights" | "charges" | "accommodationNights">,
  itemDescriptions: Record<string, string> = {},
  remainingAmounts?: Record<string, number>,
): SelectedFolioItem[] {
  const items: SelectedFolioItem[] = [];
  const effectiveAmounts = getEffectiveFolioItemAmounts(folio);

  const lodging = folio.accommodationNights?.length ? folio.accommodationNights.map(n=>({id:n.id,amount:n.amount,date:n.date})) : [{id:'accommodation',amount:folio.roomTotal,date:''}];
  for (const night of lodging) {
    const amount=remainingAmounts?.[night.id] ?? effectiveAmounts[night.id];
    if(selectedIds.has(night.id) && amount>0.01)items.push({id:night.id,amount,originalAmount:night.amount,description:itemDescriptions[night.id] || (night.date ? `Alojamiento Hab. ${folio.roomNumber} · noche ${night.date.split('-').reverse().join('/')}` : `Alojamiento Hab. ${folio.roomNumber} (${folio.nights} noche${folio.nights!==1?'s':''})`)});
  }

  for (const charge of (folio.charges || []).flatMap(chargeUnits)) {
    if (charge.category === "transfer_out" || charge.category === "transfer_in" || isReservationCreditNoteAdjustment(charge)) continue;
    const originalAmount = parseFloat(charge.amount);
    const id = String(charge.id);
    const amount = remainingAmounts?.[id] ?? effectiveAmounts[id] ?? originalAmount;
    if (selectedIds.has(id) && Number.isFinite(amount) && amount > 0.005) {
      items.push({
        id,
        amount,
        originalAmount,
        description: itemDescriptions[id] || charge.description,
      });
    }
  }

  return items;
}

export function getAllBillableFolioItems(
  folio: Pick<PrefacturaFolioData, "roomTotal" | "roomNumber" | "nights" | "charges" | "accommodationNights">,
  itemDescriptions: Record<string, string> = {},
  remainingAmounts?: Record<string, number>,
): SelectedFolioItem[] {
  const allIds = new Set<string>();
  const effectiveAmounts = getEffectiveFolioItemAmounts(folio);
  for(const [id,amount] of Object.entries(effectiveAmounts)) if(isAccommodationSource(id)&&amount>0)allIds.add(id);
  for (const charge of (folio.charges || []).flatMap(chargeUnits)) {
    if (charge.category !== "transfer_out" && charge.category !== "transfer_in" && !isReservationCreditNoteAdjustment(charge) &&
      (effectiveAmounts[String(charge.id)] ?? 0) > 0) {
      allIds.add(String(charge.id));
    }
  }
  return getSelectedFolioItems(allIds, folio, itemDescriptions, remainingAmounts);
}

export function getSelectedFolioTotal(items: SelectedFolioItem[]): number {
  return items.reduce((total, item) => total + item.amount, 0);
}

/**
 * Payments belong to the reservation, not to an individual charge. Until a
 * payment is explicitly linked to an invoice, the folio applies it to billable
 * items in the same order shown to staff (accommodation, then charges). This
 * makes a partial selection safe: a payment consumed by an earlier charge
 * cannot silently make a later selected charge look paid.
 */
export function getSelectedFolioBalance(
  selectedItems: SelectedFolioItem[],
  allBillableItems: SelectedFolioItem[],
  payments: Array<{ amount: string | number; status?: string; availableAdvanceAmount?: number }> = [],
): number {
  const selectedIds = new Set(selectedItems.map((item) => item.id));
  let paymentRemaining = payments
    .filter((payment) => payment.status !== "anulado")
    .reduce((total, payment) =>
      total + (payment.availableAdvanceAmount ?? (parseFloat(String(payment.amount)) || 0)), 0);
  let allocatedToSelection = 0;

  for (const item of allBillableItems) {
    if (paymentRemaining <= 0) break;
    const applied = Math.min(item.amount, paymentRemaining);
    if (selectedIds.has(item.id)) allocatedToSelection += applied;
    paymentRemaining -= applied;
  }

  return Math.max(0, getSelectedFolioTotal(selectedItems) - allocatedToSelection);
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  tarjeta_debito: "Tarjeta Débito",
  tarjeta_credito: "Tarjeta Crédito",
  transferencia: "Transferencia",
  mercadopago: "MercadoPago",
  cuenta_corriente: "Cuenta Corriente",
};

// Retención practicada por quien nos paga: es su propia línea de cobro
// histórico, no una forma de pago seleccionable — no forma parte del mapa
// de arriba, que alimenta el selector "Forma de pago" de cada renglón.
const RETENTION_METHOD_LABELS: Record<string, string> = {
  retencion_iibb: "Retención IIBB",
  retencion_ganancias: "Retención Ganancias",
  retencion_iva: "Retención IVA",
};

const TIPO_OPTIONS = [
  { value: "FA",  label: "Factura A",           fiscal: true },
  { value: "FB",  label: "Factura B",           fiscal: true },
  { value: "FM",  label: "Factura MiPyme A",    fiscal: true },
  { value: "FMB", label: "Factura MiPyme B",    fiscal: true },
  { value: "FT",  label: "Factura T (Turismo)", fiscal: true },
  // NC/ND types are intentionally excluded here — use the dedicated Nota de Crédito/Débito
  // buttons in the folio view. Showing them in this selector caused accidental NC creation.
  // "ticket" is also excluded — it belongs to restaurant/spa flows, not folio billing.
  { value: "cierre_habitacion", label: "Cierre de habitación (no fiscal)", fiscal: false },
];

const NON_FISCAL = new Set(["cierre_habitacion", "ticket", "voucher_justo", "voucher_pedidos_ya", "voucher_room_service", "voucher_consumo_interno", "cierre_spa", "cierre_spa_agustin", "cierre_spa_cortesia"]);

const RECEIPT_TYPE_MAP: Record<string, string> = {
  FA: "factura_a", FB: "factura_b", FC: "factura_c",
  FT: "factura_t", FM: "factura_mipyme_a", FMB: "factura_mipyme_b",
  NCA: "factura_a", NCB: "factura_b", NCT: "factura_t", NCM: "factura_mipyme_a", NCMB: "factura_mipyme_b",
  cierre_habitacion: "cierre_habitacion", ticket: "ticket",
};

const VAT_MAP: Record<string, string> = {
  responsable_inscripto: "Responsable Inscripto",
  monotributista: "Monotributista",
  exento: "Exento",
  consumidor_final: "Consumidor Final",
  no_responsable: "No Responsable",
  no_categorizado: "No Categorizado (Extranjero)",
};

const SALE_CONDITION_LABELS: Record<SaleCondition, string> = {
  contado: "Contado",
  cuenta_corriente: "Cuenta Corriente",
};

function normalizeVatCondition(value?: string | null): string {
  const normalized = (value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return VAT_MAP[normalized] || value?.trim() || "Consumidor Final";
}

function cleanIdentifier(value?: string | null): string {
  const cleaned = (value || "").trim();
  return /^0+$/.test(cleaned.replace(/\D/g, "")) ? "" : cleaned;
}

/**
 * A partial collection must generate a partial fiscal document as well.  Keep
 * the allocation deterministic (folio order) and persist the exact source
 * amounts that make up the emitted amount.
 */
export function projectItemsToInvoiceAmount(
  selectedItems: SelectedFolioItem[],
  requestedAmount: number,
): SelectedFolioItem[] {
  let remaining = Math.max(0, requestedAmount);
  const projected: SelectedFolioItem[] = [];
  for (const item of selectedItems) {
    if (remaining <= 0.009) break;
    const amount = Math.min(item.amount, remaining);
    if (amount > 0.009) projected.push({ ...item, amount: Number(amount.toFixed(2)) });
    remaining -= amount;
  }
  return projected;
}

function padNum(n: number | undefined, len: number) {
  return String(n ?? 0).padStart(len, "0");
}

// ─── Invoice items builder ────────────────────────────────────────────────────

function buildInvoiceItems(selectedItems: SelectedFolioItem[], tipo: string) {
  const isFiscal = !NON_FISCAL.has(tipo);
  // FC (Monotributista) no discrimina IVA — todo "no gravado"
  // FT (Turismo) tampoco discrimina IVA en el comprobante
  const esNoGravado = tipo === "FC" || tipo === "FT";

  function computeItem(descripcion: string, precio: number) {
    const base = precio;
    if (!isFiscal || esNoGravado) {
      return { descripcion, cantidad: 1, precioUnitario: base, alicuotaIva: "no_gravado" as const, subtotalNeto: base, subtotal: base };
    }
    const neto = Number((base / 1.21).toFixed(2));
    return { descripcion, cantidad: 1, precioUnitario: base, alicuotaIva: "21" as const, subtotalNeto: neto, subtotal: base };
  }

  return selectedItems.map((item) => computeItem(item.description, item.amount));
}

// ─── Auto-suggest tipo from condicionIva / cuit ───────────────────────────────

export function suggestTipo(cuit: string, condicionIva: string): string {
  if (condicionIva === "Responsable Inscripto") {
    // The receiver's fiscal condition determines the document; the UI then
    // clearly asks for the CUIT that is mandatory for A.
    return "FA";
  }
  // Monotributista y consumidor final se documentan con B.
  return "FB";
}

export function isArgentineNationality(nationality?: string | null, nationalityCode?: string | null): boolean {
  const normalizedNationality = (nationality || "").trim().toLowerCase();
  const normalizedCode = (nationalityCode || "").trim().toUpperCase();
  return normalizedCode === "ARG" ||
    normalizedCode === "AR" ||
    normalizedCode === "200" ||
    ["argentina", "argentino", "argentina/a", "argentine"].includes(normalizedNationality);
}

export function getAdvancePaymentIdsToLink(
  payments: Array<{
    id?: string | number | null;
    amount?: string | number | null;
    availableAdvanceAmount?: number;
    invoiceRef?: unknown;
    invoice_ref?: unknown;
  }>,
  amountToApply: number,
): Array<string | number> {
  let remaining = amountToApply;
  const ids: Array<string | number> = [];
  for (const payment of payments) {
    const amount = payment.availableAdvanceAmount ?? (Number(payment.amount) || 0);
    if (amount <= 0.01 || amount > remaining + 0.01) continue;
    remaining -= amount;
    // A credited invoice releases value but remains the payment's historical
    // receipt. Only advances that never had an invoice receive a new link.
    if (!parseReservationInvoiceRef(payment.invoiceRef ?? payment.invoice_ref) && payment.id != null) {
      ids.push(payment.id);
    }
  }
  return ids;
}

export function getCreditedAdvanceReapplications(
  payments: Array<{
    id?: string | number | null;
    amount?: string | number | null;
    availableAdvanceAmount?: number;
    invoiceRef?: unknown;
    invoice_ref?: unknown;
  }>,
  amountToApply: number,
): Array<{ paymentId: string | number; amount: number }> {
  let remaining = amountToApply;
  const applications: Array<{ paymentId: string | number; amount: number }> = [];
  for (const payment of payments) {
    if (remaining <= 0.009) break;
    const available = payment.availableAdvanceAmount ?? (Number(payment.amount) || 0);
    const applied = Math.min(available, remaining);
    remaining -= applied;
    if (
      applied > 0.009 &&
      payment.id != null &&
      parseReservationInvoiceRef(payment.invoiceRef ?? payment.invoice_ref)
    ) {
      applications.push({ paymentId: payment.id, amount: Number(applied.toFixed(2)) });
    }
  }
  return applications;
}

let rowIdCounter = 0;
function newRowId() { return `row_${++rowIdCounter}`; }

// ─── Component ────────────────────────────────────────────────────────────────

export function PrefacturaDialog({
  open, onClose, reservationId, reservation, mode, onCheckoutComplete, postCheckoutOnly = false, closedStayOnly: requestedClosedStayOnly = false,
}: PrefacturaDialogProps) {
  const closedStayOnly = requestedClosedStayOnly || (mode === "billing" && !postCheckoutOnly && reservation?.status === "checked_out");
  const { toast } = useToast();
  const { user } = useAuth();

  // Tracks whether the folio has been initialized for the current open session
  // (false = first load, true = subsequent re-fetches after NC/ND/reversal)
  const folioInitializedRef = useRef(false);
  const submission = useRef<ReturnType<typeof createPrefacturaSubmission> | null>(null);
  if (!submission.current) submission.current = createPrefacturaSubmission(window.sessionStorage);
  const [hasPendingSubmission, setHasPendingSubmission] = useState(false);
  const accountSubmission = useRef<ReturnType<typeof createPrefacturaSubmission> | null>(null);
  if (!accountSubmission.current) accountSubmission.current = createPrefacturaSubmission(window.sessionStorage, 'prefactura-account-checkout');
  const [hasPendingAccountCheckout, setHasPendingAccountCheckout] = useState(false);
  const [checkoutAccountKey, setCheckoutAccountKey] = useState('');
  const [standaloneAccountCheckout, setStandaloneAccountCheckout] = useState(false);
  const [checkoutReviewBalance, setCheckoutReviewBalance] = useState<number | null>(null);
  const continueDepartureAfterRecovery = useRef(false);
  const forceOperationalDepartureReview = useRef(false);

  // Steps
  const readOnlyStay = postCheckoutOnly || closedStayOnly;
  const [step, setStep] = useState(1);

  // Step 1: which items to include & descriptions
  const [selectedIds, setSelectionState] = useState<Set<string>>(new Set());
  const selectionValue = useRef(new Set<string>());
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const viewScope = useRef({ id: String(reservationId), open, version: 0 });
  const automaticRecoveryRuns = useRef(new Set<string>());
  const automaticRecoveryCompleted = useRef(new Set<string>());
  const automaticRecoveryRetries = useRef(new Map<string, number>());
  const [automaticRecoveryEpoch, setAutomaticRecoveryEpoch] = useState(0);
  const automaticRecoveryTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [automaticRecoveryRunning, setAutomaticRecoveryRunning] = useState(false);
  const [automaticRecoveryError, setAutomaticRecoveryError] = useState<string | null>(null);
  useEffect(() => {
    setAutomaticRecoveryError(null); setAutomaticRecoveryRunning(false);
    return () => { automaticRecoveryTimers.current.forEach(clearTimeout); automaticRecoveryTimers.current = []; };
  }, [open, reservationId]);
  if (viewScope.current.id !== String(reservationId) || viewScope.current.open !== open) {
    viewScope.current = { id: String(reservationId), open, version: viewScope.current.version + 1 };
  }
  useEffect(() => {
    viewScope.current.open = open;
    return () => { viewScope.current.open = false; viewScope.current.version++; };
  }, []);
  function setSelectedIds(update: Set<string> | ((previous: Set<string>) => Set<string>)) {
    if (viewScope.current.id !== String(reservationId) || !viewScope.current.open) return;
    const next = typeof update === "function" ? update(selectionValue.current) : update;
    selectionValue.current = next;
    setSelectionState(next);
    try {
      savePrefacturaSelection(window.sessionStorage, reservationId, next);
      setSelectionError(null);
    } catch (error) { setSelectionError((error as Error).message); }
  }
  const [chargesOpen, setChargesOpen] = useState(false);
  const [itemDescriptions, setItemDescriptions] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");

  // Step 1: who to bill
  const [billingTarget, setBillingTarget] = useState<"guest" | "company" | "agency">("guest");
  const billingRecipientTouched = useRef(false);
  const companyCreationPending = useRef(false);
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [billingEntityId, setBillingEntityId] = useState("");
  const [razonSocial, setRazonSocial] = useState("");
  const [cuit, setCuit] = useState("");
  const [dni, setDni] = useState("");
  const [condicionIva, setCondicionIva] = useState("Consumidor Final");
  const [domicilio, setDomicilio] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [nationality, setNationality] = useState("");
  const [nationalityCode, setNationalityCode] = useState("");

  // Step 1: invoice config
  const [tipo, setTipo] = useState("FB");
  const [puntoVenta, setPuntoVenta] = useState("");
  const [saleCondition, setSaleCondition] = useState<SaleCondition>("contado");
  const [groupNewMoneyConfirmed,setGroupNewMoneyConfirmed]=useState(false);
  const [groupBillingAction, setGroupBillingAction] = useState<'collect_and_invoice' | 'invoice_only'>('collect_and_invoice');
  const [doCheckout, setDoCheckout] = useState(true);

  // Step 1: agregar un cargo sin salir del check-out (antes había que cerrar
  // el diálogo y abrir el folio de la reserva aparte).
  const [showAddCharge, setShowAddCharge] = useState(false);
  const [addChargePresetId, setAddChargePresetId] = useState("manual");
  const [addChargeHospitalityQty,setAddChargeHospitalityQty]=useState(1);
  const chargeHospitality=useRoomChargeHospitality();
  const [addChargeDescription, setAddChargeDescription] = useState("");
  const [addChargeAmount, setAddChargeAmount] = useState("");
  const [addChargeCategory, setAddChargeCategory] = useState("otros");
  const [isAddingCharge, setIsAddingCharge] = useState(false);

  // Step 2: payments
  const [paymentRows, setPaymentRows] = useState<PaymentRow[]>([
    { id: newRowId(), amount: "", method: "efectivo", reference: "", retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "" },
  ]);
  const [invoiceObservations, setInvoiceObservations] = useState("");
  const [showDiscount, setShowDiscount] = useState(false);
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  // Safe default is to apply released credit. Staff can explicitly opt out
  // before submitting, in which case the advance remains available.
  const [applyReleasedCredit, setApplyReleasedCredit] = useState(true);
  const [showCreditDetail, setShowCreditDetail] = useState(false);
  const [creditOperationId, setCreditOperationId] = useState(() => {
    if (typeof window !== "undefined") {
      const persisted = window.sessionStorage.getItem(settlementOperationKey(reservationId));
      if (persisted) return persisted;
    }
    return newSettlementOperationId();
  });

  // Step 3: result
  const [emittedInvoice, setEmittedInvoice] = useState<any>(null);
  const [collectionReceiptPath,setCollectionReceiptPath]=useState<string|null>(null);
  const [checkoutDone, setCheckoutDone] = useState(false);
  // True when payment+invoice succeeded but the checkout API call itself failed —
  // staff must complete checkout manually; the folio data is already persisted.
  const [checkoutFailed, setCheckoutFailed] = useState(false);
  // A recovered CC invoice may settle only part of the pending folio. Keep the
  // remaining operational balance visible without treating checkout as done.
  const [recoveryPendingWork, setRecoveryPendingWork] = useState<{
    pendingFiscalAmount: number;
    operationalBalance: number;
  } | null>(null);
  // True when at least one payment row was actually persisted in this submit.
  const [paymentRegistered, setPaymentRegistered] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [restaurantVoucher, setRestaurantVoucher] = useState<{ reservationId: string; orderNumber: string } | null>(null);

  // Transfer charge sub-dialog (single charge)
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [transferCharge, setTransferCharge] = useState<{ id: string; description: string; maxAmount: number; originalAmount?: number } | null>(null);

  // Bulk transfer dialog
  const [showBulkTransfer, setShowBulkTransfer] = useState(false);
  const [transferSelection,setTransferSelection]=useState<SelectedTransferSource[]>([]);

  // Partial payment warning
  const [showPartialWarning, setShowPartialWarning] = useState(false);
  const [showCollectionWarning, setShowCollectionWarning] = useState(false);
  const [showAccountCheckoutWarning, setShowAccountCheckoutWarning] = useState(false);
  const [operationalFiscalUnresolved,setOperationalFiscalUnresolved]=useState(false);

  // True when a folio re-fetch (after NC/ND/reversal) changed the balance while the
  // user already had multiple payment rows — we leave the rows untouched but surface
  // a visible notice so staff know they need to re-balance their split.
  const [splitBalanceChanged, setSplitBalanceChanged] = useState(false);
  const [otaVatTreatment, setOtaVatTreatment] = useState<'' | TourismVatConfirmation['treatment']>('');
  const [otaVatReason, setOtaVatReason] = useState('');
  useEffect(() => { setOtaVatTreatment(''); setOtaVatReason(''); }, [open, reservationId]);

  // Reversal confirmation
  const [revertCharge, setRevertCharge] = useState<{ id: string; description: string; amount: number; category: string } | null>(null);
  const [revertDialogOpen, setRevertDialogOpen] = useState(false);

  // NC sub-dialog
  const [ncDialogOpen, setNcDialogOpen] = useState(false);

  // ND sub-dialog
  const [ndDialogOpen, setNdDialogOpen] = useState(false);

  // Queries
  const { data: fullFolio, isLoading: folioLoading, refetch: refetchFolio } = useQuery<PrefacturaFolioData>({
    queryKey: ["/api/reservations", String(reservationId), "folio"],
    queryFn: async () => {
      const res = await fetch(`/api/reservations/${reservationId}/folio`);
      if (!res.ok) throw new Error("No se pudo cargar el folio");
      return res.json();
    },
    enabled: open && !!reservationId,
  });
  const folio = useMemo(() => fullFolio && postCheckoutOnly ? {
    ...fullFolio, roomTotal: 0, accommodationNights: [],
    charges: fullFolio.charges.filter(charge => isPostCheckoutCharge(charge.id)),
  } : fullFolio, [fullFolio, postCheckoutOnly]);
  const rejectedAttemptKey = ["/api/billing/reservations", reservationId, "rejected-exempt-attempt"];
  const { data: serverRejection, isLoading: rejectionLoading, isError: rejectionError } = useQuery<{ attempt: { operationId: string; recoverable: boolean } | null }>({
    queryKey: rejectedAttemptKey,
    queryFn: async () => (await apiRequest("GET", `/api/billing/reservations/${reservationId}/rejected-exempt-attempt`)).json(),
    enabled: open && !!reservationId, staleTime: 0,
  });
  const serverAttempt = serverRejection?.attempt;
  const localOperationId = hasPendingSubmission ? submission.current!.pending(reservationId)?.invoiceRequest?.creditOperationId : null;
  const pendingOperationKey = ["/api/billing/reservations", String(reservationId), "pending-operation"];
  const { data: discoveredOperation, isLoading: discoveringOperation, isError: operationDiscoveryError } = useQuery<any>({
    queryKey: pendingOperationKey, enabled: open && !!reservationId && !hasPendingSubmission,
    queryFn: async () => (await apiRequest("GET", `/api/billing/reservations/${reservationId}/pending-operation`)).json(), staleTime: 0,
  });
  const operationStatusKey = ["/api/billing/reservations", String(reservationId), localOperationId, "reception-status"];
  const { data: receptionStatus, refetch: refetchReceptionStatus } = useQuery<any>({
    queryKey: operationStatusKey, enabled: open && !!localOperationId,
    queryFn: async () => (await apiRequest("GET", `/api/billing/reservations/${reservationId}/operations/${localOperationId}/reception-status`)).json(), staleTime: 0,
  });
  useEffect(() => {
    const remote = discoveredOperation?.pending;
    if (!open || !remote?.attempt || automaticRecoveryCompleted.current.has(remote.operationId) || !submission.current!.restore(reservationId, remote.attempt)) return;
    setHasPendingSubmission(true); setCreditOperationId(remote.operationId);
    const sources = pendingPrefacturaSourceIds(remote.attempt);
    if (sources !== null) setSelectedIds(new Set(sources));
    if (remote.attempt.invoiceRequest?.tipoComprobante) setTipo(remote.attempt.invoiceRequest.tipoComprobante);
  }, [open, reservationId, discoveredOperation]);
  const finishCancelledAttempt = async (result: any) => {
        submission.current!.complete(reservationId);
        setHasPendingSubmission(false); setSubmitError(null);
        const next = newSettlementOperationId(); setCreditOperationId(next);
        window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
        queryClient.invalidateQueries({ queryKey: pendingOperationKey });
        queryClient.invalidateQueries({ queryKey: operationStatusKey });
        await Promise.all([refetchFolio(), refetchEmittedInvoices()]);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["/api/reservations"] }),
          queryClient.invalidateQueries({ queryKey: ["/api/payments"] }),
          queryClient.invalidateQueries({ queryKey: ["/api/folios"] }),
          queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] }),
        ]);
        toast({ title: result.collectionReversed ? "Cobro anulado para refacturar" : "Intento anterior cerrado", description: result.collectionReversed ? "La anulación quedó registrada. Volvé a abrir la prefactura para elegir la forma de pago correcta y emitir la nueva factura." : "Se conserva la factura anulada. Volvé a abrir la habitación para revisar la cuenta vigente; no se emitió ni cobró nada." });
        onClose(); return;
  };
  useEffect(() => {
    if (open && hasPendingSubmission && receptionStatus?.collectionCorrectionCompleted) {
      void finishCancelledAttempt({ collectionReversed: true });
    }
  }, [open, hasPendingSubmission, receptionStatus?.collectionCorrectionCompleted]);
  const correctionViewVersion = viewScope.current.version;
  const correctReceptionAttempt = useMutation({
    onMutate: () => ({ version: viewScope.current.version }),
    mutationFn: async () => {
      const id = submission.current!.pending(reservationId)?.invoiceRequest?.creditOperationId;
      if (!id) throw new Error("No hay una operación para corregir.");
      return (await apiRequest("POST", `/api/billing/reservations/${reservationId}/operations/${id}/correct-reception`, {})).json();
    },
    onSuccess: async (result: any, _variables, context) => {
      if (context?.version !== viewScope.current.version) return;
      if (result.recovered) {
        setSubmitError(null); await refetchReceptionStatus();
        toast({ title: "Factura autorizada verificada", description: "No se volvió a emitir. Completá la operación pendiente para terminar su registro." }); return;
      }
      if (result.closedCancelled) {
        await finishCancelledAttempt(result); return;
      }
      if (!result.corrected) return;
      const request = result.request || {};
      submission.current!.complete(reservationId);
      setHasPendingSubmission(false); setSubmitError(null);
      const next = newSettlementOperationId(); setCreditOperationId(next); window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
      setTipo(request.tipoComprobante || tipo);
      setRazonSocial(request.cliente?.razonSocial || ""); setCuit(request.cliente?.cuit || ""); setDni(request.cliente?.dni || "");
      setCondicionIva(request.cliente?.condicionIva || "Consumidor Final"); setDomicilio(request.cliente?.domicilio || "");
      if (Array.isArray(request.sourceChargeIds)) setSelectedIds(new Set(request.sourceChargeIds));
      queryClient.invalidateQueries({ queryKey: pendingOperationKey });
      queryClient.invalidateQueries({ queryKey: operationStatusKey });
      await Promise.all([refetchFolio(), refetchEmittedInvoices()]);
      toast({ title: "Podés corregir los datos", description: "No se emitió ni cobró nada. Revisá el receptor y el comprobante antes de confirmar nuevamente." });
    },
    onError: (error: any, _variables, context) => {
      if (context?.version === viewScope.current.version) setSubmitError(parseApiError(error));
    },
  });
  const { data: billingConfig } = useQuery<any>({ queryKey: ["/api/billing/config"], queryFn: async () => (await apiRequest("GET", "/api/billing/config")).json(), enabled: open });
  const { data: posConfigs = [] } = useQuery<any[]>({ queryKey: ["/api/pos-configs"], queryFn: async () => (await apiRequest("GET", "/api/pos-configs")).json(), enabled: open });
  const { data: companies = [] } = useQuery<any[]>({ queryKey: ["/api/companies"], enabled: open });
  const { data: agencies = [] } = useQuery<any[]>({ queryKey: ["/api/agencies"], enabled: open });
  const { data: chargeTypesData = [] } = useQuery<ChargeType[]>({
    queryKey: ["/api/charge-types"],
    enabled: open,
  });

  // Emitted fiscal invoices for this reservation (for NC flow)
  const { data: emittedInvoices = [], isLoading: invoicesLoading, refetch: refetchEmittedInvoices } = useQuery<any[]>({
    queryKey: ["/api/reservations", String(reservationId), "invoices"],
    queryFn: async () => {
      const res = await fetch(`/api/reservations/${reservationId}/invoices`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    },
    enabled: open && !!reservationId,
  });
  const previousGroupAttempt=submission.current!.pending(reservationId);
  const canChooseGroupBillingAction=!!folio?.groupId && ['FA','FB','FC','FM','FMB'].includes(tipo);
  // A retry always retains the original fiscal request and payment plan.
  const invoiceOnly=closedStayOnly || (canChooseGroupBillingAction && (previousGroupAttempt
    ? previousGroupAttempt.invoiceRequest?.groupDocumentationOnly===true
    : groupBillingAction==='invoice_only'));
  const safeEmittedInvoices = Array.isArray(emittedInvoices) ? emittedInvoices : [];
  const groupAccount=useQuery<any>({queryKey:['group-room-account',String(reservationId)],enabled:open&&!!folio?.groupId,queryFn:async()=>(await apiRequest('GET',`/api/reservations/${reservationId}/group-account`)).json()});
  const coverageInvoices=useMemo(()=>{const amounts=groupAccount.data?.groupCoverage||{};return Object.keys(amounts).length?[...safeEmittedInvoices,{id:'group-coverage',tipo_comprobante:'FB',estado:'emitida',monto_total:Object.values(amounts).reduce((n:number,v:any)=>n+Number(v),0),source_charge_ids:Object.keys(amounts),source_charge_amounts:amounts}]:safeEmittedInvoices;},[emittedInvoices,groupAccount.data]);

  const { data: emittedCreditNotes = [], refetch: refetchEmittedCreditNotes } = useQuery<any[]>({
    queryKey: ["/api/reservations", String(reservationId), "credit-notes"],
    queryFn: async () => {
      const res = await fetch(`/api/reservations/${reservationId}/credit-notes`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    },
    enabled: open && !!reservationId,
  });

  // Remaining transferable amounts per source item (re-fetched after each transfer)
  const { data: transferRemaining, refetch: refetchTransferRemaining } = useQuery<{
    accommodation: number;
    charges: Record<string, number>;
  }>({
    queryKey: ["/api/reservations", String(reservationId), "transfer-remaining"],
    queryFn: async () => {
      const res = await fetch(`/api/reservations/${reservationId}/transfer-remaining`);
      if (!res.ok) return { accommodation: 0, charges: {} };
      return res.json();
    },
    enabled: open && !!reservationId,
  });

  // On open: reset step and mark folio as not-yet-initialized for this session
  useEffect(() => {
    if (open) {
      const legacy = submission.current!.pending(reservationId);
      if (legacy?.accountCheckout) {
        const migrated = accountSubmission.current!.prepareAccountCheckout(reservationId, legacy.accountCheckout);
        if ((['operationId','entityType','entityId','expectedBalance','entityName'] as const).every(key=>migrated.accountCheckout?.[key]===legacy.accountCheckout![key])) submission.current!.complete(reservationId);
      }
      setHasPendingSubmission(!!submission.current!.pending(reservationId));
      setHasPendingAccountCheckout(!!accountSubmission.current!.pending(reservationId));
      setCheckoutAccountKey(''); setStandaloneAccountCheckout(false);
      setCheckoutReviewBalance(null); setOperationalFiscalUnresolved(false); continueDepartureAfterRecovery.current = false; forceOperationalDepartureReview.current=false;
      setShowAccountCheckoutWarning(false);
      setStep(1);
      billingRecipientTouched.current = false;
      setShowCreateCompany(false);
      setDoCheckout(!closedStayOnly);
      setGroupBillingAction(closedStayOnly ? 'invoice_only' : 'collect_and_invoice');
      setGroupNewMoneyConfirmed(false);
      setEmittedInvoice(null);
      setCheckoutDone(false);
      setCheckoutFailed(false);
      setRecoveryPendingWork(null);
      setPaymentRegistered(false);
      setCollectionReceiptPath(null);
      setIsSubmitting(false);
      setSubmitError(null);
      selectionValue.current = new Set();
      setSelectionState(new Set());
      setSelectionError(null);
      setChargesOpen(false);
      setItemDescriptions({});
      setEditingId(null);
      setEditingValue("");
      setPaymentRows([{ id: newRowId(), amount: "", method: "efectivo", reference: "", retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "" }]);
      setSplitBalanceChanged(false);
      setInvoiceObservations("");
      setShowDiscount(false); setDiscountValue(""); setDiscountReason("");
      setApplyReleasedCredit(!readOnlyStay);
      setShowCreditDetail(false);
      const key = settlementOperationKey(reservationId);
      const persisted = typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
      const operationId = persisted || newSettlementOperationId();
      if (typeof window !== "undefined") window.sessionStorage.setItem(key, operationId);
      setCreditOperationId(operationId);
      setSaleCondition(postCheckoutOnly ? "cuenta_corriente" : "contado");
      setTransferDialogOpen(false);
      setTransferCharge(null);
      setRestaurantVoucher(null);
      setShowBulkTransfer(false);
      setShowPartialWarning(false);
      setShowCollectionWarning(false);
      setRevertCharge(null);
      setRevertDialogOpen(false);
      setNcDialogOpen(false);
      setNdDialogOpen(false);
      folioInitializedRef.current = false;
    }
  }, [open, reservationId, postCheckoutOnly, closedStayOnly]);

  // When folio loads or balance changes: sync selected items and payment amount.
  //
  // Initial load (folioInitializedRef = false): full reset — select all billable
  // items and create a fresh single payment row for the full balance.
  //
  // Subsequent re-fetches (folioInitializedRef = true, triggered by NC/ND/reversal
  // actions inside the dialog): keep the user's existing payment rows (method,
  // reference, etc.) but update the amount so the row always reflects the current
  // balance.  If the user split into multiple rows we leave them untouched and let
  // the saldoRestante indicator surface any mismatch — they can adjust manually.
  useEffect(() => {
    if (!folio || !open || invoicesLoading) return;

    if (!folioInitializedRef.current) {
      // ── Initial load ────────────────────────────────────────────────────────
      folioInitializedRef.current = true;

      const eligibleIds = getAllBillableFolioItems(folio).map(item => item.id);
      let allIds: Set<string>;
      try {
        const frozen = pendingPrefacturaSourceIds(submission.current!.pending(reservationId));
        const saved = readPrefacturaSelection(window.sessionStorage, reservationId);
        allIds = frozen !== null ? new Set(frozen)
          : postCheckoutOnly ? new Set(eligibleIds)
          : retainedPrefacturaSelection(saved ?? eligibleIds, eligibleIds);
        setSelectedIds(allIds);
      } catch (error) {
        setSelectionError((error as Error).message);
        return;
      }

      const initialItems = getSelectedFolioItems(allIds, folio);
      const initialBalance = getSelectedFolioBalance(
        initialItems,
        initialItems,
        getAvailableReservationAdvancePayments(folio.payments || [], safeEmittedInvoices),
      );
      if (initialBalance > 0.01) {
        setPaymentRows([{
          id: newRowId(), amount: String(initialBalance.toFixed(2)), method: "efectivo",
          reference: "", retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "",
        }]);
      }
    } else {
      // ── Re-fetch after NC / ND / reversal ───────────────────────────────────
      // Also re-sync selected items in case new charges appeared or were voided.
      // Update payment amount only when there is exactly one payment row so we
      // do not silently discard a custom multi-row split the user already set up.
      // When the user has multiple rows we leave them untouched and instead show
      // a visible notice so staff know they need to re-balance their split.
      setPaymentRows(prev => {
        if (prev.length === 1) {
          return [{
            ...prev[0],
            amount: prev[0].amount,
          }];
        }
        // Multiple rows — flag the mismatch but leave amounts intact.
        // Only show the warning when there is actually a balance to re-split;
        // if the balance is now zero (e.g. after a full NC) the warning is misleading.
        if (prev.some(row => (parseFloat(row.amount) || 0) > 0)) setSplitBalanceChanged(true);
        return prev;
      });
    }
  // A refetch must never reselect an already invoiced item or overwrite the
  // selection-specific payment allocation shown to the user.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folio?.balance, open, invoicesLoading, safeEmittedInvoices]);

  // When reservation loads: auto-fill client data. A linked company/agency
  // is the natural starting point (reception shouldn't have to re-pick and
  // re-type data the reservation already has) — but it's still just the
  // initial guess, never locked: handleBillingTargetChange lets reception
  // switch to the guest (or back) at any time.
  useEffect(() => {
    if (!reservation || !open || billingRecipientTouched.current) return;
    // The reservation's own company/agency link takes priority (it's what
    // reception explicitly chose for this stay), but falls back to whatever
    // the guest's own profile has on file — otherwise a guest with a company
    // set on their profile, but not re-picked when this particular reservation
    // was created, would never see it offered here at all.
    const g = reservation.guest as any;
    const hasCompany = !!(reservation.companyId || (reservation as any).company?.id || g?.companyId);
    const hasAgency = !!(reservation.agencyId || (reservation as any).agency?.id || g?.agencyId);
    const preferredTarget = hasCompany ? "company" : hasAgency ? "agency" : "guest";
    fillFromReservation(reservation, "init", preferredTarget);
  // companies.length/agencies.length (not the array refs) re-run this once
  // those lists finish loading, so a guest-profile company/agency picked up
  // this way isn't lost to the fetch still being in flight on first render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservation?.id, open, companies.length, agencies.length]);

  // Auto-suggest default POS. En homologación hay un único PV válido (el
  // dedicado a pruebas, separado del de producción a propósito) — nunca se
  // ofrece ni se sugiere otro. Fuera de homologación, se prioriza el PV con
  // el que el usuario inició la sesión (localStorage, el mismo que muestra
  // la barra superior) antes que el configurado en Facturación o el primero
  // de la lista: facturar con el PV de Recepción activo, no con uno
  // arbitrario, es lo esperable. Falls back a billing_config.puntoVenta
  // cuando pos_configs no tiene filas activas para matchear — antes, ese
  // fallback solo se probaba si pos_configs estaba vacía del todo, así que
  // con filas inactivas o sin match quedaba en blanco para siempre.
  useEffect(() => {
    if (!open || !billingConfig) return;
    const pending = submission.current!.pending(reservationId);
    if (pending) {
      const originalPoint = pending.invoiceRequest?.puntoVentaOverride;
      if (originalPoint != null) setPuntoVenta(String(originalPoint));
      return;
    }
    const options = billingPointOptions(billingConfig, posConfigs, !["FA","FB","FC","FT","FM","FMB"].includes(tipo));
    if (options.some(point => String(point.numero) === puntoVenta)) return;
    const sessionPoint = Number(localStorage.getItem("maranPosNumero"));
    const preferred = options.find(point => point.numero === sessionPoint)
      || options.find(point => point.numero === billingConfig.puntoVenta) || options[0];
    setPuntoVenta(preferred ? String(preferred.numero) : "");
  }, [open, reservationId, billingConfig, posConfigs, puntoVenta, hasPendingSubmission, tipo]);

  function fillFromReservation(
    res: ReservationWithDetails,
    _source: string,
    preferredTarget?: "guest" | "company" | "agency",
  ) {
    const g = res.guest as any;
    // Falls back to the guest's own profile company/agency when this
    // particular reservation wasn't created with one explicitly linked.
    const comp = (res.company as any) ?? (g?.companyId ? companies.find((c: any) => String(c.id) === String(g.companyId)) : undefined);
    const ag = (res.agency as any) ?? (g?.agencyId ? agencies.find((a: any) => String(a.id) === String(g.agencyId)) : undefined);

    if (preferredTarget === "guest" && g) {
      const isJuridica = g.tipoPersona === "juridica";
      const name = isJuridica ? (g.firstName || "") : [g.lastName, g.firstName].filter(Boolean).join(" ");
      const rawCuit = cleanIdentifier(g.cuilCuit).replace(/\D/g, "").slice(0, 11);
      const cuitVal = rawCuit.length <= 2 ? rawCuit : rawCuit.length <= 10
        ? `${rawCuit.slice(0,2)}-${rawCuit.slice(2)}`
        : `${rawCuit.slice(0,2)}-${rawCuit.slice(2,10)}-${rawCuit[10]}`;
      const dniVal = !rawCuit ? cleanIdentifier(g.documentNumber) : "";
      const condVal = normalizeVatCondition(g.vatCondition);
      setBillingTarget("guest");
      setBillingEntityId(String(g.id || res.guestId || ""));
      setRazonSocial(name);
      setCuit(cuitVal);
      setDni(dniVal);
      setCondicionIva(condVal);
      setDomicilio([g.direccion, g.localidad].filter(Boolean).join(", "));
      setDocumentType(g.documentType || (cuitVal ? "CUIT" : "DNI"));
      setNationality(g.nationality || "");
      setNationalityCode(g.nationalityCode || "");
      setSaleCondition(postCheckoutOnly || g.condicionVentaPredeterminada === "cuenta_corriente" ? "cuenta_corriente" : "contado");
      setTipo(suggestTipo(cuitVal, condVal));
    } else if (comp) {
      setBillingTarget("company");
      setBillingEntityId(String(comp.id || res.companyId || ""));
      applyEntity(comp, "company");
    } else if (ag) {
      setBillingTarget("agency");
      setBillingEntityId(String(ag.id || res.agencyId || ""));
      applyEntity(ag, "agency");
    } else if (g) {
      setBillingTarget("guest");
      setBillingEntityId(String(g.id || res.guestId || ""));
      const isJuridica = g.tipoPersona === "juridica";
      const name = isJuridica ? (g.firstName || "") : [g.lastName, g.firstName].filter(Boolean).join(" ");
      const rawCuit = cleanIdentifier(g.cuilCuit).replace(/\D/g, "").slice(0, 11);
      const cuitVal = rawCuit.length <= 2 ? rawCuit : rawCuit.length <= 10
        ? `${rawCuit.slice(0,2)}-${rawCuit.slice(2)}`
        : `${rawCuit.slice(0,2)}-${rawCuit.slice(2,10)}-${rawCuit[10]}`;
      const dniVal = !rawCuit ? cleanIdentifier(g.documentNumber) : "";
      const condVal = normalizeVatCondition(g.vatCondition);
      setRazonSocial(name);
      setCuit(cuitVal);
      setDni(dniVal);
      setCondicionIva(condVal);
      setDomicilio([g.direccion, g.localidad].filter(Boolean).join(", "));
      setDocumentType(g.documentType || (cuitVal ? "CUIT" : "DNI"));
      setNationality(g.nationality || "");
      setNationalityCode(g.nationalityCode || "");
      setSaleCondition(postCheckoutOnly || g.condicionVentaPredeterminada === "cuenta_corriente" ? "cuenta_corriente" : "contado");
      setTipo(suggestTipo(cuitVal, condVal));
    }
  }

  function applyEntity(e: any, type: "company" | "agency") {
    const rs = e.razonSocial || e.nombreFantasia || "";
    const rawCuit = cleanIdentifier(e.cuilCuit).replace(/\D/g, "").slice(0, 11);
    const cuitVal = rawCuit.length <= 2 ? rawCuit : rawCuit.length <= 10
      ? `${rawCuit.slice(0,2)}-${rawCuit.slice(2)}`
      : `${rawCuit.slice(0,2)}-${rawCuit.slice(2,10)}-${rawCuit[10]}`;
    const condVal = normalizeVatCondition(e.condicionIva || (cuitVal ? "responsable_inscripto" : "consumidor_final"));
    const dom = e.domicilio || e.direccion || "";
    setRazonSocial(rs);
    setCuit(cuitVal);
    setDni("");
    setCondicionIva(condVal);
    setDomicilio(dom);
    setDocumentType("CUIT");
    setNationality("");
    setNationalityCode("");
    setSaleCondition(postCheckoutOnly || e.condicionVentaPredeterminada === "cuenta_corriente" ? "cuenta_corriente" : "contado");
    setTipo(suggestTipo(cuitVal, condVal));
  }

  function handleBillingTargetChange(target: "guest" | "company" | "agency") {
    billingRecipientTouched.current = true;
    setSubmitError(null);
    setBillingTarget(target);
    setBillingEntityId("");
    if (target === "guest" && reservation) {
      fillFromReservation(reservation, "target_change", "guest");
    } else {
      setRazonSocial(""); setCuit(""); setDni(""); setCondicionIva("Consumidor Final"); setDomicilio("");
      setDocumentType(""); setNationality(""); setNationalityCode("");
      setTipo("FB");
    }
  }

  function handleEntitySelect(id: string, entityType: "company" | "agency") {
    billingRecipientTouched.current = true;
    setSubmitError(null);
    setBillingEntityId(id);
    const list = entityType === "company" ? companies : agencies;
    const entity = list.find((e: any) => String(e.id) === id);
    if (entity) applyEntity(entity, entityType);
  }

  const createBillingCompany = useMutation({
    mutationFn: async (company: InsertCompany): Promise<Company> => {
      const response = await apiRequest('POST', '/api/companies', company);
      const created = await response.json();
      if (!created?.id) throw new Error('La empresa no devolvió una identificación válida. Actualizá el listado antes de reintentar.');
      return created;
    },
    onSuccess: (company) => {
      billingRecipientTouched.current = true;
      queryClient.setQueryData<any[]>(['/api/companies'], current => [...(Array.isArray(current) ? current.filter(c => String(c.id) !== String(company.id)) : []), company]);
      setBillingTarget('company'); setBillingEntityId(String(company.id)); applyEntity(company, 'company');
      setSubmitError(null); setShowCreateCompany(false);
      void queryClient.invalidateQueries({ queryKey: ['/api/companies'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/companies/search'] });
      toast({ title: 'Empresa creada y seleccionada' });
    },
    onError: (error: Error) => {
      let message = error.message;
      try { const body = JSON.parse(message.slice(message.indexOf('{'))); message = typeof body.error === 'string' ? body.error : body.error?.message || message; } catch {}
      toast({ title: 'No se pudo crear la empresa', description: message, variant: 'destructive' });
    },
    onSettled: () => { companyCreationPending.current = false; },
  });

  const correctExemptRejection = useMutation({
    onMutate: () => ({ version: viewScope.current.version }),
    mutationFn: async () => {
      if (!submission.current!.acquire()) throw new Error("Hay otra operación en curso");
      try {
        const attempt = submission.current!.pending(reservationId);
        const operationId = attempt?.invoiceRequest?.creditOperationId || (serverAttempt?.recoverable ? serverAttempt.operationId : null);
        if (!operationId || attempt?.invoice) throw new Error("No hay un intento fiscal corregible");
        if (folioLoading || !folioInitializedRef.current) throw new Error("Esperá a que termine de cargar el folio antes de corregir.");
        if (attempt && (!attempt.payments.length || attempt.payments.some(p => !["efectivo", "tarjeta_credito", "tarjeta_debito", "transferencia", "mercadopago"].includes(p.method)))) throw new Error("Este intento requiere revisar sus formas de pago antes de corregirlo.");
        return await (await apiRequest("POST", `/api/billing/reservations/${reservationId}/operations/${operationId}/correct-exempt-rejection`, { serverRecovery: !attempt })).json();
      } finally { submission.current!.release(); }
    },
    onSuccess: async (result, _variables, context) => {
      if (context?.version !== viewScope.current.version) return;
      if (result?.discarded !== true) return;
      const original = submission.current!.pending(reservationId);
      if (original && original.invoiceRequest?.creditOperationId !== result.operationId && result.operationId) throw new Error("La operación pendiente cambió. Actualizá el folio.");
      const request = original?.invoiceRequest || result.review;
      if (!request) throw new Error("No se pudieron recuperar los datos originales. Actualizá el folio.");
      const recipient = request.cliente || {};
      if (original) submission.current!.complete(reservationId);
      queryClient.setQueryData(rejectedAttemptKey, { attempt: null });
      setRazonSocial(recipient.razonSocial || ""); setCuit(recipient.cuit || ""); setDni(recipient.dni || ""); setDomicilio(recipient.domicilio || "");
      if (result.correctedCompanyId) { setBillingTarget("company"); setBillingEntityId(String(result.correctedCompanyId)); }
      if (request.puntoVentaOverride) setPuntoVenta(String(request.puntoVentaOverride));
      setInvoiceObservations(request.observaciones || ""); if (original) setDoCheckout(original.checkoutRequested); setSaleCondition("contado");
      if (Array.isArray(request.sourceChargeIds)) setSelectedIds(new Set(request.sourceChargeIds.map(String)));
      setPaymentRows((original?.payments || result.review.payments).map((p: any) => ({ id: newRowId(), amount: String(p.amount), method: p.method as PaymentMethod, reference: p.reference || "", retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "" })));
      const next = newSettlementOperationId();
      window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
      setCreditOperationId(next); setHasPendingSubmission(false); setSubmitError(null);
      billingRecipientTouched.current = true;
      setCondicionIva("Exento"); setTipo("FB");
      await queryClient.invalidateQueries({ queryKey: ["/api/companies"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/reservations", reservationId] });
      toast({ title: "Rechazo verificado: revisar Factura B", description: "ARCA no autorizó el intento A. Se conserva el historial; no se emitió ni cobró. Revisá los datos antes de confirmar." });
    },
    onError: (error: Error, _variables, context) => {
      if (context?.version === viewScope.current.version) setSubmitError(parseApiError(error));
    },
  });
  const pendingFiscalAttempt = hasPendingSubmission ? submission.current!.pending(reservationId) : null;
  const canCorrectExemptRejection = !pendingFiscalAttempt?.invoice &&
    ["FA", "FM"].includes(pendingFiscalAttempt?.invoiceRequest?.tipoComprobante) &&
    String(pendingFiscalAttempt?.invoiceRequest?.cliente?.condicionIva || "").toLowerCase() === "exento" || (!pendingFiscalAttempt && !!serverAttempt?.recoverable);

  const addChargePresets = [
    ...chargeTypesData.map(ct => ({ id: ct.id,hospitalityRules:ct.hospitalityRules||[],label: ct.label, description: ct.description, amount: String(ct.defaultAmount), category: ct.category, allowPriceEdit: ct.allowPriceEdit ?? false })),
    { id: "manual",hospitalityRules:[],label: "Cargo editable", description: "", amount: "", category: "otros", allowPriceEdit: true },
  ];

  function handleAddChargePresetSelect(id: string) {
    setAddChargePresetId(id);
    setAddChargeHospitalityQty(1);
    const preset = addChargePresets.find(p => p.id === id);
    if (!preset) return;
    setAddChargeDescription(preset.description || preset.label);
    setAddChargeAmount(preset.amount);
    setAddChargeCategory(preset.category);
  }

  async function handleAddCharge() {
    if (!addChargeDescription.trim() || !addChargeAmount || parseFloat(addChargeAmount) <= 0) {
      toast({ title: "Completá la descripción y un monto mayor a 0", variant: "destructive" });
      return;
    }
    setIsAddingCharge(true);
    try {
      const scope = viewScope.current.version;
      const preset=addChargePresets.find(p=>p.id===addChargePresetId);
      const qty=preset?.hospitalityRules?.length?addChargeHospitalityQty:1;
      const response = await apiRequest("POST", "/api/charges", chargeHospitality.payload({
        description: addChargeDescription.trim(),
        amount: qty===1?addChargeAmount:(Number(addChargeAmount)*qty).toFixed(2),
        category: addChargeCategory,
        reservationId,
        date: getLocalToday(),
      },preset,qty));
      const created = await response.json();
      if (scope !== viewScope.current.version) return;
      if (!created?.id) throw new Error("El cargo se guardó, pero no se pudo identificar. Actualizá el folio antes de continuar.");
      setSelectedIds(previous => new Set([...previous, String(created.id)]));
      await refetchFolio();
      if (scope !== viewScope.current.version) return;
      toast({ title: "Cargo agregado", description: "Se sumó al folio de esta habitación." });
      chargeHospitality.reset();setAddChargeHospitalityQty(1);
      queryClient.invalidateQueries({predicate:q=>typeof q.queryKey[0]==='string'&&q.queryKey[0].startsWith('/api/hospitality/included-services')});
      setShowAddCharge(false);
      setAddChargePresetId("manual");
      setAddChargeDescription("");
      setAddChargeAmount("");
      setAddChargeCategory("otros");
    } catch (err: any) {
      toast({ title: parseApiError(err), variant: "destructive" });
    } finally {
      setIsAddingCharge(false);
    }
  }

  // Clear the split-balance warning whenever rows drop to a single entry,
  // regardless of which action caused the transition (removeRow, method change, etc.)
  useEffect(() => {
    if (paymentRows.length === 1) setSplitBalanceChanged(false);
  }, [paymentRows.length]);

  // Payment row helpers
  function updateRow(id: string, field: keyof PaymentRow, value: any) {
    setSubmitError(null);
    setPaymentRows(prev => prev.map(r => r.id === id ? { ...r, [field]: value } : r));
    // Any edit to an amount row dismisses the split-balance-changed notice
    if (field === "amount") setSplitBalanceChanged(false);
  }
  function addRow() {
    setPaymentRows(prev => {
      const nextMethod = (Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[])
        .find(method => !prev.some(row => row.method === method));
      if (!nextMethod) {
        toast({ title: "Ya se agregaron todas las formas de cobro disponibles", variant: "destructive" });
        return prev;
      }
      return [...prev, {
      id: newRowId(), amount: "", method: nextMethod, reference: "",
      retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "",
      }];
    });
  }
  function removeRow(id: string) {
    setPaymentRows(prev => {
      if (prev.length <= 1) return prev;
      const next = prev.filter(r => r.id !== id);
      if (next.length === 1) setSplitBalanceChanged(false);
      return next;
    });
  }

  // Computed totals. All downstream operations use this same selected-item
  // projection so changing the fiscal recipient cannot change the amount.
  const originalBillableItems = folio
    ? getAllBillableFolioItems(folio, itemDescriptions)
    : [];
  const invoicedAmountsByCharge = expandChargeUnitCoverage(expandAccommodationCoverage(getInvoicedAmountsByCharge(coverageInvoices, closedStayOnly),folio?.accommodationNights||[]), (folio?.charges||[]).flatMap(chargeUnits));
  const remainingAmountsByCharge = getRemainingChargeAmounts(
    originalBillableItems,
    invoicedAmountsByCharge,
  );
  const vatBasis: TourismVatBasis | undefined = folio?.tourismVat ?? (String(reservation?.source || '').toLowerCase() === 'ota' || reservation?.externalReservationId
    ? { origin: 'ota', status: 'unconfirmed' } : undefined);
  const retainedVatConfirmation = submission.current!.pending(reservationId)?.invoiceRequest?.tourismVatConfirmation as TourismVatConfirmation | undefined;
  const vatConfirmation = otaVatTreatment ? { treatment: otaVatTreatment, reason: otaVatReason } : retainedVatConfirmation;
  let tourismVatError = '';
  const applyFacturaTNetAmount = (items: SelectedFolioItem[]): SelectedFolioItem[] => {
    if (tipo !== 'FT') return items;
    try {
      return items.map(item => ({ ...item, amount: tourismVatQuote(item.id, item.amount, vatBasis, vatConfirmation).netCents / 100 }));
    } catch (error) { tourismVatError = (error as Error).message; return items; }
  };
  const selectedGrossItems = folio
    ? getSelectedFolioItems(selectedIds, folio, itemDescriptions, remainingAmountsByCharge)
    : [];
  const selectedItemsBeforeDiscount = applyFacturaTNetAmount(selectedGrossItems);
  const allBillableItems = applyFacturaTNetAmount(folio
    ? getAllBillableFolioItems(folio, itemDescriptions, remainingAmountsByCharge)
    : []);
  const availableAdvancePayments = invoiceOnly?[]:getAvailableReservationAdvancePayments(
    folio?.payments || [],
    safeEmittedInvoices,
  );
  let checkoutDiscount: ReturnType<typeof calculateCheckoutDiscount> | null = null;
  let discountError = "";
  if (showDiscount) {
    try {
      checkoutDiscount = calculateCheckoutDiscount(
        Object.fromEntries(selectedItemsBeforeDiscount.map(item => [item.id, item.amount])),
        { type: discountType, value: Number(discountValue.replace(",", ".")), reason: discountReason });
    } catch (error) { discountError = (error as Error).message; }
  }
  const selectedItems = selectedItemsBeforeDiscount.map(item => ({ ...item,
    amount: Number((item.amount - (checkoutDiscount?.sourceAmounts[item.id] || 0)).toFixed(2)) }));
  const totalSelected = getSelectedFolioTotal(selectedItems);
  const selectedPaymentApplications = buildAppliedPaymentApplications(
    applyReleasedCredit ? availableAdvancePayments : [],
    totalSelected,
  );
  const selectedAlreadyPaid = Number(selectedPaymentApplications
    .reduce((sum, application) => sum + application.amount, 0)
    .toFixed(2));
  const appliedCreditForSelection = selectedAlreadyPaid;
  const selectedBalance = invoiceOnly?0:Number(Math.max(0, totalSelected - selectedAlreadyPaid).toFixed(2));
  const selectedSourceIds = selectedItems.map(item => item.id);
  // Uninvoiced advances are linked after emission. Advances released by an NC
  // keep the original invoice reference as immutable fiscal history.
  const selectedAdvancePaymentIds = selectedPaymentApplications
    .filter(application => !application.releasedFromCreditedInvoice && application.paymentId != null)
    .map(application => application.paymentId!);
  const creditedAdvanceReapplications = selectedPaymentApplications
    .filter(application => application.releasedFromCreditedInvoice && application.paymentId != null)
    .map(application => ({
      paymentId: application.paymentId!,
      amount: application.amount,
    }));

  const preparedPayments = paymentRows.reduce((acc, r) => {
    const net = parseFloat(r.amount) || 0;
    const ret = r.retencionEnabled ? (parseFloat(r.retencionMonto) || 0) : 0;
    return acc + net + ret;
  }, 0);

  const totalPayments = selectedBalance > 0.01 ? preparedPayments : 0;
  const saldoRestante = selectedBalance - totalPayments;
  const invoiceAmount = invoiceOnly ? totalSelected : saleCondition === "cuenta_corriente"
    ? totalSelected
    : Math.min(totalSelected, selectedAlreadyPaid + totalPayments);
  const invoiceItemsToEmit = projectItemsToInvoiceAmount(selectedItems, invoiceAmount);
  const invoiceSourceAmounts = Object.fromEntries(invoiceItemsToEmit.map(item => [item.id, item.amount]));
  const invoiceSourceIds = invoiceItemsToEmit.map(item => item.id);
  const tourismVatGrossAmounts = tipo === 'FT' && !tourismVatError
    ? Object.fromEntries(invoiceItemsToEmit.map(item => {
      const gross = selectedGrossItems.find(source => source.id === item.id)!.amount;
      return [item.id, tourismVatPortion(tourismVatQuote(item.id, gross, vatBasis, vatConfirmation), item.amount).grossCents / 100];
    })) : undefined;
  const isFiscalTipo = !NON_FISCAL.has(tipo);
  useEffect(() => {
    if (tipo === "FT" || NON_FISCAL.has(tipo)) setShowDiscount(false);
  }, [tipo]);
  const isFacturaA = tipo === "FA" || tipo === "FM";
  const facturaANeedsCuit = isFacturaA && cuit.replace(/\D/g, "").length !== 11;
  const ambiente: string = billingConfig?.arcaAmbiente ?? "ficticio";

  // Description editing helpers
  function startEdit(id: string, current: string) {
    setEditingId(id);
    setEditingValue(current);
  }
  function saveEdit() {
    if (editingId) {
      setItemDescriptions(prev => ({ ...prev, [editingId]: editingValue }));
      setEditingId(null);
    }
  }

  // Cash settlement does not mean fiscal settlement: a fully paid folio with
  // an unbilled advance must still allow an invoice. Only block a new invoice
  // when every billable source has no amount left to invoice.
  //
  // This also covers a reservation with nothing to invoice in the first
  // place (e.g. a $0 room rate and no extra charges): originalBillableItems
  // is empty, .every() on it is vacuously true, and operationalBalance is
  // already 0 — so the same "nothing left to do but check out" path applies.
  // `!!folio` keeps this false while the folio query is still loading (both
  // originalBillableItems and operationalBalance default to empty/0 before
  // data arrives), so the "Dar check-out" button never flashes enabled for a
  // reservation that turns out to actually have charges.
  const operationalBalance = folio?.financialSummary?.operationalFolioBalance
    ?? Math.max(0, Number(folio?.balance || 0));
  const alreadyPaidAndInvoiced = !!folio
    && Math.round(Number(operationalBalance) * 100) <= 0
    && originalBillableItems.every((item) => (remainingAmountsByCharge[item.id] || 0) <= 0.01);
  // Departure and fiscal issuance are separate operations. Never use the
  // selected invoice amount or available credit as proof of a paid stay.
  const checkoutBalance = Number(folio?.financialSummary?.operationalFolioBalance ?? folio?.balance);
  const checkoutBalanceCents = Math.round(checkoutBalance * 100);
  const accountCheckoutAttempt = hasPendingAccountCheckout ? accountSubmission.current!.pending(reservationId)?.accountCheckout : undefined;
  const pendingDepartureRecovery = hasPendingSubmission && !!submission.current!.pending(reservationId)?.checkoutDebtAccount;
  const canCheckoutWithoutCollection = mode === "checkout" && !!folio && Number.isSafeInteger(checkoutBalanceCents) && checkoutBalanceCents <= 0 && !accountCheckoutAttempt && !pendingDepartureRecovery;
  const canTransferCheckout = mode === 'checkout' && !!folio && Number.isSafeInteger(checkoutBalanceCents) && checkoutBalanceCents > 0;
  const accountCheckoutOnly = mode === "checkout" && doCheckout && !!folio && !folio.groupId &&
    saleCondition === "cuenta_corriente" && checkoutBalanceCents > 0 && allBillableItems.length === 0 &&
    (!hasPendingSubmission || !!accountCheckoutAttempt);
  const checkoutAccounts: {entityType:'guest'|'company'|'agency';entityId:string;entityName:string}[] = [];
  if (reservation?.guestId) checkoutAccounts.push({entityType:'guest',entityId:reservation.guestId,entityName:`${(reservation.guest as any)?.firstName || ''} ${(reservation.guest as any)?.lastName || ''}`.trim() || 'Huésped de la reserva'});
  if (reservation?.companyId) checkoutAccounts.push({entityType:'company',entityId:reservation.companyId,entityName:companies.find(c=>String(c.id)===reservation.companyId)?.razonSocial || (reservation as any).company?.razonSocial || 'Empresa de la reserva'});
  if (reservation?.agencyId) checkoutAccounts.push({entityType:'agency',entityId:reservation.agencyId,entityName:agencies.find(a=>String(a.id)===reservation.agencyId)?.name || 'Agencia de la reserva'});
  if (billingEntityId && !checkoutAccounts.some(a=>a.entityType===billingTarget && a.entityId===billingEntityId)) checkoutAccounts.push({entityType:billingTarget,entityId:billingEntityId,entityName:razonSocial || 'Entidad seleccionada'});
  const checkoutAccount = checkoutAccounts.find(a=>`${a.entityType}:${a.entityId}`===checkoutAccountKey) || checkoutAccounts.find(a=>a.entityType===billingTarget && a.entityId===billingEntityId) || checkoutAccounts[0];
  const accountCheckoutAmount = accountCheckoutAttempt ? Number(accountCheckoutAttempt.expectedBalance) : checkoutReviewBalance ?? checkoutBalanceCents / 100;
  const accountCheckoutName = accountCheckoutAttempt?.entityName || checkoutAccount?.entityName || razonSocial || "la entidad elegida";
  const standaloneCheckoutReview = standaloneAccountCheckout || accountCheckoutOnly || !!accountCheckoutAttempt;
  const reviewedAccountName = standaloneCheckoutReview ? accountCheckoutName : razonSocial || "la entidad de facturación";
  const showAccountTransferChoice = !standaloneCheckoutReview || (!folio?.groupId && accountCheckoutAmount > 0);

  async function requestBalanceCheckout() {
    if(accountCheckoutAttempt)forceOperationalDepartureReview.current=true;
    if (!submission.current!.acquire()) return;
    const scope = viewScope.current.version;
    const assertActive = () => {
      if (!viewScope.current.open || viewScope.current.version !== scope) throw new Error("La reserva abierta cambió. No se cerrará otra estadía.");
    };
    setIsSubmitting(true); setSubmitError(null);
    try {
      // Discover again at the action boundary, including attempts from another
      // computer. The existing recovery verifies and reuses the frozen intent.
      const discovered = await (await apiRequest('GET', `/api/billing/reservations/${reservationId}/pending-operation`)).json();
      assertActive();
      const pending = discovered.pending;
      setOperationalFiscalUnresolved(discovered.authorizationPending===true);
      if (pending && !pending.financiallyComplete && !(pending.stage === 'authorized' && pending.paymentConflicts?.length)) {
        const action = automaticPrefacturaAction(reservationId, pending.operationId, pending);
        const local = submission.current!.pending(reservationId);
        if (!action || (local && local.invoiceRequest?.creditOperationId !== pending.operationId) || (!local && !submission.current!.restore(reservationId, pending.attempt))) {
          throw new Error(pending.paymentConflictMessage || pending.message || 'No se pudo resolver automáticamente la operación fiscal pendiente. Se conserva para revisión; no se trasladó deuda ni se cerró la habitación.');
        }
        continueDepartureAfterRecovery.current = true;
        automaticRecoveryRuns.current.delete(`${scope}:${reservationId}:${pending.operationId}`);
        setAutomaticRecoveryError(null); setAutomaticRecoveryEpoch(value => value + 1);
        setHasPendingSubmission(true); setCreditOperationId(pending.operationId);
        await queryClient.invalidateQueries({queryKey:["/api/billing/reservations",String(reservationId),pending.operationId,"reception-status"]});
        return;
      }
      if(folio?.groupId){forceOperationalDepartureReview.current=false;setStandaloneAccountCheckout(true);setCheckoutReviewBalance(checkoutBalance);setShowAccountCheckoutWarning(true);return;}
      const result = await performConfirmedDeparture(null, assertActive);
      if (result) {
        await Promise.all(["/api/reservations", "/api/reservations/check-out", "/api/rooms", "/api/rooms/in-house", "/api/dashboard/departures", "/api/dashboard/stats", "/api/planning", "/api/housekeeping", "/api/folios"].map(key=>queryClient.invalidateQueries({queryKey:[key]})));
        assertActive();
        onCheckoutComplete?.(); onClose();
      }
    } catch (error) {
      if (viewScope.current.open && viewScope.current.version === scope) { setSubmitError(parseApiError(error)); forceOperationalDepartureReview.current=false; setOperationalFiscalUnresolved(true); setStandaloneAccountCheckout(true); setCheckoutReviewBalance(checkoutBalance); setShowAccountCheckoutWarning(true); }
    } finally {
      submission.current!.release();
      if (viewScope.current.open && viewScope.current.version === scope) setIsSubmitting(false);
    }
  }

  async function doAccountCheckout() {
    const scope = viewScope.current.version;
    const isCurrentView = () => viewScope.current.version === scope && viewScope.current.open;
    if (!submission.current!.acquire()) return;
    setIsSubmitting(true); setSubmitError(null);
    try {
      const previous = accountSubmission.current!.pending(reservationId);
      if (!previous) {
        if ((!accountCheckoutOnly && !canTransferCheckout) || !checkoutAccount) {
          throw new Error("Seleccioná el huésped, empresa o agencia que recibirá la deuda.");
        }
        accountSubmission.current!.prepareAccountCheckout(reservationId, { operationId: newSettlementOperationId(),
          entityType: checkoutAccount.entityType, entityId: checkoutAccount.entityId, expectedBalance: accountCheckoutAmount.toFixed(2),
          entityName: accountCheckoutName });
      }
      setHasPendingAccountCheckout(true);
      await accountSubmission.current!.run(reservationId, async (url, body) => {
        const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error || "No se pudo completar el cierre a Cuenta Corriente."), { notApplied: result.notApplied === true });
        return result;
      }, () => { if (!isCurrentView()) throw new Error("La reserva abierta cambió. El cierre original queda disponible para recuperarlo."); });
      accountSubmission.current!.complete(reservationId);
      await Promise.all(["/api/reservations", "/api/reservations/check-out", "/api/payments", "/api/rooms", "/api/rooms/in-house", "/api/dashboard/departures", "/api/dashboard/stats", "/api/planning", "/api/housekeeping", "/api/account-movements", "/api/account-summary", "/api/guests", "/api/folios"].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
      if (!isCurrentView()) return;
      setHasPendingAccountCheckout(false);
      toast({ title: "Check-out realizado", description: "El saldo quedó pendiente en la cuenta corriente seleccionada, sin cobro de Caja." });
      onCheckoutComplete?.(); onClose();
    } catch (error: any) {
      if (error.notApplied && accountSubmission.current!.pending(reservationId)?.accountCheckout) {
        accountSubmission.current!.complete(reservationId);
        if (isCurrentView()) setHasPendingAccountCheckout(false);
      }
      if (isCurrentView()) { setSubmitError(parseApiError(error)); void refetchFolio(); }
    } finally {
      submission.current!.release();
      if (isCurrentView()) setIsSubmitting(false);
    }
  }
  const checkoutOnly = useMutation({
    onMutate: () => ({ version: viewScope.current.version }),
    mutationFn: async () => {
      if (!canCheckoutWithoutCollection) throw new Error("Actualizá el saldo del folio antes de cerrar la estadía.");
      return (await apiRequest("POST", `/api/reservations/${reservationId}/check-out`, {requireSettled:true})).json();
    },
    onSuccess: async (_result, _variables, context) => {
      await Promise.all(["/api/reservations","/api/reservations/check-out","/api/dashboard/departures","/api/rooms","/api/rooms/in-house","/api/dashboard/stats","/api/planning","/api/housekeeping"].map(key=>queryClient.invalidateQueries({queryKey:[key]})));
      if (context?.version !== viewScope.current.version) return;
      onCheckoutComplete?.();
      onClose();
      toast({title:"Check-out realizado",description:"La estadía se cerró sin emitir comprobantes ni registrar nuevos cobros."});
    },
    onError: (error, _variables, context) => {
      if (context?.version !== viewScope.current.version) return;
      setSubmitError(parseApiError(error));
      void queryClient.invalidateQueries({queryKey:["/api/reservations",String(reservationId),"folio"]});
    },
  });
  // Distinguishes the two situations the banner/copy below needs to tell
  // apart: "there was something to bill and it's already settled" vs.
  // "there was never anything to bill" (e.g. a $0 room rate, no charges).
  const hasNothingToInvoice = !!folio && originalBillableItems.length === 0;

  // A source remains selectable after a partial invoice. It is disabled only
  // when its remaining amount reaches zero.
  const fullyInvoicedChargeIds = new Set<string>(
    originalBillableItems
      .filter((item) => (remainingAmountsByCharge[item.id] || 0) <= 0.01)
      .map((item) => item.id)
  );

  // An invoice query may resolve after the folio query. Remove its source
  // charges from the default selection instead of re-offering them on reload.
  useEffect(() => {
    if (!open || !folio || !folioInitializedRef.current || submission.current!.pending(reservationId)) return;
    setSelectedIds(previous => {
      const eligible = new Set(originalBillableItems.map(item => item.id));
      const next = new Set(Array.from(previous).filter(id => eligible.has(id) && !fullyInvoicedChargeIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  // emittedInvoices is the stable query result; fullyInvoicedChargeIds is rebuilt
  // on each render and must not itself be used as an effect dependency.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, emittedInvoices, groupAccount.data, folio]);

  useEffect(() => {
    const previous = submission.current!.pending(reservationId);
    if (!open || !folio || invoicesLoading || !hasPendingSubmission ||
        !receptionStatus?.financiallyComplete || !receptionStatus?.departureReopened ||
        previous?.invoiceRequest?.creditOperationId !== receptionStatus.operationId) return;
    // The original departure already committed before the stay was reopened.
    // Clear only its local recovery; preserve fiscal documents and ledger rows.
    // A new departure must use a fresh operation and the current folio balance.
    submission.current!.complete(reservationId);
    setHasPendingSubmission(false); setSubmitError(null); setCheckoutFailed(false);
    setSelectedIds(new Set(allBillableItems.map(item => item.id)));
    const next = newSettlementOperationId(); setCreditOperationId(next);
    window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
    void queryClient.invalidateQueries({ queryKey: pendingOperationKey });
    toast({ title: 'Operación anterior completada', description: 'La estadía fue reabierta. Revisá los cargos actuales para facturar o realizar un nuevo check-out.' });
  }, [open, reservationId, folio, invoicesLoading, hasPendingSubmission, receptionStatus]);

  // El desplegable de PV nunca debe quedar sin opciones: si no hay pos_configs
  // activas para este hotel (lo normal, es una feature opcional de multi-POR-área),
  // se ofrece igual el PV único de billing_config en vez de dejarlo vacío.
  // En homologación, los PV operativos (Recepción, Restaurant, etc. — son de
  // producción) ni se muestran: mezclar su numeración con la del PV de
  // pruebas es justo lo que ese PV dedicado existe para evitar.
  const posOptions = billingPointOptions(billingConfig, posConfigs, !isFiscalTipo);
  const pendingAttempt = hasPendingSubmission ? submission.current!.pending(reservationId) : null;
  const pointError = isFiscalTipo && !pendingAttempt?.invoice && !receptionStatus?.invoice ? billingPointError(billingConfig, posConfigs, pendingAttempt?.invoiceRequest?.puntoVentaOverride ?? puntoVenta) : null;
  const retainedPoint = pendingAttempt?.invoiceRequest?.puntoVentaOverride;
  const collectionDifference = pendingAttempt?.invoiceRequest
    ? prefacturaCollectionDifference(pendingAttempt.invoiceRequest)
    : {documented:invoiceAmount,collected:selectedAlreadyPaid + totalPayments,excess:Math.max(0,totalPayments-selectedBalance)};


  async function performConfirmedDeparture(attempt?: PrefacturaAttempt | null, assertActive:()=>void = ()=>{}) {
    assertActive();
    const debt = attempt?.checkoutDebtAccount;
    if (folio?.groupId && !debt && !forceOperationalDepartureReview.current) return apiRequest('POST', `/api/reservations/${reservationId}/check-out`, {});
    // New departures decide from the persisted balance AFTER fiscal/payment
    // work. A positive balance is never permission to transfer it silently.
    if (!debt) {
      const fresh = await refetchFolio();
      assertActive();
      if (fresh.error || !fresh.data) throw new Error('No se pudo verificar el saldo antes del cierre. Los movimientos realizados se conservan.');
      const balance = Number(fresh.data.financialSummary?.operationalFolioBalance ?? fresh.data.balance);
      const cents = Math.round(balance * 100);
      if (!Number.isSafeInteger(cents)) throw new Error('No se pudo verificar el saldo antes del cierre.');
      if (cents > 0 || forceOperationalDepartureReview.current) {
        forceOperationalDepartureReview.current=false;
        setCheckoutReviewBalance(cents / 100); setStandaloneAccountCheckout(true);
        setShowAccountCheckoutWarning(true); setCheckoutFailed(false);
        return null;
      }
      return apiRequest('POST', `/api/reservations/${reservationId}/check-out`, {requireSettled:true});
    }
    const current = await (await apiRequest('GET', `/api/reservations/${reservationId}`)).json();
    assertActive();
    if (current.status === 'checked_out') return new Response(JSON.stringify({success:true,alreadyClosed:true}),{status:200});
    const fresh = await refetchFolio();
    assertActive();
    if (fresh.error || !fresh.data) throw new Error('No se pudo verificar el saldo antes del cierre. El cobro original se conserva.');
    const balance = Number(fresh.data.financialSummary?.operationalFolioBalance ?? fresh.data.balance);
    if (!Number.isFinite(balance) || balance > debt.maximumBalance + 0.01) throw new Error('El saldo cambió. Revisá el importe pendiente antes de trasladarlo a cuenta corriente.');
    return balance > 0.01
      ? apiRequest('POST', `/api/reservations/${reservationId}/check-out-to-account`, {operationId:debt.operationId,entityType:debt.entityType,entityId:debt.entityId,expectedBalance:balance.toFixed(2)})
      : apiRequest('POST', `/api/reservations/${reservationId}/check-out`, {requireSettled:true});
  }

  const automaticRecoveryAction = automaticPrefacturaAction(reservationId, localOperationId, receptionStatus);
  useEffect(() => {
    if (!open || !hasPendingSubmission || !folio || invoicesLoading || isSubmitting ||
        correctionViewVersion !== viewScope.current.version || correctReceptionAttempt.isPending ||
        !automaticRecoveryAction || !localOperationId || submission.current!.isBusy()) return;
    const scope = viewScope.current.version;
    const runKey = `${scope}:${reservationId}:${localOperationId}`;
    if (automaticRecoveryRuns.current.has(runKey)) return;
    automaticRecoveryRuns.current.add(runKey);
    if (!submission.current!.acquire()) return;
    const active = () => viewScope.current.open && viewScope.current.version === scope;
    const assertActive = () => { if (!active()) throw new Error("La reserva abierta cambió. Se conserva su operación original."); };
    setAutomaticRecoveryRunning(true); setAutomaticRecoveryError(null); setIsSubmitting(true); setSubmitError(null);
    void (async () => {
      try {
        // Recheck immediately before writes; a query cache is not evidence of
        // a still-valid operation, nor permission to use another room's plan.
        const status = await (await apiRequest("GET", `/api/billing/reservations/${reservationId}/operations/${localOperationId}/reception-status`)).json();
        assertActive();
        const action = automaticPrefacturaAction(reservationId, localOperationId, status);
        if (!action) throw new Error(status.paymentConflictMessage || status.message || "La operación requiere revisión de Administración. No se modificaron sus datos.");
        if (action === "correct") {
          // Existing correction endpoint proves absence of fiscal/monetary
          // effects again under its financial locks. Never erase locally first.
          const corrected = await (await apiRequest("POST", `/api/billing/reservations/${reservationId}/operations/${localOperationId}/correct-reception`, {})).json();
          assertActive();
          if (corrected.recovered) {
            // The verification found an existing CAE. Finish that exact
            // operation on the next pass, without creating another invoice.
            await refetchReceptionStatus(); assertActive();
            automaticRecoveryRuns.current.delete(runKey);
            setAutomaticRecoveryEpoch(value => value + 1);
            return;
          }
          if (corrected.closedCancelled) { await finishCancelledAttempt(corrected); return; }
          if (!corrected.corrected) throw new Error("No se pudo actualizar el estado de la operación.");
          const request = corrected.request;
          if (!request || String(request.reservaId) !== String(reservationId) || request.creditOperationId !== localOperationId) {
            throw new Error("La respuesta no corresponde a la operación original. Se conserva su seguimiento.");
          }
          automaticRecoveryCompleted.current.add(localOperationId);
          submission.current!.complete(reservationId); setHasPendingSubmission(false);
          const next = newSettlementOperationId(); setCreditOperationId(next);
          window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
          // A preflight rejection needs editable data, not a fresh automatic
          // issuance. Restore original recipient, sources and payment method.
          setTipo(request.tipoComprobante); setPuntoVenta(String(request.puntoVentaOverride || ""));
          billingRecipientTouched.current = true;
          setRazonSocial(request.cliente?.razonSocial || ""); setCuit(request.cliente?.cuit || "");
          setDni(request.cliente?.dni || ""); setCondicionIva(request.cliente?.condicionIva || "Consumidor Final");
          setDomicilio(request.cliente?.domicilio || "");
          setDocumentType(request.cliente?.documentType || "");
          setNationality(request.folioContext?.nationality || ""); setNationalityCode(request.folioContext?.nationalityCode || "");
          setGroupBillingAction(request.groupDocumentationOnly || request.closedStayDocumentationOnly || request.reservationBillingAction === 'invoice_only' ? 'invoice_only' : 'collect_and_invoice');
          const originalPayments = request.prefacturaRecovery?.payments;
          if ((status.preflightCorrection || status.canVerifyRejection) && Array.isArray(originalPayments) && originalPayments.length) {
            setPaymentRows(originalPayments.map((payment: any) => ({
              id: newRowId(), amount: String(payment.amount), method: payment.method,
              date: payment.date, reference: payment.reference || '',
              retencionEnabled: false, retencionTipo: 'iibb', retencionMonto: '',
            })));
            setGroupNewMoneyConfirmed(false);
            setApplyReleasedCredit(!!(request.ordinaryAdvanceApplications?.length || request.creditReapplications?.length));
            if (status.preflightCorrection) setSubmitError(status.preflightCorrection.message);
          }
          setInvoiceObservations(request.observaciones || "");
          if (request.checkoutDiscount) {
            setShowDiscount(true); setDiscountType(request.checkoutDiscount.type);
            setDiscountValue(String(request.checkoutDiscount.value)); setDiscountReason(request.checkoutDiscount.reason || "");
          }
          const originalCc = request.reservationSettlementMethod === "cuenta_corriente" || request.cashFormaPago === "cuenta_corriente";
          setSaleCondition(originalCc ? "cuenta_corriente" : "contado");
          if (request.ccEntityType) setBillingTarget(request.ccEntityType);
          if (request.ccEntityId) setBillingEntityId(request.ccEntityId);
          setDoCheckout(status.attempt.checkoutRequested === true);
          if (Array.isArray(request.sourceChargeIds)) setSelectedIds(new Set(request.sourceChargeIds));
          await Promise.all([refetchFolio(), refetchEmittedInvoices()]); assertActive();
          queryClient.invalidateQueries({ queryKey: pendingOperationKey });
          void groupAccount.refetch();
          if (continueDepartureAfterRecovery.current) {
            continueDepartureAfterRecovery.current = false;
            const departed = await performConfirmedDeparture(null, assertActive);
            if (departed) { onCheckoutComplete?.(); onClose(); }
          }
          toast({ title: "Prefactura actualizada", description: "El intento sin emisión quedó resuelto. Revisá los datos originales antes de confirmar." });
          return;
        }
        submission.current!.synchronizeVerified(reservationId, localOperationId, status.attempt);
        const attempt = submission.current!.pending(reservationId)!;
        const completed = await submission.current!.run(reservationId, async (url, body) => {
          assertActive(); return (await apiRequest("POST", url, body)).json();
        }, assertActive);
        assertActive();
        let departureNeedsConfirmation = false;
        const departureRequested = completed.checkoutRequested || continueDepartureAfterRecovery.current;
        continueDepartureAfterRecovery.current = false;
        if (departureRequested) {
          // The checkout may have committed before its HTTP response was lost.
          const current = await (await apiRequest("GET", `/api/reservations/${reservationId}`)).json();
          assertActive();
          if (current.status !== "checked_out") {
            departureNeedsConfirmation = !(await performConfirmedDeparture(attempt, assertActive));
          }
        }
        const [freshFolio, freshInvoices] = await Promise.all([refetchFolio(), refetchEmittedInvoices()]);
        assertActive();
        if (freshFolio.error || freshInvoices.error) throw new Error("La operación se registró, pero falta actualizar la cuenta. Se conservará su seguimiento sin repetir cobros.");
        automaticRecoveryCompleted.current.add(localOperationId);
        submission.current!.complete(reservationId); setHasPendingSubmission(false);
        window.sessionStorage.removeItem(settlementOperationKey(reservationId));
        setCreditOperationId(newSettlementOperationId()); setCheckoutFailed(false);
        await Promise.all(["/api/reservations", "/api/reservations/check-out", "/api/dashboard/departures", "/api/rooms",
          "/api/rooms/in-house", "/api/dashboard/stats", "/api/planning", "/api/housekeeping", "/api/payments", "/api/billing/invoices",
          "/api/groups", "group-room-account", "group-advance-availability", "/api/account-movements", "/api/account-summary",
        ].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
        assertActive();
        toast({ title: "Operación completada automáticamente", description: "Se conservaron el comprobante y la modalidad de pago originales." });
        if (departureNeedsConfirmation) { setEmittedInvoice(completed.invoice); setStep(2); }
        else if (departureRequested) { onCheckoutComplete?.(); onClose(); }
      } catch (error) {
        if (active()) {
          setAutomaticRecoveryError(parseApiError(error)); void refetchReceptionStatus();
          if(continueDepartureAfterRecovery.current){continueDepartureAfterRecovery.current=false;forceOperationalDepartureReview.current=false;setOperationalFiscalUnresolved(true);setStandaloneAccountCheckout(true);setCheckoutReviewBalance(checkoutBalance);setShowAccountCheckoutWarning(true);}
          const retries = automaticRecoveryRetries.current.get(runKey) || 0;
          if (retries < 2 && /502|503|504|Failed to fetch|NetworkError|network|connection|fetch failed/i.test(String(error))) {
            automaticRecoveryRetries.current.set(runKey, retries + 1);
            automaticRecoveryTimers.current.push(setTimeout(() => {
              if (!active()) return;
              automaticRecoveryRuns.current.delete(runKey);
              setAutomaticRecoveryEpoch(value => value + 1);
            }, retries === 0 ? 2000 : 10000));
          }
        }
      } finally {
        submission.current!.release();
        if (active()) { setAutomaticRecoveryRunning(false); setIsSubmitting(false); }
        else setAutomaticRecoveryEpoch(value => value + 1);
      }
    })();
  }, [open, reservationId, hasPendingSubmission, folio, invoicesLoading, isSubmitting,
    correctReceptionAttempt.isPending, automaticRecoveryAction, localOperationId, receptionStatus, automaticRecoveryEpoch]);


  // A linked company/agency is a billing option, never a forced recipient:
  // reception must still be able to issue the stay to the guest. And it's
  // never the ONLY option either: some guests don't give their billing
  // details until they're actually paying, so Empresa/Agencia stay pickable
  // here even with nothing preloaded — reception just searches the right one.
  const reservationGuest = reservation?.guest as any;
  const hasReservationCompany = !!(reservation?.companyId || (reservation as any)?.company?.id || reservationGuest?.companyId);
  const hasReservationAgency = !!(reservation?.agencyId || (reservation as any)?.agency?.id || reservationGuest?.agencyId);
  const allowedBillingTargets: Array<"guest" | "company" | "agency"> = ["guest", "company", "agency"];
  const billingTargetLocked = false;
  const hasSelectedAccommodation = selectedSourceIds.some(isAccommodationSource);
  // Factura T solo corresponde a un huésped extranjero (nunca a una empresa o
  // agencia) facturando alojamiento — la misma condición que ya exige el
  // servidor en POST /api/billing/invoices.
  const canOfferFacturaT = billingTarget === "guest"
    && hasSelectedAccommodation
    && !isArgentineNationality(nationality, nationalityCode);
  // Comprobante availability is based on the recipient.
  const filteredTipoOptions = TIPO_OPTIONS.filter(opt => {
    if (closedStayOnly && !["FA", "FB", "FC", "FM", "FMB"].includes(opt.value)) return false;
    if (opt.value === "cierre_habitacion") return !folio?.groupId || !!previousGroupAttempt;
    if (opt.value === "FT") return canOfferFacturaT;
    if (condicionIva === "Responsable Inscripto") return ["FA", "FM"].includes(opt.value);
    return ["FB", "FMB"].includes(opt.value);
  });

  useEffect(() => {
    if (!filteredTipoOptions.some(option => option.value === tipo)) {
      setTipo(suggestTipo(cuit, condicionIva));
    }
  }, [tipo, cuit, condicionIva, filteredTipoOptions]);

  // Keep the single payment row aligned with the selected subset. Clear a stale
  // amount when the user unchecks every item.
  useEffect(() => {
    if (step === 3) return; // don't interfere with result state
    setPaymentRows(prev =>
      prev.length === 1
        ? [{ ...prev[0], amount: selectedBalance > 0.01 ? selectedBalance.toFixed(2) : "" }]
        : prev
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBalance]);

  // ── Submit ──────────────────────────────────────────────────────────────────

  // Gate: warn if user enters less than the full balance before actually submitting
  function handleSubmit() {
    if (submission.current!.isBusy()) return;
    if (submission.current!.pending(reservationId)) {
      void doSubmit();
      return;
    }
    if (tipo === 'FT' && tourismVatError) { setSubmitError(tourismVatError); return; }
    if (accountCheckoutOnly) { void requestBalanceCheckout(); return; }
    if (totalSelected <= 0.01 && saleCondition !== "cuenta_corriente") {
      setSubmitError("Seleccioná al menos un cargo para facturar.");
      return;
    }
    if (showDiscount && (discountError || tipo === "FT" || !isFiscalTipo)) {
      setSubmitError(discountError || "El descuento requiere una factura A, B o C."); return;
    }
    if (checkoutDiscount && Math.abs(checkoutDiscount.originalTotal - getSelectedFolioTotal(allBillableItems)) > 0.01) {
      setSubmitError("El descuento es sobre el total pendiente: seleccioná todos los cargos de la reserva."); return;
    }
    if (checkoutDiscount && checkoutDiscount.amount > operationalBalance + 0.01) {
      setSubmitError("El descuento supera el saldo pendiente después de los cobros registrados. Revisá los anticipos antes de continuar."); return;
    }
    if (checkoutDiscount && invoiceAmount < totalSelected - 0.01) {
      setSubmitError("Para aplicar el descuento, completá el cobro del total o elegí Cuenta Corriente."); return;
    }
    const balanceOwed = selectedBalance;
    // When the folio is already fully covered (zero or negative balance), skip the
    // "must enter an amount" guard — no new payment is needed.
    if (saleCondition === "contado" && balanceOwed > 0.01) {
      if (paymentRows.some(r => !r.amount || parseFloat(r.amount) <= 0)) {
        setSubmitError("Ingresá un monto en cada forma de pago.");
        return;
      }
      if (saldoRestante > 0.01 && !(mode === 'checkout' && doCheckout)) {
        setShowPartialWarning(true);
        return;
      }
    }
    if (mode === "checkout" && doCheckout && tipo === "cierre_habitacion" && saleCondition === "cuenta_corriente" && selectedBalance > 0.01) {
      setShowAccountCheckoutWarning(true);
      return;
    }
    doSubmit();
  }

  // Keep the original sale condition visible during recovery. Recipient
  // defaults for a separate residual checkout remain independent.
  useEffect(() => {
    if (!open || !localOperationId) return;
    const request = submission.current!.pending(reservationId)?.invoiceRequest;
    if (!request) return;
    setSaleCondition(request.reservationSettlementMethod === "cuenta_corriente" || request.cashFormaPago === "cuenta_corriente" ? "cuenta_corriente" : "contado");
  }, [open, reservationId, localOperationId]);

  async function doSubmit(acknowledgeCollection = false) {
    const scope = viewScope.current.version;
    const isCurrentView = () => viewScope.current.version === scope && viewScope.current.open;
    const assertCurrentView = () => {
      if (!isCurrentView()) throw new Error("La reserva abierta cambió. La operación original queda disponible para recuperarla.");
    };
    if (correctExemptRejection.isPending || serverAttempt || rejectionLoading || rejectionError) return;
    if (submission.current!.isBusy()) return;
    if (accountCheckoutAttempt) { await doAccountCheckout(); return; }
    if (accountCheckoutOnly) { await requestBalanceCheckout(); return; }
    const retrying = !!submission.current!.pending(reservationId);
    if (!retrying && tipo === 'FT' && tourismVatError) { setSubmitError(tourismVatError); return; }
    if (!acknowledgeCollection && collectionDifference.excess > 0.02) {
      setShowCollectionWarning(true); return;
    }
    try {
      savePrefacturaSelection(window.sessionStorage, reservationId,
        pendingPrefacturaSourceIds(submission.current!.pending(reservationId)) ?? selectedIds);
      setSelectionError(null);
    } catch (error) { setSelectionError((error as Error).message); return; }
    if (!retrying && (discoveringOperation || operationDiscoveryError)) { setSubmitError("Estamos verificando si hay una operación anterior. Volvé a intentar cuando termine la consulta."); return; }
    if (!retrying && canChooseGroupBillingAction && !invoiceOnly && saleCondition === 'contado' && selectedBalance > 0.01 &&
        !groupNewMoneyConfirmed && (groupAccount.data?.unassigned > 0.009 || groupAccount.data?.reviewReceipts?.length)) {
      setSubmitError('Confirmá que este pago individual se recibió por separado de los anticipos del grupo. El importe y el medio de pago se conservan.');
      return;
    }
    if (correctReceptionAttempt.isPending) return;
    if (retrying && pointError && !alreadyPaidAndInvoiced) { setSubmitError(pointError); return; }
    const isCcPayment = !invoiceOnly && saleCondition === "cuenta_corriente";
    const appliedPaymentDetails = buildAppliedPaymentMethodDetails(
      applyReleasedCredit ? availableAdvancePayments : [],
      selectedAlreadyPaid,
    );
    // A fully covered invoice has no new collection. Never let a hidden/stale
    // payment row leak into the fiscal payment snapshot.
    const currentCollectionRows = selectedBalance > 0.01 ? paymentRows : [];
    const invoicePaymentMethods = isCcPayment
      ? buildInvoicePaymentMethods(
          selectedBalance > 0.01
            ? [{ method: "cuenta_corriente", amount: selectedBalance.toFixed(2) }]
            : [],
          appliedPaymentDetails,
        )
      : buildInvoicePaymentMethods(currentCollectionRows, appliedPaymentDetails);
    const collectionError = nonFiscalCollectionError(tipo, invoicePaymentMethods.cashFormaPagoDetalle?.map(row=>row.method) || [invoicePaymentMethods.cashFormaPago]);
    if (collectionError) { setSubmitError(collectionError); return; }
    const usesCcEntity = isCcPayment || invoicePaymentMethods.cashFormaPago === "cuenta_corriente";
    const invoiceSettlesCcPayment = invoicePaymentMethods.cashFormaPago === "cuenta_corriente";

    if (!retrying && totalSelected <= 0.01 && !alreadyPaidAndInvoiced && saleCondition !== "cuenta_corriente") {
      setSubmitError("Seleccioná al menos un cargo para facturar.");
      return;
    }
    const balanceOwed = selectedBalance;
    // Same guard: only require amounts when there is an actual outstanding balance.
    if (!retrying && saleCondition === "contado" && balanceOwed > 0.01 && paymentRows.some(r => !r.amount || parseFloat(r.amount) <= 0)) {
      setSubmitError("Ingresá un monto en cada forma de pago.");
      return;
    }
    if (!retrying && !alreadyPaidAndInvoiced && facturaANeedsCuit) {
      setSubmitError("Factura A requiere CUIT válido (11 dígitos).");
      return;
    }
    if (!retrying && !alreadyPaidAndInvoiced && usesCcEntity &&
      (!["guest", "company", "agency"].includes(billingTarget) || !billingEntityId)) {
      setSubmitError("Cuenta Corriente requiere un huésped, empresa o agencia seleccionada antes de emitir el comprobante.");
      return;
    }
    // Empresa/Agencia: se puede facturar sin entidad pre-registrada si se ingresó
    // razón social a mano. El CUIT se valida más abajo para Factura A.
    if (!retrying && !alreadyPaidAndInvoiced && billingTarget === "company" && !billingEntityId && !razonSocial.trim()) {
      setSubmitError("Ingresá la razón social de la empresa o seleccionala del listado.");
      return;
    }
    if (!retrying && !alreadyPaidAndInvoiced && billingTarget === "agency" && !billingEntityId && !razonSocial.trim()) {
      setSubmitError("Ingresá la razón social de la agencia o seleccionala del listado.");
      return;
    }
    if (!retrying && !alreadyPaidAndInvoiced && isFiscalTipo && !razonSocial.trim()) {
      setSubmitError("Ingresá el nombre / razón social.");
      return;
    }
    if (!submission.current!.acquire()) return;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const receiptType = RECEIPT_TYPE_MAP[tipo] || "cierre_habitacion";

      // A browser may disappear after ARCA/local issuance and before checkout.
      // Recover the persisted server saga before consulting the now-empty folio.
      const originalRequest = submission.current!.pending(reservationId)?.invoiceRequest;
      const recoveryOperationId = originalRequest?.creditOperationId || creditOperationId;
      const originalCc = originalRequest?.reservationSettlementMethod === "cuenta_corriente" || originalRequest?.cashFormaPago === "cuenta_corriente";
      if ((!retrying && !invoiceOnly && saleCondition === "cuenta_corriente" || retrying && originalCc && !submission.current!.pending(reservationId)?.invoice) && recoveryOperationId) {
        let recoveryRes = await fetch(
          `/api/billing/reservations/${reservationId}/operations/${recoveryOperationId}/recover`,
          { method: "POST", headers: { "Content-Type": "application/json" } },
        );
        if (recoveryRes.status === 404) {
          assertCurrentView();
          recoveryRes = await fetch(
            `/api/billing/reservations/${reservationId}/legacy-cc/recover`,
            { method: "POST", headers: { "Content-Type": "application/json" } },
          );
        }
        if (recoveryRes.ok) {
          const recovered = await recoveryRes.json();
          assertCurrentView();
          const recoveredInvoice = recovered.invoice
            ? {
                ...recovered.invoice,
                tipo_comprobante: recovered.invoice.tipo_comprobante ?? recovered.invoice.tipoComprobante,
                punto_venta: recovered.invoice.punto_venta ?? recovered.invoice.puntoVenta,
                monto_total: recovered.invoice.monto_total ?? recovered.invoice.montoTotal,
                paymentId: recovered.invoice.paymentId ?? recovered.invoice.payment_id,
              }
            : null;
          setEmittedInvoice(recoveredInvoice);
          const [recoveredFolio] = await Promise.all([refetchFolio(), refetchEmittedInvoices()]);
          assertCurrentView();
          const financialSummary = recoveredFolio.data?.financialSummary;
          const pendingInvoiceAmount = Math.max(
            Number(financialSummary?.pendingGrossInvoice || 0),
            Number(financialSummary?.pendingInvoicing || 0),
          );
          const operationalBalance = Number(financialSummary?.operationalFolioBalance || 0);
          if (recoveredInvoice?.paymentId && pendingInvoiceAmount > 0.01) {
            const nextOperationId = newSettlementOperationId();
            if (typeof window !== "undefined") {
              window.sessionStorage.setItem(settlementOperationKey(reservationId), nextOperationId);
            }
            setCreditOperationId(nextOperationId);
            setRecoveryPendingWork({
              pendingFiscalAmount: pendingInvoiceAmount,
              operationalBalance,
            });
            queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
            queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId)] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });
            setStep(3);
            return;
          }
          if (mode === "checkout" && doCheckout) {
            let checkoutSucceeded = false;
            try {
              const departure = await performConfirmedDeparture(submission.current!.pending(reservationId),assertCurrentView);
              assertCurrentView();
              if (!departure) {
                automaticRecoveryCompleted.current.add(recoveryOperationId);
                submission.current!.complete(reservationId); setHasPendingSubmission(false);
                const next = newSettlementOperationId(); setCreditOperationId(next);
                window.sessionStorage.setItem(settlementOperationKey(reservationId),next);
                setStep(2); return;
              }
              checkoutSucceeded = true;
              setCheckoutDone(true);
            } catch {
              if (!isCurrentView()) return;
              // The recovered invoice/settlement is already persistent. Keep
              // the operation ID so another attempt can safely retry checkout.
              setCheckoutFailed(true);
            }

            // Refresh the persisted billing data regardless of checkout
            // outcome; also refresh the room/reservation views after the
            // completed recovery just as for an ordinary checkout.
            queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
            queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId)] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations/check-out"] });
            queryClient.invalidateQueries({ queryKey: ["/api/rooms"] });
            queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
            queryClient.invalidateQueries({ predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/planning" });
            queryClient.invalidateQueries({ queryKey: ["/api/housekeeping"] });

            if (checkoutSucceeded) {
              if (typeof window !== "undefined") {
                window.sessionStorage.removeItem(settlementOperationKey(reservationId));
              }
              setCreditOperationId(newSettlementOperationId());
              onCheckoutComplete?.();
              onClose();
            } else {
              setStep(3);
            }
            return;
          }
          queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
          queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
          setStep(3);
          return;
        }
        if (recoveryRes.status !== 404) {
          const body = await recoveryRes.json().catch(() => ({}));
          throw new Error(body?.error || "No se pudo recuperar la liquidación pendiente");
        }
      }

      if (!retrying && pointError && !alreadyPaidAndInvoiced) { setSubmitError(pointError); return; }

      // Guard: if the folio is already fully paid AND has invoices, skip payment+invoice
      // and go straight to checkout. This prevents duplicate invoices.
      if (!retrying && alreadyPaidAndInvoiced) {
        let checkoutDidFail = false;
        if (mode === "checkout" && doCheckout) {
          try {
            const coRes = await apiRequest("POST", `/api/reservations/${reservationId}/check-out`, {});
            if (!coRes.ok) {
              const coBody = await coRes.json().catch(() => ({}));
              throw new Error(coBody?.error || "Error al realizar check-out");
            }
            setCheckoutDone(true);
            queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations/check-out"] });
            queryClient.invalidateQueries({ queryKey: ["/api/rooms"] });
            queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
            queryClient.invalidateQueries({ predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/planning" });
            queryClient.invalidateQueries({ queryKey: ["/api/housekeeping"] });
            onCheckoutComplete?.();
          } catch (coErr: any) {
            checkoutDidFail = true;
            setCheckoutFailed(true);
          }
        }
        if (checkoutDidFail) {
          setEmittedInvoice(null);
          setStep(3);
        } else {
          onClose();
        }
        return;
      }

      // 1. Emit the invoice before creating any payment. A stale browser tab
      // can be rejected by the server's folio lock; in that case no payment is
      // persisted and staff can refresh the dialog safely.
      let invoiceData: any = null;
      const invoiceItems = folio
        ? buildInvoiceItems(invoiceItemsToEmit, tipo)
        : [];
      const invoiceRequest = invoiceItems.length > 0 ? {
          tipoComprobante: tipo,
          ...(checkoutDiscount ? { checkoutDiscount: {
            type: checkoutDiscount.type, value: checkoutDiscount.value, reason: checkoutDiscount.reason,
            originalSourceAmounts: Object.fromEntries(selectedItemsBeforeDiscount.map(item => [item.id, item.amount])),
          } } : {}),
          cliente: {
            razonSocial: razonSocial || "Consumidor Final",
            cuit: cuit || undefined,
            dni: dni || undefined,
            documentType: documentType || undefined,
            condicionIva,
            domicilio: domicilio || undefined,
          },
          items: invoiceItems,
          reservaId: reservationId ? String(reservationId) : undefined,
          reservationSettlementMethod: isCcPayment ? "cuenta_corriente" : undefined,
          puntoVentaOverride: puntoVenta ? parseInt(puntoVenta) : undefined,
          sourceChargeIds: invoiceSourceIds,
          sourceChargeAmounts: invoiceSourceAmounts,
          folioContext: {
            billingTarget,
            nationality,
            nationalityCode,
            hasAccommodation: hasSelectedAccommodation,
          },
          ...(tipo === 'FT' && vatConfirmation ? { tourismVatConfirmation: vatConfirmation } : {}),
          ...(tourismVatGrossAmounts ? { tourismVatGrossAmounts } : {}),
          ...invoicePaymentMethods,
          ...(canChooseGroupBillingAction ? { reservationBillingAction: invoiceOnly ? 'invoice_only' : 'collect_and_invoice', ...(!invoiceOnly && groupNewMoneyConfirmed ? {acknowledgeUnassignedAdvance:true} : {}) } : {}),
          ...(invoiceOnly?{...(canChooseGroupBillingAction?{groupDocumentationOnly:true}:{}),...(closedStayOnly?{closedStayDocumentationOnly:true}:{}),cashFormaPago:undefined,cashFormaPagoDetalle:undefined,reservationSettlementMethod:undefined}:{}),
          ...(usesCcEntity ? {
            ccEntityType: billingTarget,
            ccEntityId: billingEntityId,
          } : {}),
           observaciones: invoiceObservations.trim() || undefined,
           creditReapplications: applyReleasedCredit ? creditedAdvanceReapplications : [],
          ordinaryAdvanceApplications: selectedPaymentApplications
            .filter(application => !application.releasedFromCreditedInvoice && application.paymentId != null)
            .map(application => ({
              paymentId: application.paymentId!,
              amount: application.amount,
            })),
           creditOperationId,
        } : null;

      // 2. Register payments only after the invoice has been accepted. The
      // invoice reference is persisted during payment creation, so there is no
      // later best-effort link request that can leave an orphaned payment.
      const paymentPayloads: Record<string, any>[] = [];
      const paymentDate = getLocalToday();
      // A single CC method is settled atomically by POST /api/billing/invoices
      // using creditOperationId. Posting that same row here would duplicate the
      // account movement. Split payments remain row-based because the invoice
      // is classified as pago_dividido and does not settle their CC row.
      const paymentRowsToRegister = !invoiceOnly&&saleCondition === "contado" && selectedBalance > 0.01
        ? paymentRows.filter(row => !(invoiceSettlesCcPayment && row.method === "cuenta_corriente"))
        : [];
      for (const row of paymentRowsToRegister) {
        const netAmount = parseFloat(row.amount) || 0;
        const retMonto = row.retencionEnabled ? (parseFloat(row.retencionMonto) || 0) : 0;
        if (netAmount <= 0 && retMonto <= 0) continue;

        // A retención (IIBB/Ganancias) that whoever pays us withholds never
        // reaches Caja: it's registered as its own informational payment
        // (method "retencion_<tipo>"), not folded into the real payment
        // method's amount — otherwise Caja and the comprobante would show
        // money that was never actually received.
        if (netAmount > 0) {
          paymentPayloads.push({
            reservationId,
            amount: netAmount.toFixed(2),
            method: row.method,
            date: row.date || paymentDate,
            reference: null,
            notes: null,
            receiptType,
            billingTarget,
            companyId: billingTarget === "company" ? billingEntityId : null,
            agencyId: billingTarget === "agency" ? billingEntityId : null,
          });
        }
        if (retMonto > 0) {
          const notes = JSON.stringify({ retencion: { tipo: row.retencionTipo, monto: retMonto, neto: netAmount } });
          paymentPayloads.push({
            reservationId,
            amount: retMonto.toFixed(2),
            method: `retencion_${row.retencionTipo}`,
            date: row.date || paymentDate,
            reference: null,
            notes,
            receiptType,
            billingTarget,
            companyId: billingTarget === "company" ? billingEntityId : null,
            agencyId: billingTarget === "agency" ? billingEntityId : null,
          });
        }
      }
      submission.current!.prepare(reservationId, invoiceRequest, paymentPayloads, mode === "checkout" && doCheckout);
      setHasPendingSubmission(true);
      if (retrying && localOperationId) {
        const status = await (await apiRequest("GET", `/api/billing/reservations/${reservationId}/operations/${localOperationId}/reception-status`)).json();
        if (Array.isArray(status.acknowledgedPaymentIds)) submission.current!.acknowledge(reservationId, status.acknowledgedPaymentIds);
        if (status.attempt?.invoice) submission.current!.acceptInvoice(reservationId, status.attempt.invoice);
      }
      const unissued = submission.current!.pending(reservationId)!;
      if (unissued.invoiceRequest && prefacturaCollectionDifference(unissued.invoiceRequest).excess > 0.02) {
        if (!acknowledgeCollection) throw new Error('Confirmá el aviso antes de continuar con el cobro excedente.');
        const replacement = await (await apiRequest('POST', `/api/billing/reservations/${reservationId}/prepare-excess-collection`, {acknowledge:true,attempt:unissued})).json();
        assertCurrentView();
        submission.current!.replaceUnissued(reservationId, unissued.invoiceRequest.creditOperationId, replacement);
        setCreditOperationId(replacement.invoiceRequest.creditOperationId);
        window.sessionStorage.setItem(settlementOperationKey(reservationId), replacement.invoiceRequest.creditOperationId);
      }
      const submittedAttempt = submission.current!.pending(reservationId)!;
      const submittedSourceIds = pendingPrefacturaSourceIds(submittedAttempt) ?? [...selectedIds];
      const completed = await submission.current!.run(reservationId, async (url, body) => {
        assertCurrentView();
        const response = await apiRequest("POST", url, body);
        return response.json();
      }, assertCurrentView);
      assertCurrentView();
      invoiceData = completed.invoice;
      if (completed.paymentCount > 0) setPaymentRegistered(true);
      const receiptPath=submittedAttempt.payments.some(payment=>payment.unlinkedAdvance===true) && submittedAttempt.invoiceRequest?.creditOperationId
        ? reservationCollectionReceiptPath(reservationId,submittedAttempt.invoiceRequest.creditOperationId) : null;
      setCollectionReceiptPath(receiptPath);
      if (invoiceData) {
        setTimeout(() => { if (isCurrentView()) window.open(receiptPath || `/api/billing/invoices/${invoiceData.id}/pdf`, "_blank"); }, 300);
      }

      // 3. Checkout if applicable
      // Use a local flag so we can gate onCheckoutComplete reliably within this
      // async function (React state updates are async and not readable immediately).
      let checkoutSucceeded = false;
      let departureNeedsConfirmation = false;
      if (completed.checkoutRequested) {
        try {
          const coRes = await performConfirmedDeparture(submittedAttempt,assertCurrentView);
          assertCurrentView();
          if (!coRes) { departureNeedsConfirmation = true; }
          else {
            if (!coRes.ok) {
              const coBody = await coRes.json().catch(() => ({}));
              throw new Error(coBody?.error || "Error al realizar check-out");
            }
            checkoutSucceeded = true;
            setCheckoutDone(true);
            queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations/check-out"] });
            queryClient.invalidateQueries({ queryKey: ["/api/rooms"] });
            queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
            queryClient.invalidateQueries({ predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/planning" });
            queryClient.invalidateQueries({ queryKey: ["/api/housekeeping"] });
          }
        } catch (coErr: any) {
          if (!isCurrentView()) return;
          // Payment and invoice already persisted — do NOT re-throw.
          // Advance to step 3 with a warning so staff know to fix checkout manually.
          // checkoutSucceeded remains false, so onCheckoutComplete will NOT fire.
          setCheckoutFailed(true);
          if (submittedAttempt.checkoutDebtAccount) setSubmitError(parseApiError(coErr));
          console.error("[PrefacturaDialog] checkout failed after payment/invoice:", coErr);
        }
      }

      queryClient.invalidateQueries({queryKey:['group-room-account']});
      queryClient.invalidateQueries({queryKey:['group-advance-availability']});
      queryClient.invalidateQueries({queryKey:['/api/groups']});
      queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
      queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId)] });
      queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });

      const refreshed = await refetchFolio();
      const [refreshedInvoices] = await Promise.all([refetchEmittedInvoices(), refetchTransferRemaining()]);
      assertCurrentView();
      if (refreshed.error || refreshedInvoices.error) {
        throw new Error("El cobro se guardó, pero no se pudo actualizar el folio. Reintentá completar la misma operación.");
      }
      if (completed.checkoutRequested && !checkoutSucceeded && submittedAttempt.checkoutDebtAccount) {
        setEmittedInvoice(invoiceData); setStep(2); return;
      }
      submission.current!.complete(reservationId);
      setHasPendingSubmission(false);
      if (departureNeedsConfirmation) {
        if (submittedAttempt.invoiceRequest?.creditOperationId) automaticRecoveryCompleted.current.add(submittedAttempt.invoiceRequest.creditOperationId);
        const next = newSettlementOperationId(); setCreditOperationId(next);
        window.sessionStorage.setItem(settlementOperationKey(reservationId), next);
        setEmittedInvoice(invoiceData); setStep(2); return;
      }
      queryClient.invalidateQueries({ queryKey: pendingOperationKey });
      if (completed.checkoutRequested && !checkoutSucceeded) {
        // Payment and invoice have been saved, but the room must not be treated
        // as closed until staff resolve the failed checkout.
        setEmittedInvoice(invoiceData);
        setStep(3);
        return;
      }

      if (completed.checkoutRequested && checkoutSucceeded) {
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem(settlementOperationKey(reservationId));
        }
        setCreditOperationId(newSettlementOperationId());
        onCheckoutComplete?.();
        onClose();
        return;
      }

      // Keep the user in Prefactura only when a fresh folio still contains
      // billable, not-yet-invoiced items. Do not reselect this submission's
      // source IDs and accidentally issue the same charge twice.
      const freshFolio = refreshed.data;
      const nextSelection = new Set<string>();
      const freshInvoicedAmounts = getInvoicedAmountsByCharge(refreshedInvoices.data || [], closedStayOnly);
      let hasRemainingConcepts = false;
      if (freshFolio) {
        const items=getAllBillableFolioItems(freshFolio,itemDescriptions);
        const remaining=getRemainingChargeAmounts(items,freshInvoicedAmounts);
        for (const item of items) if (remaining[item.id] > 0.01) {
          hasRemainingConcepts = true;
          if (submittedSourceIds.includes(item.id)) nextSelection.add(item.id);
        }
      }
      setSelectedIds(nextSelection);

      if (hasRemainingConcepts) {
        const freshOriginalItems = getAllBillableFolioItems(freshFolio!, itemDescriptions);
        const freshRemainingAmounts = getRemainingChargeAmounts(
          freshOriginalItems,
           freshInvoicedAmounts,
        );
        const nextItems = getSelectedFolioItems(
          nextSelection,
          freshFolio!,
          itemDescriptions,
          freshRemainingAmounts,
        );
        const nextBalance = getSelectedFolioBalance(
          nextItems,
          getAllBillableFolioItems(freshFolio!, itemDescriptions, freshRemainingAmounts),
          getAvailableReservationAdvancePayments(
            freshFolio!.payments || [],
            refreshedInvoices.data || [],
          ),
        );
        setSelectedIds(nextSelection);
        setPaymentRows([{
          id: newRowId(),
          amount: nextBalance > 0.01 ? nextBalance.toFixed(2) : "",
          method: "efectivo",
          reference: "",
          retencionEnabled: false,
          retencionTipo: "iibb",
          retencionMonto: "",
        }]);
        setInvoiceObservations("");
        setEmittedInvoice(null);
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem(settlementOperationKey(reservationId));
        }
        setCreditOperationId(newSettlementOperationId());
        setStep(1);
        return;
      }

      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(settlementOperationKey(reservationId));
      }
      setCreditOperationId(newSettlementOperationId());
      onCheckoutComplete?.();
      onClose();

    } catch (err: any) {
      if (!isCurrentView()) return;
      const payload=parseApiErrorPayload(err) as any;
      if(['GROUP_BILLING_ACTION_REQUIRED','GROUP_ADVANCE_CHOICE_REQUIRED'].includes(payload?.code)&&payload.safeToReset===true&&!submission.current!.pending(reservationId)?.invoice){
        submission.current!.complete(reservationId);setHasPendingSubmission(false);
        const next=newSettlementOperationId();setCreditOperationId(next);window.sessionStorage.setItem(settlementOperationKey(reservationId),next);
        queryClient.invalidateQueries({ queryKey: pendingOperationKey });
        void groupAccount.refetch();
      }
      refetchReceptionStatus();
      setSubmitError(parseApiError(err));
    } finally {
      submission.current!.release();
      if (isCurrentView()) setIsSubmitting(false);
    }
  }

  function handleClose() {
    if (submission.current!.isBusy()) return;
    onClose();
  }

  function resetForAnother() {
    setCollectionReceiptPath(null);
    setStep(1);
    setEmittedInvoice(null);
    setCheckoutDone(false);
    setCheckoutFailed(false);
    setRecoveryPendingWork(null);
    setSubmitError(null);
    setPaymentRows([{
      id: newRowId(), amount: String(selectedBalance.toFixed(2)),
      method: "efectivo", reference: "", retencionEnabled: false, retencionTipo: "iibb", retencionMonto: "",
    }]);
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  // Invoices eligible for a Nota de Crédito (only FA / FB / FC / FT / FM)
  const ncEligibleInvoices = safeEmittedInvoices.filter((inv: any) =>
    ["FA", "FB", "FT", "FM", "FMB", "FC"].includes(inv.tipo_comprobante) &&
    (parseFloat(inv.monto_total || "0") - parseFloat(inv.monto_acreditado || "0")) > 0.01
  );
  const ncDisabled = ncEligibleInvoices.length === 0;

  // A reservation ND reverses an active NC, never the original invoice directly.
  const ndEligibleCreditNotes = emittedCreditNotes.filter((nc: any) =>
    ["NCA", "NCB", "NCT", "NCM", "NCMB", "NCC"].includes(nc.tipo_comprobante) &&
    (parseFloat(nc.monto_total || "0") - parseFloat(nc.monto_revertido || "0")) > 0.01
  );
  const ndDisabled = ndEligibleCreditNotes.length === 0;

  const reservationData = reservation as any;
  const isHistorical = reservationData?.checkOutDate < getLocalToday();
  const isEarlyCheckout = reservationData?.checkOutDate > getLocalToday();
  const noMovements = !paymentRegistered && !emittedInvoice;

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) handleClose(); }}>
      <DialogContent className="w-[calc(100vw-24px)] max-w-[1200px] max-h-[94dvh] flex flex-col overflow-hidden p-0 gap-0 sm:w-[calc(100vw-48px)]">
        <DialogHeader className="shrink-0 border-b px-6 pt-6 pb-4">
          <DialogTitle className="flex items-center gap-2">
            {step < 3 && <><FileText className="h-5 w-5" />{closedStayOnly ? "Facturar pendientes de la estadía" : postCheckoutOnly ? "Facturar consumos posteriores" : canCheckoutWithoutCollection ? "Confirmar Check-out" : "Prefactura"}</>}
            {step === 3 && <><CircleCheck className="h-5 w-5 text-green-600" />Resultado</>}
            {reservation && (
              <span className="font-normal text-muted-foreground text-sm ml-2">
                — {(reservation.guest as any)?.lastName} {(reservation.guest as any)?.firstName} · Hab. {(reservation.room as any)?.roomNumber}
              </span>
            )}
          </DialogTitle>
          {readOnlyStay && <p className="text-sm text-muted-foreground">La estadía permanece cerrada. Esta operación no modifica la ocupación actual de la habitación.</p>}
        </DialogHeader>



        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 sm:px-7">
          {step < 3 && canCheckoutWithoutCollection && <div className="space-y-4" data-testid="checkout-settled-confirmation">
            {reservationData?.notes && <div className="text-sm bg-muted/30 rounded-md p-3" data-testid="prefactura-reservation-notes"><div className="text-muted-foreground mb-1">Notas de la reserva:</div><div style={{whiteSpace:"pre-wrap"}}>{reservationData.notes}</div></div>}
            <div className="rounded-lg border border-green-300 bg-green-50 dark:bg-green-950/40 p-4 space-y-2">
              <p className="font-semibold">El saldo de la estadía está saldado.</p>
              <p>Podés dar el check-out sin emitir otra factura ni registrar nuevos cobros.</p>
              {hasNothingToInvoice && <p>Esta reserva no tiene nada para facturar.</p>}
              <p className="text-sm">Los comprobantes, créditos y conciliaciones pendientes se conservan para su gestión por separado desde Facturación o el folio.</p>
            </div>
            <p className="font-semibold">Saldo de cobro: ${fmtMoney(checkoutBalance)}</p>
            <p data-testid="new-charge-required">Nuevo cobro requerido: $0,00</p>
            {submitError && <p role="alert" className="text-destructive">{submitError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={checkoutOnly.isPending} onClick={handleClose}>Cancelar</Button>
              <Button variant="outline" onClick={()=>window.open(`/api/reservations/${reservationId}/folio/pdf`,"_blank")}>Imprimir resumen</Button>
              <Button onClick={()=>{if(reservation?.checkOutDate && reservation.checkOutDate>getLocalToday()){forceOperationalDepartureReview.current=true;void requestBalanceCheckout();}else checkoutOnly.mutate();}} disabled={checkoutOnly.isPending || isSubmitting || folioLoading} data-testid="button-checkout-without-issuance">{checkoutOnly.isPending ? "Cerrando estadía…" : "Dar check-out"}</Button>
            </div>
          </div>}
          {/* ── Prefactura (cargos + cobro en una sola pantalla) ──────────── */}
          {step < 3 && !canCheckoutWithoutCollection && (
          <div className="space-y-4">
            {/* Reservation notes stay visible in both checkout and billing entry points. */}
            {reservationData?.notes && (
              <div className="text-sm bg-muted/30 rounded-md p-3" data-testid="prefactura-reservation-notes">
                <div className="text-muted-foreground mb-1">Notas de la reserva:</div>
                <div style={{ whiteSpace: "pre-wrap" }}>{reservationData.notes}</div>
              </div>
            )}
            {/* Alerts for checkout mode */}
            {mode === "checkout" && reservation && (reservation as any).status !== "checked_in" && (
              <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
                <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800 dark:text-amber-300">Check-in no procesado en el sistema. El check-out se registrará directamente.</p>
              </div>
            )}
            {mode === "checkout" && isHistorical && (
              <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
                <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800 dark:text-amber-300">Cierre histórico — salida programada: {formatDateAR(reservationData?.checkOutDate)}.</p>
              </div>
            )}
            {/* Already-paid-and-invoiced (or nothing to bill at all): block a new invoice, only allow checkout */}
            {canCheckoutWithoutCollection && !alreadyPaidAndInvoiced && <div className="rounded-lg border border-green-300 bg-green-50 dark:bg-green-950/40 px-4 py-3 text-sm" data-testid="checkout-paid-without-invoice">
              <p className="font-semibold">El saldo de la estadía está saldado.</p>
              <p>Podés dar el check-out sin emitir otra factura ni cobrar nuevamente. Los comprobantes, créditos o conciliaciones pendientes se conservan para su gestión por separado.</p>
            </div>}
            {alreadyPaidAndInvoiced && (
              <div className="flex items-start gap-3 rounded-lg border border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-950/40 px-4 py-3">
                <CircleCheck className="h-4 w-4 text-green-600 mt-0.5 shrink-0" />
                <div className="text-sm text-green-800 dark:text-green-300 space-y-0.5">
                  {hasNothingToInvoice ? (
                    <>
                      <p className="font-semibold">Esta reserva no tiene nada para facturar.</p>
                      <p>Tarifa y cargos en $0 — no hay ningún comprobante que emitir. Solo podés dar el check-out.</p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">Esta reserva ya está cobrada y facturada.</p>
                      <p>El saldo es $0 y ya existe un comprobante emitido. No se puede generar una nueva factura — solo podés dar el check-out.</p>
                    </>
                  )}
                </div>
              </div>
            )}
            {(mode === "checkout" || doCheckout) && isEarlyCheckout && (
              <div className="flex items-start gap-3 rounded-lg border border-orange-300 bg-orange-50 dark:border-orange-800 dark:bg-orange-950/40 px-4 py-3">
                <AlertCircle className="h-4 w-4 text-orange-600 mt-0.5 shrink-0" />
                <p className="text-sm text-orange-800 dark:text-orange-300">Salida anticipada — la salida programada era {formatDateAR(reservationData?.checkOutDate)}.</p>
              </div>
            )}

            {folio?.groupId&&!closedStayOnly&&<GroupRoomAccount key={String(reservationId)} reservationId={String(reservationId)} disabled={hasPendingSubmission||isSubmitting} onSaved={async()=>{await refetchFolio();await refetchEmittedInvoices();}}/>}
            {invoiceOnly&&<p className="rounded border p-3 text-sm">{closedStayOnly ? "Se facturan únicamente los conceptos pendientes. Los pagos, el saldo por cobrar y el check-out se conservan; la habitación puede seguir ocupada por otro huésped." : "Facturación de conceptos pendientes del grupo. Esta acción no registra dinero nuevo ni traslada deuda a otra cuenta. Para cobrar o aplicar un anticipo, usá las acciones de la cuenta de arriba."}</p>}
            <fieldset disabled={hasPendingSubmission || hasPendingAccountCheckout || isSubmitting || correctReceptionAttempt.isPending} className={`space-y-4 ${hasPendingSubmission || hasPendingAccountCheckout ? "pointer-events-none opacity-70" : ""}`} data-testid="prefactura-editable-fields">
            {canChooseGroupBillingAction && !closedStayOnly && <section className="rounded-lg border p-3">
              <Label htmlFor="group-billing-action">Qué querés hacer con estos cargos</Label>
              <select id="group-billing-action" className="mt-1 block w-full rounded border bg-background p-2 text-sm" value={invoiceOnly ? 'invoice_only' : 'collect_and_invoice'} onChange={event => { setGroupBillingAction(event.target.value as typeof groupBillingAction); setSaleCondition('contado'); setSubmitError(null); }}>
                <option value="collect_and_invoice">Cobrar y facturar estos cargos</option>
                <option value="invoice_only">Sólo facturar</option>
              </select>
              <p className="mt-1 text-xs text-muted-foreground">{invoiceOnly ? 'Emite la factura y conserva el saldo por cobrar. No registra dinero en Caja.' : 'Registra el medio de pago y el dinero recibido ahora en Caja, además de emitir la factura.'}</p>
              {!invoiceOnly&&(groupAccount.data?.unassigned>0||groupAccount.data?.reviewReceipts?.length>0)&&<label className="mt-2 flex items-center gap-2 text-sm"><Checkbox checked={groupNewMoneyConfirmed} onCheckedChange={value=>setGroupNewMoneyConfirmed(value===true)}/>Este pago individual se recibió por separado del grupo. No utilizar los anticipos grupales.</label>}
            </section>}
            <section className="rounded-lg border bg-card/50 px-4 py-3" aria-label="Identidad y comprobante">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Identidad y comprobante</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <Label className="mb-1 block text-[11px] text-muted-foreground">Facturar a</Label>
                  <Select value={billingTarget} onValueChange={(value) => handleBillingTargetChange(value as any)} disabled={billingTargetLocked}>
                    <SelectTrigger className="h-8 text-sm" data-testid="select-billing-target" title={billingTargetLocked ? "La reserva tiene una entidad asociada — no se puede cambiar el destinatario aquí" : undefined}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {allowedBillingTargets.includes("guest") && <SelectItem value="guest"><span className="flex items-center gap-2"><User className="h-3.5 w-3.5" />Huésped</span></SelectItem>}
                      {allowedBillingTargets.includes("company") && <SelectItem value="company"><span className="flex items-center gap-2"><Building2 className="h-3.5 w-3.5" />Empresa</span></SelectItem>}
                      {allowedBillingTargets.includes("agency") && <SelectItem value="agency"><span className="flex items-center gap-2"><Building2 className="h-3.5 w-3.5" />Agencia</span></SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
                {billingTarget === "company" && (
                  <div>
                    <Label className="mb-1 block text-[11px] text-muted-foreground">Empresa</Label>
                    {billingTargetLocked ? <Input value={razonSocial} readOnly className="h-8 text-sm bg-muted" /> : (
                      <Select value={billingEntityId} onValueChange={(value) => handleEntitySelect(value, "company")}>
                        <SelectTrigger className="h-8 text-sm" data-testid="select-billing-company"><SelectValue placeholder="Seleccionar empresa..." /></SelectTrigger>
                        <SelectContent>{companies.filter((company: any) => company.id).map((company: any) => <SelectItem key={company.id} value={String(company.id)}>{company.razonSocial || company.nombreFantasia}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    {!billingTargetLocked && <Button type="button" variant="ghost" size="sm" className="h-7 px-1 text-xs" data-testid="button-new-billing-company" disabled={isSubmitting || hasPendingSubmission || createBillingCompany.isPending} onClick={() => setShowCreateCompany(true)}><Plus className="h-3 w-3 mr-1" />Nueva empresa</Button>}
                  </div>
                )}
                {billingTarget === "agency" && (
                  <div>
                    <Label className="mb-1 block text-[11px] text-muted-foreground">Agencia</Label>
                    {billingTargetLocked ? <Input value={razonSocial} readOnly className="h-8 text-sm bg-muted" /> : (
                      <Select value={billingEntityId} onValueChange={(value) => handleEntitySelect(value, "agency")}>
                        <SelectTrigger className="h-8 text-sm" data-testid="select-billing-agency"><SelectValue placeholder="Seleccionar agencia..." /></SelectTrigger>
                        <SelectContent>{agencies.filter((agency: any) => agency.id).map((agency: any) => <SelectItem key={agency.id} value={String(agency.id)}>{agency.razonSocial || agency.nombreFantasia}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                  </div>
                )}
                <div><Label className="mb-1 block text-[11px] text-muted-foreground">Razón social / Nombre</Label><Input value={razonSocial} readOnly className="h-8 text-sm bg-muted" /></div>
                <div><Label className="mb-1 block text-[11px] text-muted-foreground">{documentType || (cuit ? "CUIT" : "Documento")}</Label><Input value={cleanIdentifier(cuit) || cleanIdentifier(dni)} readOnly placeholder="Sin identificación registrada" className="h-8 text-sm bg-muted" /></div>
                <div><Label className="mb-1 block text-[11px] text-muted-foreground">Condición IVA</Label><Input value={condicionIva} readOnly className="h-8 text-sm bg-muted" /></div>
                <div><Label className="mb-1 block text-[11px] text-muted-foreground">Nacionalidad</Label><Input value={nationality || nationalityCode || "No registrada"} readOnly className="h-8 text-sm bg-muted" /></div>
                <div className="lg:col-span-2"><Label className="mb-1 block text-[11px] text-muted-foreground">Domicilio</Label><Input value={domicilio || "No registrado"} readOnly className="h-8 text-sm bg-muted" /></div>
                <div>
                  <Label className="mb-1 block text-[11px] text-muted-foreground">Tipo de comprobante</Label>
                  <Select value={tipo} onValueChange={setTipo}><SelectTrigger className="h-8 text-sm" data-testid="select-receipt-type"><SelectValue /></SelectTrigger><SelectContent>{filteredTipoOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>
                  {facturaANeedsCuit && <p className="mt-1 text-xs text-amber-700">Factura A requiere CUIT válido de 11 dígitos y condición fiscal compatible.</p>}
                </div>
                <div>
                  <Label className="mb-1 block text-[11px] text-muted-foreground">Punto de venta</Label>
                  <Select disabled={hasPendingSubmission || !billingConfig} value={puntoVenta} onValueChange={setPuntoVenta}><SelectTrigger className="h-8 text-sm"><SelectValue placeholder="PV..." /></SelectTrigger><SelectContent>{retainedPoint && !posOptions.some(point => Number(point.numero) === Number(retainedPoint)) && <SelectItem disabled value={String(retainedPoint)}>PV {retainedPoint} — {pendingAttempt?.invoice || receptionStatus?.invoice ? "comprobante emitido" : "intento anterior, requiere revisión"}</SelectItem>}{posOptions.map((pos: any) => <SelectItem key={pos.id} value={String(pos.numero)}>PV {String(pos.numero).padStart(4, "0")} {pos.nombre ? `— ${pos.nombre}` : ""}</SelectItem>)}</SelectContent></Select>
                  {pointError && <p role="status" data-testid="billing-point-error" className="mt-1 text-xs text-amber-700 dark:text-amber-400">{pointError}</p>}
                </div>
                <div>
                  <Label className="mb-1 block text-[11px] text-muted-foreground">{invoiceOnly?"Registro económico":"Condición de venta"}</Label>
                  {invoiceOnly?<Input readOnly value="Solo facturación; conserva los pagos" className="h-8 text-sm"/>:<Select disabled={invoiceOnly} value={invoiceOnly?"contado":saleCondition} onValueChange={(value) => { setSubmitError(null); setSaleCondition(value as SaleCondition); }}>
                    <SelectTrigger className="h-8 text-sm" data-testid="select-sale-condition"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="contado">{SALE_CONDITION_LABELS.contado}</SelectItem><SelectItem value="cuenta_corriente" disabled={!billingEntityId}>{SALE_CONDITION_LABELS.cuenta_corriente}</SelectItem></SelectContent>
                  </Select>}
                  {!invoiceOnly && saleCondition === "cuenta_corriente" && <p className="mt-1 text-xs text-muted-foreground">Se registra como cargo a la cuenta de la entidad; no genera cobro de caja.</p>}
                </div>
              </div>
              {isFiscalTipo && ambiente === "ficticio" && <p className="mt-2 flex items-center gap-1 text-xs text-yellow-700"><AlertTriangle className="h-3 w-3" />Modo ficticio — CAE simulado</p>}
              {!isFiscalTipo && <p className="mt-2 text-xs text-muted-foreground">Comprobante interno, sin CAE</p>}
            </section>

            {!readOnlyStay && !hasPendingSubmission && !alreadyPaidAndInvoiced && !canCheckoutWithoutCollection && (
              <div className="rounded-lg border p-3 space-y-3">
                <Button variant="outline" size="sm" onClick={() => setShowDiscount(!showDiscount)} disabled={readOnlyStay || isSubmitting || tipo === "FT" || !isFiscalTipo}>
                  {showDiscount ? <X className="mr-1 h-4 w-4" /> : <Plus className="mr-1 h-4 w-4" />}
                  {showDiscount ? "Quitar descuento" : "Agregar descuento"}
                </Button>
                {showDiscount && <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div><Label>Tipo de descuento</Label><Select value={discountType} onValueChange={v => setDiscountType(v as "percent" | "fixed")}>
                      <SelectTrigger aria-label="Tipo de descuento"><SelectValue /></SelectTrigger><SelectContent>
                        <SelectItem value="percent">Porcentaje</SelectItem><SelectItem value="fixed">Importe fijo</SelectItem>
                      </SelectContent></Select></div>
                    <div><Label htmlFor="checkout-discount-value">{discountType === "percent" ? "Porcentaje (%)" : "Importe ($)"}</Label>
                      <Input id="checkout-discount-value" inputMode="decimal" value={discountValue} onChange={e => setDiscountValue(e.target.value)} /></div>
                    <div><Label htmlFor="checkout-discount-reason">Motivo del descuento *</Label>
                      <Input id="checkout-discount-reason" maxLength={500} value={discountReason} onChange={e => setDiscountReason(e.target.value)} /></div>
                  </div>
                  {discountError ? <p className="text-sm text-destructive" role="alert">{discountError}</p> :
                    <p className="text-sm" data-testid="checkout-discount-summary">Total original: ${fmtMoney(checkoutDiscount!.originalTotal)} · Descuento: −${fmtMoney(checkoutDiscount!.amount)} · Total final: ${fmtMoney(totalSelected)}</p>}
                </>}
              </div>
            )}
            {vatBasis?.origin === 'ota' && vatBasis.sources?.accommodation && <div className="rounded-lg border p-3 text-sm" aria-label="IVA de alojamiento informado por la OTA">
              <p>Importes de alojamiento aplicados al folio, en pesos:</p>
              <p>Tarifa sin IVA: ${fmtMoney((vatBasis.sources.accommodation.grossCents - vatBasis.sources.accommodation.vatCents) / 100)} · IVA informado: ${fmtMoney(vatBasis.sources.accommodation.vatCents / 100)} · Total: ${fmtMoney(vatBasis.sources.accommodation.grossCents / 100)}</p>
            </div>}
            {vatBasis?.origin === 'ota' && vatBasis.status === 'unconfirmed' && tipo !== 'FT' &&
              <p className="text-sm text-muted-foreground">La OTA no informó un desglose de IVA verificable. Se conserva el total recibido; la ausencia del desglose no acredita una exención.</p>}
            {tipo === 'FT' && vatBasis?.origin === 'ota' && <div className="rounded-lg border p-3 space-y-3 text-sm">
              {vatBasis.status === 'reported' ? <p>Se utiliza el IVA informado por el canal. Si informó IVA cero, el importe se conserva sin otro descuento. Verificá los requisitos fiscales de Factura T.</p> : <>
                <p>La OTA no informó un desglose de IVA verificable. Revisá la reserva original antes de confirmar el importe de Factura T.</p>
                <div><Label htmlFor="ota-vat-treatment">Tratamiento del importe OTA</Label>
                  <select id="ota-vat-treatment" className="flex h-9 w-full rounded-md border bg-background px-3" value={otaVatTreatment} onChange={event => setOtaVatTreatment(event.target.value as typeof otaVatTreatment)}>
                    <option value="">Seleccioná luego de verificar</option>
                    <option value="included">Incluye IVA 21%: corresponde retirarlo</option>
                    <option value="already_net">Ya está sin IVA: conservar el importe</option>
                  </select>
                </div>
                <div><Label htmlFor="ota-vat-reason">Motivo y referencia de la verificación</Label>
                  <Input id="ota-vat-reason" maxLength={500} value={otaVatReason} onChange={event => setOtaVatReason(event.target.value)} placeholder="Por ejemplo: desglose confirmado en la reserva del canal" />
                </div>
                {tourismVatError && <p role="alert" className="text-destructive">{tourismVatError}</p>}
              </>}
            </div>}
            {/* Live financial summary; the charge table below can remain collapsed. */}
            {folio && (
              <section className="overflow-hidden rounded-lg border bg-card" aria-label="Resumen de cuenta">
                <div className="grid grid-cols-2 divide-x divide-y sm:grid-cols-5 sm:divide-y-0">
                  <div className="px-3 py-2.5 sm:px-4">
                    <div className="text-[10px] text-muted-foreground">Saldo total del folio</div>
                    <div className="font-semibold" data-testid="folio-operational-balance">${fmtMoney(operationalBalance)}</div>
                  </div>
                  <div className="px-3 py-2.5 sm:px-4">
                    <div className="text-[10px] text-muted-foreground">Importe a facturar</div>
                    <div className="font-semibold text-primary" data-testid="text-importe-a-facturar">${fmtMoney(canChooseGroupBillingAction ? invoiceAmount : totalSelected)}</div>
                    {tipo === "FT" && <div className="text-[10px]" data-testid="text-factura-t-reintegro-note">{tourismVatError ? 'IVA pendiente de verificación' : 'Reintegro turismo — importe sin IVA'}</div>}
                  </div>
                  <div className="px-3 py-2.5 sm:px-4">
                    <div className="text-[10px] text-muted-foreground">Crédito liberado</div>
                    <div className="font-semibold text-amber-700">${fmtMoney(folio.financialSummary?.availableReleasedCredit ?? folio.financialSummary?.releasedAvailableAdvance ?? 0)}</div>
                  </div>
                  <div className="px-3 py-2.5 sm:px-4">
                    <div className="text-[10px] text-muted-foreground">{canChooseGroupBillingAction ? "Ya pagado aplicado a esta factura" : "Crédito aplicado"}</div>
                    <div className="font-semibold text-green-700">${fmtMoney(appliedCreditForSelection)}</div>
                  </div>
                  <div className="px-3 py-2.5 sm:px-4">
                    {invoiceOnly || saleCondition === "cuenta_corriente" ? (
                      <>
                        <div className="text-[10px] text-muted-foreground">Cobro de caja</div>
                        <div className="font-semibold text-muted-foreground">{invoiceOnly ? '$0,00 · sin cobro nuevo' : 'No corresponde'}</div>
                      </>
                    ) : (
                      <>
                        <div className="text-[10px] text-muted-foreground">Cobro preparado · resta</div>
                        <div className="font-semibold">
                          <span className="text-green-700" data-testid="summary-payments-registered">${fmtMoney(totalPayments)}</span>
                          <span className="px-1 text-muted-foreground">·</span>
                          <span className={saldoRestante > 0.01 ? "text-red-600" : "text-green-700"} data-testid="summary-payment-remaining">${fmtMoney(Math.max(0, saldoRestante))}</span>
                        </div>
                        {saldoRestante < -0.01 && <div className="text-[10px] text-amber-700">Sobrepago ${fmtMoney(Math.abs(saldoRestante))}</div>}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-muted-foreground">
                      {closedStayOnly ? "Cobro nuevo en esta operación" : saleCondition === "cuenta_corriente" && !invoiceOnly ? "Cargo a cuenta corriente" : canChooseGroupBillingAction ? "Dinero que se recibe ahora" : "Nuevo cobro requerido"}
                    </div>
                    <div className="text-xl font-bold text-amber-800" data-testid="new-charge-required">${fmtMoney(accountCheckoutOnly || accountCheckoutAttempt ? accountCheckoutAmount : selectedBalance)}</div>
                    {saleCondition === "cuenta_corriente" && !invoiceOnly && <div className="text-xs text-muted-foreground">No es dinero de caja: se registra en la cuenta de la entidad.</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="apply-released-credit"
                      checked={applyReleasedCredit}
                      disabled={(folio.financialSummary?.availableReleasedCredit ?? folio.financialSummary?.releasedAvailableAdvance ?? 0) <= 0.01}
                      onCheckedChange={(checked) => setApplyReleasedCredit(checked === true)}
                    />
                    <Label htmlFor="apply-released-credit" className="cursor-pointer text-xs">
                      Aplicar crédito a esta selección (reduce el nuevo cobro, no lo facturado)
                    </Label>
                  </div>
                </div>
                {(folio.payments || []).length > 0 && (
                  <div className="border-t px-4 py-2 text-xs text-muted-foreground">
                    <button type="button" className="font-medium text-primary" onClick={() => setShowCreditDetail(current => !current)} aria-expanded={showCreditDetail}>
                      {showCreditDetail ? "Ocultar detalle del crédito" : "Ver detalle del crédito"}
                    </button>
                    {showCreditDetail && <p className="mt-2">Cobros históricos: ${fmtMoney(folio.financialSummary?.historicalPayments ?? folio.totalPayments)} · anticipo liberado por NC: ${fmtMoney(folio.financialSummary?.releasedAvailableAdvance ?? 0)}. El crédito reduce el nuevo cobro, no el importe fiscal a facturar.</p>}
                  </div>
                )}
                {mode === "checkout" && operationalBalance > 0.01 && allBillableItems.length === 0 && (
                  <div className="mx-4 mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
                    {accountCheckoutOnly
                      ? <>El saldo de ${fmtMoney(operationalBalance)} se trasladará a la cuenta corriente de {accountCheckoutName} al confirmar el cierre.</>
                      : <>El folio tiene ${fmtMoney(operationalBalance)} pendientes y no hay cargos para volver a facturar. Para cerrar con deuda, elegí Cuenta Corriente y confirmá la entidad que recibirá el saldo.</>}
                  </div>
                )}
              </section>
            )}

            {/* Charges are secondary detail: eligible items remain selected by the existing initialization. */}
            <section className="overflow-hidden rounded-lg border">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 bg-muted/30 px-4 py-3 text-left"
                onClick={() => setChargesOpen((value) => !value)}
                aria-expanded={chargesOpen}
                aria-controls="prefactura-charges-panel"
              >
                <span>
                  <span className="block text-sm font-semibold">Cargos de la habitación</span>
                  <span className="block text-xs text-muted-foreground">{selectedIds.size} cargos seleccionados · revisá o desmarcá los que no correspondan</span>
                </span>
                <span className="text-sm text-primary">{chargesOpen ? "Ocultar cargos" : "Revisar cargos"}</span>
              </button>
              {chargesOpen && <div id="prefactura-charges-panel" className="border-t p-3">
            {/* Agregar cargo sin salir del check-out */}
            <div className="flex items-center justify-end">
              {!showAddCharge && !readOnlyStay && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddCharge(true)}
                  data-testid="button-open-add-charge"
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Agregar cargo
                </Button>
              )}
            </div>
            {showAddCharge && (
              <div className="rounded-md border bg-muted/20 p-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">Tipo</Label>
                    <Select value={addChargePresetId} onValueChange={handleAddChargePresetSelect}>
                      <SelectTrigger className="h-8 text-sm" data-testid="select-add-charge-preset"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {addChargePresets.map(p => (
                          <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">Monto</Label>
                    <Input
                      type="number"
                      className="h-8 text-sm"
                      value={addChargeAmount}
                      onChange={(e) => setAddChargeAmount(e.target.value)}
                      data-testid="input-add-charge-amount"
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">Descripción</Label>
                  <Input
                    className="h-8 text-sm"
                    value={addChargeDescription}
                    onChange={(e) => setAddChargeDescription(e.target.value)}
                    data-testid="input-add-charge-description"
                  />
                </div>
                {!!addChargePresets.find(p=>p.id===addChargePresetId)?.hospitalityRules?.length&&<label className="block text-sm">Cantidad<Input type="number" min={1} max={10000} value={addChargeHospitalityQty} onChange={e=>setAddChargeHospitalityQty(Number(e.target.value))} aria-label="Cantidad de unidades del cargo"/></label>}
                <RoomChargeHospitalityPreview preset={addChargePresets.find(p=>p.id===addChargePresetId)} quantity={addChargeHospitalityQty}/>
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => { setShowAddCharge(false); setAddChargePresetId("manual"); setAddChargeDescription(""); setAddChargeAmount(""); }}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isAddingCharge}
                    onClick={handleAddCharge}
                    data-testid="button-confirm-add-charge"
                  >
                    {isAddingCharge ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Plus className="h-3.5 w-3.5 mr-1.5" />}
                    Agregar
                  </Button>
                </div>
              </div>
            )}

            {/* Charges table */}
            {folioLoading ? (
              <div className="flex items-center justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : folio ? (
               <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="w-8"></TableHead>
                      <TableHead>Descripción</TableHead>
                      <TableHead className="w-28 text-right">Total</TableHead>
                      <TableHead className="w-24 text-right">Ya facturado</TableHead>
                      <TableHead className="w-24 text-right">Pendiente</TableHead>
                      <TableHead className="w-10"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {folio.accommodationNights?.some(n=>n.derived) && <TableRow><TableCell colSpan={5} className="text-xs text-muted-foreground">Reserva anterior: detalle distribuido desde el total contratado; no representa tarifas históricas por fecha.</TableCell></TableRow>}
                    {!!folio.accommodationNights?.length && (getInvoicedAmountsByCharge(coverageInvoices, closedStayOnly).accommodation||0)>0 && <TableRow><TableCell colSpan={5} className="text-xs text-muted-foreground">Facturación anterior agrupada: la cobertura se aplica por orden de fechas para calcular el saldo disponible. No acredita qué noche se facturó históricamente; la edición de importes permanece bloqueada.</TableCell></TableRow>}
                    {!!folio.accommodationNights?.length && folio.accommodationNights.map(night=>{
                      const item={id:night.id,originalAmount:night.amount,description:itemDescriptions[night.id]||`Alojamiento Hab. ${folio.roomNumber} · noche ${night.date.split('-').reverse().join('/')}`};
                      return <ChargeRow key={item.id} selectionDisabled={night.amount<=0} id={item.id} amount={item.originalAmount} description={item.description}
                        alreadyPaid={Math.max(0,item.originalAmount-(remainingAmountsByCharge[item.id]??item.originalAmount))} alreadyInvoiced={fullyInvoicedChargeIds.has(item.id)} selected={selectedIds.has(item.id)}
                        onToggle={()=>{if(fullyInvoicedChargeIds.has(item.id))return;setSelectedIds(prev=>{const next=new Set(prev);next.has(item.id)?next.delete(item.id):next.add(item.id);return next;});}}
                        editing={editingId===item.id} editingValue={editingValue} onStartEdit={()=>startEdit(item.id,item.description)} onEditChange={setEditingValue} onSaveEdit={saveEdit} onCancelEdit={()=>setEditingId(null)}
                        editAction={!closedStayOnly && <PrefacturaNightEdit reservationId={String(reservationId)} date={night.date} amount={night.amount} total={folio.roomTotal} revision={folio.pricingRevision||0} disabled={isSubmitting||hasPendingSubmission||!!serverAttempt||discoveringOperation||!!operationDiscoveryError||(getInvoicedAmountsByCharge(coverageInvoices, closedStayOnly).accommodation||0)>0.005||(invoicedAmountsByCharge[item.id]||0)>0.005} onSaved={async()=>{await refetchFolio();await refetchEmittedInvoices();setItemDescriptions(prev=>{const next={...prev};delete next[item.id];return next;});}}/>}/>;
                    })}
                    {/* Accommodation row */}
                    {folio.roomTotal > 0 && !folio.accommodationNights?.length && (
                      <ChargeRow
                        id="accommodation"
                        amount={folio.roomTotal}
                        description={itemDescriptions["accommodation"] || `Alojamiento Hab. ${folio.roomNumber} (${folio.nights} noche${folio.nights !== 1 ? "s" : ""})`}
                        alreadyPaid={Math.max(0, folio.roomTotal - (remainingAmountsByCharge.accommodation ?? folio.roomTotal))}
                        alreadyInvoiced={fullyInvoicedChargeIds.has("accommodation")}
                        selected={selectedIds.has("accommodation")}
                        onToggle={() => { if (fullyInvoicedChargeIds.has("accommodation")) return; setSelectedIds(prev => { const n = new Set(prev); n.has("accommodation") ? n.delete("accommodation") : n.add("accommodation"); return n; }); }}
                        editing={editingId === "accommodation"}
                        editingValue={editingValue}
                        onStartEdit={() => startEdit("accommodation", itemDescriptions["accommodation"] || `Alojamiento Hab. ${folio.roomNumber} (${folio.nights} noche${folio.nights !== 1 ? "s" : ""})`)}
                        onEditChange={setEditingValue}
                        onSaveEdit={saveEdit}
                        onCancelEdit={() => setEditingId(null)}
                        onTransfer={readOnlyStay ? undefined : () => { setTransferCharge({ id: "accommodation", description: `Alojamiento Hab. ${folio.roomNumber}`, maxAmount: transferRemaining?.accommodation ?? folio.roomTotal, originalAmount: folio.roomTotal }); setTransferDialogOpen(true); }}
                      />
                    )}
                    {(folio.charges || []).some((charge:any)=>chargeUnits(charge).length>1 && (getInvoicedAmountsByCharge(coverageInvoices, closedStayOnly)[String(charge.id)]||0)>0.005) && <TableRow><TableCell colSpan={6} className="text-sm text-muted-foreground">Los importes facturados antes de separar unidades se distribuyen sobre las unidades disponibles, conservando el saldo pendiente del cargo original.</TableCell></TableRow>}
                    {/* Extra charges */}
                    {(() => {
                      // Build set of already-reversed charge IDs by scanning [rev:X] tags
                      const reversedIds = new Set<string>();
                      (folio.charges || []).forEach((c: any) => {
                        const m = c.description?.match(/\[rev:([^\]]+)\]/);
                        if (m) reversedIds.add(m[1]);
                      });
                      return (folio.charges || []).filter((charge: any) => !isReservationCreditNoteAdjustment(charge)).flatMap(chargeUnitsForDisplay).map((charge: any) => {
                        const isUnit = !!unitParent(String(charge.id));
                        const restaurantOrderNum = restaurantOrderNumberForCharge(charge);
                        const isTransfer = charge.category === "transfer_out" || charge.category === "transfer_in" || charge.billingTransferred;
                        const isReversal = charge.description?.includes("[rev:") ?? false;
                        const alreadyReversed = reversedIds.has(String(charge.id));
                        return (
                          <ChargeRow
                            key={charge.id}
                            onViewOrigin={restaurantOrderNum ? () => setRestaurantVoucher({reservationId:String(reservationId),orderNumber:restaurantOrderNum}) : undefined}
                            editAction={!readOnlyStay && !isUnit && !isSubmitting && !hasPendingSubmission && !isTransfer && !fullyInvoicedChargeIds.has(String(charge.id)) ? <ReservationChargeEdit reservationId={String(reservationId)} chargeId={String(charge.id)} onEditDescription={charge.category === "restaurant" ? () => startEdit(String(charge.id), itemDescriptions[String(charge.id)] || charge.description) : undefined} onSaved={() => { setItemDescriptions(prev => { const next = { ...prev }; delete next[String(charge.id)]; return next; }); }} /> : undefined}
                            voidAction={!readOnlyStay && !isUnit && !isSubmitting && !hasPendingSubmission && !isTransfer && charge.status !== "anulado" && !(invoicedAmountsByCharge[String(charge.id)] > 0.005) ? <ReservationChargeVoid reservationId={String(reservationId)} charge={{id:String(charge.id),description:charge.description,amount:String(charge.amount),category:charge.category}} role={user?.role} onSaved={()=>{setItemDescriptions(prev=>{const next={...prev};delete next[String(charge.id)];return next;});}}/> : undefined}
                            id={String(charge.id)}
                            amount={Number(charge.amount)}
                            description={itemDescriptions[String(charge.id)] || charge.description}
                            date={charge.date}
                            alreadyPaid={Math.max(0, Number(charge.amount) - (remainingAmountsByCharge[String(charge.id)] ?? Number(charge.amount)))}
                            alreadyInvoiced={!isTransfer && fullyInvoicedChargeIds.has(String(charge.id))}
                            selected={!isTransfer && selectedIds.has(String(charge.id))}
                            onToggle={() => { if (isTransfer || fullyInvoicedChargeIds.has(String(charge.id))) return; setSelectedIds(prev => { const n = new Set(prev); const k = String(charge.id); n.has(k) ? n.delete(k) : n.add(k); return n; }); }}
                            editing={editingId === String(charge.id)}
                            editingValue={editingValue}
                            onStartEdit={() => startEdit(String(charge.id), itemDescriptions[String(charge.id)] || charge.description)}
                            onEditChange={setEditingValue}
                            onSaveEdit={saveEdit}
                            onCancelEdit={() => setEditingId(null)}
                            onTransfer={readOnlyStay || isTransfer || isUnit ? undefined : () => { setTransferCharge({ id: String(charge.id), description: charge.description, maxAmount: transferRemaining?.charges?.[String(charge.id)] ?? parseFloat(charge.amount), originalAmount: parseFloat(charge.amount) }); setTransferDialogOpen(true); }}
                            onRevert={(!closedStayOnly && isTransfer && !charge.billingTransferred && !charge.description?.includes('[selected-transfer:') && !isReversal && !alreadyReversed) ? () => { setRevertCharge({ id: String(charge.id), description: charge.description, amount: Math.abs(parseFloat(charge.amount)), category: charge.category }); setRevertDialogOpen(true); } : undefined}
                            alreadyReversed={alreadyReversed}
                            category={charge.billingTransferred ? 'transfer_out' : charge.category}
                          />
                        );
                      });
                    })()}
                    {(folio.fiscalAdjustments || []).map((adjustment: any) => (
                      <TableRow key={adjustment.id} className="bg-amber-50/50 dark:bg-amber-950/10">
                        <TableCell />
                        <TableCell className="text-sm text-amber-800 dark:text-amber-200">
                          Nota de Crédito fiscal — {adjustment.description.replace(/\s*\[nc:[^\]]+\]/, "")}
                        </TableCell>
                        <TableCell className="text-right text-sm font-medium text-amber-700 dark:text-amber-300">
                          ${fmtMoney(Math.abs(parseFloat(adjustment.amount) || 0))}
                        </TableCell>
                        <TableCell colSpan={3} className="text-xs text-muted-foreground">
                          No modifica el valor operativo del servicio
                        </TableCell>
                      </TableRow>
                    ))}
                    {/* Payments / advances already made */}
                    {(folio.payments || []).length > 0 && (
                      <>
                        <TableRow className="bg-muted/20">
                          <TableCell colSpan={6} className="py-1 px-3 text-xs text-muted-foreground font-medium">Cobros ya registrados</TableCell>
                        </TableRow>
                        {(folio.payments || []).map((p: any) => {
                          const available = availableAdvancePayments.find(advance => String(advance.id) === String(p.id));
                          return (
                          <TableRow key={p.id} className="opacity-80">
                            <TableCell />
                            <TableCell className="text-sm">
                              Cobro histórico · {RETENTION_METHOD_LABELS[p.method] || PAYMENT_METHOD_LABELS[p.method] || p.method}
                              {p.date ? <span className="text-xs text-muted-foreground ml-2">{formatDateAR(p.date)}</span> : null}
                              {available?.releasedFromCreditedInvoice && (
                                <span className="block text-xs text-amber-700 dark:text-amber-300">
                                  NC liberó ${fmtMoney(available.availableAdvanceAmount)} como anticipo disponible
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-sm text-green-700 dark:text-green-400" colSpan={4}>
                              − ${fmtMoney(p.amount)}
                            </TableCell>
                          </TableRow>
                          );
                        })}
                      </>
                    )}
                  </TableBody>
                </Table>
                <div className="border-t px-4 py-2 flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                    Desmarcar todos
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedIds(new Set(allBillableItems.map(item => item.id)))}
                    disabled={allBillableItems.length === 0}
                  >
                    Seleccionar todos los cargos elegibles
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-6">No se pudo cargar el folio.</p>
            )}
              </div>}
            </section>
            </fieldset>

          </div>
        )}

        {/* ── STEP 2: Cobro ──────────────────────────────────────────────────── */}
        {step < 3 && !canCheckoutWithoutCollection && (
          <div className="space-y-0">
            <fieldset disabled={hasPendingSubmission || hasPendingAccountCheckout || isSubmitting || correctReceptionAttempt.isPending} className={hasPendingSubmission || hasPendingAccountCheckout ? "pointer-events-none opacity-70" : ""}>
            {/* Zero-balance notice: no new payment required */}
            {!invoiceOnly && totalSelected > 0.01 && selectedBalance <= 0.01 && (
              <div className="flex items-start gap-3 rounded-lg border border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-950/40 px-4 py-3">
                <CircleCheck className="h-4 w-4 text-green-600 mt-0.5 shrink-0" />
                <p className="text-sm text-green-800 dark:text-green-300">
                  El saldo está cubierto por pagos anteriores — no es necesario registrar un nuevo cobro. Podés confirmar directamente.
                </p>
              </div>
            )}

            {/* Payment rows — only shown when there is an outstanding balance */}
            {saleCondition === "contado" && selectedBalance > 0.01 && (
             <div>
               <h3 className="text-base font-semibold mb-1">Cobro / dinero nuevo</h3>
               <p className="text-xs text-muted-foreground mb-2">El crédito aplicado reduce únicamente este cobro; no modifica el importe fiscal a facturar.</p>
               <Label className="text-sm font-medium mb-2 block">Formas de cobro</Label>
              <div className="space-y-3">
                {paymentRows.map((row, idx) => (
                  <div key={row.id} className="rounded-lg border p-3 space-y-2">
                     <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                       <div className="sm:col-span-3">
                        <Label className="text-xs text-muted-foreground mb-1 block">Monto</Label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.amount}
                          onChange={e => updateRow(row.id, "amount", e.target.value)}
                          placeholder="0.00"
                          className="h-8 text-sm"
                          data-testid={`input-payment-amount-${idx}`}
                        />
                      </div>
                       <div className="sm:col-span-4">
                        <Label className="text-xs text-muted-foreground mb-1 block">Método</Label>
                        <Select value={row.method} onValueChange={v => updateRow(row.id, "method", v)}>
                          <SelectTrigger className="h-8 text-sm" data-testid={`select-payment-method-${idx}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(PAYMENT_METHOD_LABELS).filter(([v])=>isFiscalTipo || isCashMethod(v)).map(([v, l]) => (
                              <SelectItem key={v} value={v} disabled={paymentRows.some(other => other.id !== row.id && other.method === v)}>
                                {l}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                       <div className="sm:col-span-4">
                        <p className="text-xs text-muted-foreground pb-2">
                          La referencia se registra una sola vez en el comprobante.
                        </p>
                      </div>
                       <div className="sm:col-span-1 flex justify-end">
                        {paymentRows.length > 1 && (
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => removeRow(row.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Retention toggle */}
                    {!row.retencionEnabled ? (
                      <Button
                        type="button" variant="ghost" size="sm"
                        className="h-6 px-2 text-xs text-muted-foreground"
                        onClick={() => updateRow(row.id, "retencionEnabled", true)}
                        data-testid={`btn-add-retencion-${idx}`}
                      >
                        Agregar retención impositiva
                      </Button>
                    ) : (
                      <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-900/10 dark:border-amber-800 p-2 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-amber-800 dark:text-amber-300">Retención impositiva</span>
                          <Button type="button" variant="ghost" size="sm" className="h-5 w-5 p-0 text-amber-700" onClick={() => { updateRow(row.id, "retencionEnabled", false); updateRow(row.id, "retencionMonto", ""); }}>
                            <X className="h-3 w-3" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label className="text-xs mb-1 block">Tipo</Label>
                            <Select value={row.retencionTipo} onValueChange={v => updateRow(row.id, "retencionTipo", v)}>
                              <SelectTrigger className="h-7 text-xs" data-testid={`select-retencion-tipo-${idx}`}><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="iibb">IIBB (Ingresos Brutos)</SelectItem>
                                <SelectItem value="ganancias">Ganancias</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <Label className="text-xs mb-1 block">Monto retenido</Label>
                            <Input type="number" step="0.01" min="0" value={row.retencionMonto} onChange={e => updateRow(row.id, "retencionMonto", e.target.value)} placeholder="0.00" className="h-7 text-xs" data-testid={`input-retencion-monto-${idx}`} />
                          </div>
                        </div>
                        {row.retencionMonto && parseFloat(row.retencionMonto) > 0 && row.amount && parseFloat(row.amount) > 0 && (
                          <p className="text-xs text-amber-800 dark:text-amber-300">
                            Neto ${fmtMoney(row.amount)} + Ret. {row.retencionTipo === "iibb" ? "IIBB" : "Ganancias"} ${fmtMoney(row.retencionMonto)} = <strong>Total cubierto: ${fmtMoney(parseFloat(row.amount) + parseFloat(row.retencionMonto))}</strong>
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <Button type="button" variant="outline" size="sm" className="mt-2 w-full" onClick={addRow}>
                <Plus className="h-4 w-4 mr-1" />Agregar forma de pago
              </Button>
            </div>
            )}

            <div className="space-y-1.5 mt-4">
              <Label className="text-sm font-medium">Referencia / Observaciones del comprobante</Label>
              <Input
                value={invoiceObservations}
                onChange={e => setInvoiceObservations(e.target.value)}
                placeholder="Ej: transferencia bancaria, cheque 1234, observación interna…"
                className="text-sm"
              />
            </div>

            </fieldset>

            {/* Split-balance-changed notice — shown when a reversal/NC changed the
                folio balance after the user already split into multiple rows */}
            {splitBalanceChanged && paymentRows.length > 1 && selectedBalance > 0.01 && (
              <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
                <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800 dark:text-amber-300">
                  El balance del folio cambió. Revisá los montos de pago.
                </p>
              </div>
            )}

            {hasPendingSubmission && (!receptionStatus || automaticRecoveryAction || automaticRecoveryError) && (
              <div role={automaticRecoveryError ? "alert" : "status"} className="rounded-md border p-3 text-sm" data-testid="prefactura-automatic-recovery">
                {automaticRecoveryError || (automaticRecoveryRunning ? "Actualizando automáticamente la operación original…" : "Verificando el estado de la operación…")}
              </div>
            )}
            {((hasPendingSubmission && !!receptionStatus && !automaticRecoveryAction && !automaticRecoveryError) || hasPendingAccountCheckout || serverAttempt || rejectionError) && (
              <div role="alert" className="rounded-md border border-amber-300 p-3 space-y-2">
                {folio?.groupId&&<p className="text-sm">Podés completar el cobro y el cierre de esta habitación desde esta prefactura. Se conservan los datos del intento original; las otras habitaciones del grupo no se cierran.</p>}
                <p className="text-sm">{rejectionError ? "No se pudo consultar el intento fiscal. Volvé a abrir la prefactura antes de emitir." : serverAttempt ? "Hay un intento A rechazado por la condición IVA Exento. Verificá el rechazo para recuperar los datos originales y preparar una Factura B sin emitir ni cobrar." : "La operación requiere revisión antes de continuar. Se conservan el comprobante y los pagos originales."}</p>
                {accountCheckoutAttempt && <div className="rounded border bg-background p-3 text-sm" data-testid="account-checkout-original-intent">
                  Cierre con traslado a Cuenta Corriente: ${fmtMoney(Number(accountCheckoutAttempt.expectedBalance))} a {accountCheckoutAttempt.entityName}. Se conserva el pedido original al reintentar.
                </div>}
                {pendingAttempt?.invoiceRequest && <div className="rounded border bg-background p-3 text-sm space-y-1" data-testid="billing-original-intent">
                  <p className="font-semibold">{receptionStatus?.stage === "cancelled" ? "Datos del intento anterior" : "Datos del intento que se va a completar"}</p>
                  <p>{pendingAttempt.invoiceRequest.cliente?.razonSocial || "Receptor original"} · {pendingAttempt.invoiceRequest.tipoComprobante} · PV {pendingAttempt.invoiceRequest.puntoVentaOverride ?? "original"}</p>
                  <ul aria-label="Conceptos del intento original">
                    {originalPrefacturaLines(pendingAttempt).map((line, index) => <li key={index}>{line.description}: ${fmtMoney(line.amount)}</li>)}
                  </ul>
                  <p className="font-semibold" data-testid="billing-original-total">
                    Total fiscal original: ${fmtMoney(originalPrefacturaLines(pendingAttempt).reduce((sum, line) => sum + line.amount, 0))}
                  </p>
                  <p>{pendingAttempt.invoiceRequest.reservationSettlementMethod === "cuenta_corriente" || pendingAttempt.invoiceRequest.cashFormaPago === "cuenta_corriente" ? "Cargo a Cuenta Corriente; sin cobro de caja." : pendingAttempt.payments.length ? pendingAttempt.payments.map(payment => `${PAYMENT_METHOD_LABELS[payment.method] || (String(payment.method).startsWith("retencion_") ? "Retención" : payment.method)}: $${fmtMoney(payment.amount)}`).join(" · ") : "Sin cobro nuevo preparado."}</p>
                  <p className="text-muted-foreground">Para cambiar estos datos, usá la acción de corrección cuando esté habilitada. El reintento conserva el pedido original.</p>
                </div>}
                {serverAttempt && !canCorrectExemptRejection && <p className="text-sm">Este intento requiere conciliación antes de continuar.</p>}
                {hasPendingSubmission && receptionStatus && <p className="my-2 text-sm" data-testid="billing-operation-state">
                  {(receptionStatus.cancelledCollection ? "La factura está anulada. Si el cobro se cargó por error, anulalo para poder refacturar con la forma de pago correcta." : receptionStatus.paymentConflictMessage) || receptionStatus.message || (receptionStatus.stage === "authorized" ? "La factura ya está emitida. Completá el registro pendiente sin volver a facturar." : receptionStatus.stage === "rejected" ? "ARCA rechazó este intento. Podés verificar el rechazo y corregir los datos." : receptionStatus.safeToCorrect ? "Este intento no llegó a solicitar autorización. Podés reintentar la misma operación o corregir los datos." : receptionStatus.stage === "uncertain" || receptionStatus.stage === "submitting" ? "Hay que verificar el resultado fiscal. Se conservará el mismo comprobante y los pagos originales." : "El intento original se conserva para una recuperación segura.")}
                </p>}
                {hasPendingSubmission && receptionStatus?.cancelledCollection && <CancelledCollectionCorrection key={`${reservationId}:${localOperationId}`} reservationId={String(reservationId)} operationId={localOperationId!} plan={receptionStatus.cancelledCollection} role={user?.role} disabled={isSubmitting || correctReceptionAttempt.isPending} onCompleted={result=>{if(viewScope.current.version===correctionViewVersion)void finishCancelledAttempt(result);}} />}
                {hasPendingSubmission && (receptionStatus?.safeToCorrect || receptionStatus?.canVerifyRejection || receptionStatus?.canCloseCancelled) && <Button type="button" variant="outline" onClick={() => correctReceptionAttempt.mutate()} disabled={isSubmitting || correctReceptionAttempt.isPending} data-testid="button-correct-reception-attempt">{correctReceptionAttempt.isPending ? "Verificando…" : receptionStatus.canCloseCancelled ? "Cerrar intento de factura anulada" : receptionStatus.canVerifyRejection ? "Verificar rechazo y corregir datos" : "Corregir datos del intento"}</Button>}
                {(hasPendingSubmission || hasPendingAccountCheckout) && (!serverAttempt || accountCheckoutAttempt) && (receptionStatus?.stage !== "cancelled" || accountCheckoutAttempt) && <Button onClick={() => {if(accountCheckoutAttempt)void doAccountCheckout();else void doSubmit();}} disabled={isSubmitting || folioLoading || !folio || (!accountCheckoutAttempt && (correctExemptRejection.isPending || correctReceptionAttempt.isPending || !!receptionStatus?.paymentConflicts?.length)) || (!accountCheckoutAttempt && (!!pointError || (receptionStatus?.stage === "blocked" && !receptionStatus?.canRetryNumberConflict) || receptionStatus?.canVerifyRejection === true || (receptionStatus?.stage === "corrected" && receptionStatus?.code !== "EXCESS_COLLECTION_SEPARATED")))} data-testid="button-retry-prefactura">
                  {isSubmitting ? "Procesando..." : "Completar operación pendiente"}
                </Button>}
                {canCorrectExemptRejection && <Button type="button" variant="outline" className="mt-2 sm:ml-2" disabled={isSubmitting || folioLoading || correctExemptRejection.isPending} onClick={() => correctExemptRejection.mutate()} data-testid="button-correct-exempt-rejection">
                  {correctExemptRejection.isPending ? "Verificando con ARCA…" : "Verificar rechazo y corregir a Factura B"}
                </Button>}
              </div>
            )}
            {selectionError && <p role="alert" className="text-sm text-destructive" data-testid="prefactura-selection-error">{selectionError}</p>}
            {submitError && (
              <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/20 px-4 py-3 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
                <p className="text-sm text-red-700 dark:text-red-400">{submitError}</p>
              </div>
            )}

            <div className="sticky bottom-0 z-10 mt-3 flex flex-col flex-wrap gap-2 border-t bg-background/95 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-end">
              {mode === "checkout" && (
                <div className="mr-auto flex items-center gap-2">
                  <Checkbox id="do-checkout" checked={doCheckout} onCheckedChange={value => {setDoCheckout(!!value);if(!value)continueDepartureAfterRecovery.current=false;}} />
                  <Label htmlFor="do-checkout" className="cursor-pointer text-xs">Hacer check-out al confirmar</Label>
                </div>
              )}
              <Button variant="outline" onClick={handleClose}>Cancelar</Button>
              {safeEmittedInvoices.length > 0 && (
                <>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span tabIndex={ncDisabled ? 0 : undefined}>
                          <Button variant="outline" size="sm" className="text-amber-700 border-amber-300 hover:bg-amber-50 disabled:pointer-events-none" onClick={() => setNcDialogOpen(true)} disabled={ncDisabled}>
                            <MinusCircle className="h-4 w-4 mr-1" />Nota de Crédito
                          </Button>
                        </span>
                      </TooltipTrigger>
                      {ncDisabled && <TooltipContent side="top">No hay facturas (FA/FB/FC/FT/FM/FMB) emitidas para esta reserva. La Nota de Crédito requiere al menos una factura base.</TooltipContent>}
                    </Tooltip>
                  </TooltipProvider>
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span tabIndex={ndDisabled ? 0 : undefined}>
                          <Button variant="outline" size="sm" className="text-blue-700 border-blue-300 hover:bg-blue-50 disabled:pointer-events-none" onClick={() => setNdDialogOpen(true)} disabled={ndDisabled}>
                            <PlusCircle className="h-4 w-4 mr-1" />Nota de Débito
                          </Button>
                        </span>
                      </TooltipTrigger>
                      {ndDisabled && <TooltipContent side="top">No hay facturas (FA/FB/FC/FT/FM/FMB) emitidas para esta reserva. La Nota de Débito requiere al menos una factura base.</TooltipContent>}
                    </Tooltip>
                  </TooltipProvider>
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => window.open(`/api/reservations/${reservationId}/folio/pdf`, "_blank")}>
                <Printer className="h-4 w-4 mr-1" />Imprimir resumen
              </Button>
              {!readOnlyStay && <Button variant="outline" size="sm" className="text-orange-700 border-orange-300 hover:bg-orange-50" onClick={() => {
                const selection = getSelectedFolioItems(selectedIds, folio!, itemDescriptions, remainingAmountsByCharge);
                setTransferSelection(selection.map(item => ({
                  id: item.id,
                  description: item.description,
                  amountCents: Math.round(item.amount * 100),
                  category: folio!.charges?.find(charge => String(charge.id) === (unitParent(item.id) || item.id))?.category,
                })));
                setShowBulkTransfer(true);
              }} disabled={folioLoading || !folio || totalSelected <= 0.01}>
                <ArrowRightLeft className="h-4 w-4 mr-1" />Transferir a otra hab.
              </Button>}
              {canCheckoutWithoutCollection && <Button onClick={()=>{if(reservation?.checkOutDate && reservation.checkOutDate>getLocalToday()){forceOperationalDepartureReview.current=true;void requestBalanceCheckout();}else checkoutOnly.mutate();}} disabled={checkoutOnly.isPending || isSubmitting || folioLoading} data-testid="button-checkout-without-issuance">{checkoutOnly.isPending ? "Cerrando estadía…" : <><LogOut className="h-4 w-4 mr-1" />Dar check-out</>}</Button>}
              {(canTransferCheckout || (mode === "checkout" && !!accountCheckoutAttempt)) && <Button variant="outline" onClick={()=>void requestBalanceCheckout()} disabled={isSubmitting || folioLoading} data-testid="button-review-checkout"><LogOut className="h-4 w-4 mr-1" />Hacer check-out</Button>}
              {!hasPendingSubmission && alreadyPaidAndInvoiced && mode !== "checkout" && <Button variant="outline" onClick={handleClose}>Cerrar</Button>}
              {!alreadyPaidAndInvoiced && !canCheckoutWithoutCollection && !accountCheckoutOnly && (
                <Button
                  onClick={handleSubmit}
                  disabled={(tipo === 'FT' && !!tourismVatError) || (!!folio?.groupId&&(groupAccount.isPending||groupAccount.isError||groupAccount.data?.fiscalRequiresReview))||discoveringOperation || operationDiscoveryError || (!!pointError && saleCondition !== "cuenta_corriente" && !alreadyPaidAndInvoiced) || hasPendingSubmission || hasPendingAccountCheckout || !!serverAttempt || rejectionLoading || rejectionError || correctExemptRejection.isPending || isSubmitting || (totalSelected <= 0.01 && !accountCheckoutOnly)}
                  data-testid="button-registrar-emitir"
                >
                  {isSubmitting ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Procesando...</>
                  ) : (
                    <><Receipt className="h-4 w-4 mr-1" />{accountCheckoutOnly ? 'Cerrar y pasar a Cuenta Corriente' : invoiceOnly ? 'Emitir factura sin cobrar' : 'Registrar y emitir'}</>
                  )}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* ── STEP 3: Resultado ──────────────────────────────────────────────── */}
          {step === 3 && (
          <div className="space-y-4">
            {/* Success / partial-success / no-movements banner */}
            {(() => {
              const recoveryHasPendingFiscal = recoveryPendingWork !== null;
              const showWarning = checkoutFailed || recoveryHasPendingFiscal;
              const bannerClass = showWarning
                ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/10"
                : noMovements
                  ? "border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/10"
                  : "border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-900/10";
              const iconBg = showWarning
                ? "bg-amber-100 dark:bg-amber-900/40"
                : noMovements
                  ? "bg-blue-100 dark:bg-blue-900/40"
                  : "bg-green-100 dark:bg-green-900/40";
              const icon = showWarning
                ? <AlertTriangle className="h-7 w-7 text-amber-600 dark:text-amber-400" />
                : noMovements
                  ? <CircleCheck className="h-7 w-7 text-blue-500 dark:text-blue-400" />
                  : <CircleCheck className="h-7 w-7 text-green-600 dark:text-green-400" />;
              const headlineClass = showWarning
                ? "font-bold text-amber-700 dark:text-amber-400"
                : noMovements
                  ? "font-bold text-blue-700 dark:text-blue-400"
                  : "font-bold text-green-700 dark:text-green-400";
              const headline = checkoutDone
                ? "Check-out completado"
                : recoveryHasPendingFiscal
                  ? "Liquidación recuperada — saldo pendiente de facturar"
                  : checkoutFailed
                  ? noMovements
                    ? "Check-out pendiente"
                    : "Cobro e factura registrados — check-out pendiente"
                  : noMovements
                    ? "Sin movimientos pendientes"
                    : "Cobro registrado";
              const sublineClass = showWarning
                ? "text-amber-700 dark:text-amber-300"
                : noMovements
                  ? "text-blue-600 dark:text-blue-300"
                  : "text-green-700 dark:text-green-300";
              return (
                <Card className={bannerClass}>
                  <CardContent className="flex items-center gap-4 p-5">
                    <div className={`flex h-12 w-12 items-center justify-center rounded-full shrink-0 ${iconBg}`}>
                      {icon}
                    </div>
                    <div>
                      <p className={headlineClass}>{headline}</p>
                      {noMovements && (
                        <p className={`text-sm mt-0.5 ${sublineClass}`}>
                          El saldo de la reserva es cero — no se registró ningún cobro ni se emitió comprobante.
                        </p>
                      )}
                      {emittedInvoice && (
                        <p className={`text-sm mt-0.5 ${sublineClass}`}>
                          {emittedInvoice.tipo_comprobante} {padNum(emittedInvoice.punto_venta, 4)}-{padNum(emittedInvoice.numero, 8)}
                          {emittedInvoice.cae ? ` — CAE: ${emittedInvoice.cae}` : " (sin CAE)"}
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })()}

            {/* Checkout-failed warning: only claim a payment/invoice when they exist. */}
            {checkoutFailed && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/20 px-4 py-3 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div className="text-sm text-amber-800 dark:text-amber-300 space-y-1">
                  <p className="font-semibold">
                    {noMovements
                      ? "No se registraron cobros ni comprobantes."
                      : "El cobro y el comprobante ya fueron registrados correctamente."}
                  </p>
                  <p>Sin embargo, el check-out no pudo completarse automáticamente. Para liberar la habitación, realizá el check-out manualmente desde el folio de la reserva.</p>
                </div>
              </div>
            )}
            {recoveryPendingWork !== null && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/20 px-4 py-3 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div className="text-sm text-amber-800 dark:text-amber-300 space-y-1">
                  <p className="font-semibold">La liquidación recuperada ya tiene comprobante y pago asociados.</p>
                  <p>Queda un importe fiscal de ${fmtMoney(recoveryPendingWork.pendingFiscalAmount)} pendiente de facturar.</p>
                  {recoveryPendingWork.operationalBalance > 0.01
                    ? <p>Además, queda un saldo operativo de ${fmtMoney(recoveryPendingWork.operationalBalance)} pendiente de cobro.</p>
                    : <p>El saldo operativo está cubierto; este importe aún requiere su comprobante fiscal.</p>}
                  <p>No se realizó el check-out; emití otro comprobante para los cargos fiscales restantes.</p>
                </div>
              </div>
            )}

            {/* Result table */}
            {folio && (
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead>Concepto</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Cobrado</TableHead>
                      <TableHead className="text-right">Saldo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="text-sm">Total cargos</TableCell>
                      <TableCell className="text-right font-medium">${fmtMoney(folio.grandTotal)}</TableCell>
                      <TableCell className="text-right text-green-700 dark:text-green-400">${fmtMoney(folio.totalPayments)}</TableCell>
                      <TableCell className={`text-right font-bold ${folio.balance > 0.01 ? "text-red-600" : "text-green-600"}`}>
                        ${fmtMoney(Math.max(0, folio.balance))}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            )}

            {checkoutDone && (
              <div className="flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20 px-4 py-3">
                <LogOut className="h-4 w-4 text-blue-600 shrink-0" />
                <p className="text-sm">La habitación <strong>{(reservation?.room as any)?.roomNumber}</strong> fue enviada a Housekeeping para limpieza.</p>
              </div>
            )}

            {collectionReceiptPath && <Button variant="outline" size="sm" onClick={()=>window.open(collectionReceiptPath,'_blank')}><Printer className="h-4 w-4 mr-1"/>Ver / reimprimir recibo del cobro completo</Button>}
            {emittedInvoice && (!collectionReceiptPath || !NON_FISCAL.has(emittedInvoice.tipo_comprobante ?? emittedInvoice.tipoComprobante)) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.open(`/api/billing/invoices/${emittedInvoice.id}/pdf`, "_blank")}
              >
                <Printer className="h-4 w-4 mr-1" />Ver / reimprimir comprobante
              </Button>
            )}

            <DialogFooter className="gap-2">
              {!checkoutDone && (folio?.balance || 0) > 0.01 && (
                <Button variant="outline" onClick={resetForAnother}>
                  <Receipt className="h-4 w-4 mr-1" />Emitir otro comprobante
                </Button>
              )}
              <Button onClick={onClose}>Cerrar</Button>
            </DialogFooter>
          </div>
          )}
        </div>
      </DialogContent>

      <Dialog open={showCreateCompany} onOpenChange={value => { if (!companyCreationPending.current) setShowCreateCompany(value); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Nueva empresa para facturar</DialogTitle><DialogDescription>Guardá la empresa y quedará seleccionada en esta prefactura, sin perder los cargos ni el cobro preparados.</DialogDescription></DialogHeader>
          <fieldset disabled={createBillingCompany.isPending} className={createBillingCompany.isPending ? 'pointer-events-none opacity-60' : ''}>
            <CompanySelector initialMode="create" resetOnCreate={false} onSelect={company => { billingRecipientTouched.current = true; setBillingTarget('company'); setBillingEntityId(String(company.id)); applyEntity(company,'company'); setShowCreateCompany(false); }} onCreateNew={company => {
              if (companyCreationPending.current) return;
              companyCreationPending.current = true;
              createBillingCompany.mutate(company);
            }} />
          </fieldset>
          {createBillingCompany.isPending && <p role="status" className="text-sm">Guardando empresa…</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={createBillingCompany.isPending} onClick={() => setShowCreateCompany(false)}>Cancelar alta de empresa</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <RestaurantConsumptionDetail
        orderNumber={open && restaurantVoucher?.reservationId === String(reservationId) ? restaurantVoucher.orderNumber : null}
        onClose={() => setRestaurantVoucher(null)}
      />

      {/* Transfer charge sub-dialog (single charge) */}
      <TransferChargeDialog
        open={transferDialogOpen}
        onClose={() => setTransferDialogOpen(false)}
        reservationId={reservationId}
        charge={transferCharge}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "transfer-remaining"] });
          refetchFolio();
          refetchTransferRemaining();
        }}
      />

      {/* Bulk transfer sub-dialog */}
      {!transferSelection.some(item => isAccommodationSource(item.id)) && transferSelection.every(item => ["otros", "minibar"].includes(item.category || "")) ? (
        <SelectedChargeTransferDialog
          open={showBulkTransfer}
          onClose={() => { setShowBulkTransfer(false); refetchFolio(); refetchTransferRemaining(); }}
          reservationId={String(reservationId)}
          sources={transferSelection}
          onSuccess={() => {
            setShowBulkTransfer(false);
            for (const key of ['/api/reservations', '/api/folios']) queryClient.invalidateQueries({ queryKey: [key] });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId)] });
            refetchFolio(); refetchTransferRemaining();
          }}
        />
      ) : <BulkTransferDialog
        open={showBulkTransfer}
        onClose={() => setShowBulkTransfer(false)}
        reservationId={reservationId}
        folio={folio ?? null}
        transferRemaining={transferRemaining}
        selectedChargeIds={selectedSourceIds.filter(id => !isAccommodationSource(id) && !unitParent(id))}
        includeAccommodation={!!folio && (folio.accommodationNights?.length ? folio.accommodationNights.every(n=>n.amount<=0||selectedSourceIds.includes(n.id)) : selectedSourceIds.includes("accommodation"))}
        onSuccess={() => {
          setShowBulkTransfer(false);
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "transfer-remaining"] });
          refetchFolio();
          refetchTransferRemaining();
        }}
      />}

      <Dialog open={showAccountCheckoutWarning} onOpenChange={open=>{setShowAccountCheckoutWarning(open);if(!open)setStandaloneAccountCheckout(false);}}>
        <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{standaloneCheckoutReview ? "Confirmar check-out" : "Check-out con deuda en cuenta corriente"}</DialogTitle><DialogDescription>Revisá el saldo y registrá la salida de la habitación.</DialogDescription></DialogHeader>
          <div data-testid="checkout-outstanding-balance" className="space-y-3">
          {standaloneCheckoutReview && accountCheckoutAmount<=0 ? <p className="text-sm">Confirmá la salida conservando el alojamiento contratado y la cuenta existente.</p> : <p className="text-sm">Quedan <strong>${fmtMoney(standaloneAccountCheckout || accountCheckoutOnly || accountCheckoutAttempt ? accountCheckoutAmount : selectedBalance)}</strong> pendientes. Podés volver a la cuenta para saldarlos o confirmar la salida conservando el pendiente en el folio. El traslado a Cuenta Corriente es opcional.</p>}
          {accountCheckoutAttempt&&<p role="status" className="text-sm">Un traslado previo a Cuenta Corriente sigue pendiente de verificar. Su seguimiento se conserva al registrar la salida.</p>}
          {standaloneCheckoutReview && <OperationalCheckoutConfirmation key={String(reservationId)} reservationId={String(reservationId)} acquire={()=>submission.current!.acquire()} release={()=>submission.current!.release()} disabled={isSubmitting} fiscalWarning={operationalFiscalUnresolved} onFiscalReview={pending=>{if(pending)setOperationalFiscalUnresolved(true);}} onComplete={async()=>{
            const scope=viewScope.current.version;
            await Promise.all(["/api/reservations","/api/reservations/check-out","/api/dashboard/departures","/api/rooms","/api/rooms/in-house","/api/dashboard/stats","/api/planning","/api/housekeeping","/api/folios"].map(key=>queryClient.invalidateQueries({queryKey:[key]})));
            if(!viewScope.current.open || viewScope.current.version!==scope)return;
            setShowAccountCheckoutWarning(false);onCheckoutComplete?.();onClose();toast({title:"Check-out realizado",description:"La habitación quedó liberada y la cuenta conserva sus importes y pendientes."});
          }}/>}
          {standaloneCheckoutReview && showAccountTransferChoice && <label className="block text-sm">Cuenta corriente para el saldo (opcional)
            <select className="mt-1 block w-full rounded-md border bg-background p-2" aria-label="Cuenta corriente para el saldo" value={checkoutAccount ? `${checkoutAccount.entityType}:${checkoutAccount.entityId}` : ''} onChange={event=>setCheckoutAccountKey(event.target.value)} disabled={isSubmitting || !!accountCheckoutAttempt}>
              {!checkoutAccount && <option value="">Seleccioná una cuenta</option>}
              {checkoutAccounts.map(account=><option key={`${account.entityType}:${account.entityId}`} value={`${account.entityType}:${account.entityId}`}>{({guest:'Huésped',company:'Empresa',agency:'Agencia'})[account.entityType]} · {account.entityName}</option>)}
            </select>
          </label>}
          {showAccountTransferChoice&&<p className="text-sm">Si elegís el traslado a Cuenta Corriente, la deuda quedará a nombre de <strong>{reviewedAccountName}</strong> para cobrar después.</p>}
          </div>
          {!standaloneCheckoutReview&&<p className="text-sm text-muted-foreground">Se registrará el cierre no fiscal y se realizará el check-out. Este traslado no es un cobro: la deuda seguirá pendiente en la cuenta corriente.</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => {setShowAccountCheckoutWarning(false);setStandaloneAccountCheckout(false);}}>Volver a la cuenta</Button>
            {showAccountTransferChoice&&<Button variant={standaloneCheckoutReview?"outline":"default"} disabled={isSubmitting || (standaloneCheckoutReview && !!folio?.groupId) || (standaloneCheckoutReview && operationalFiscalUnresolved) || (!checkoutAccount && !accountCheckoutAttempt)} onClick={() => { setShowAccountCheckoutWarning(false); if(standaloneAccountCheckout || accountCheckoutAttempt)void doAccountCheckout();else void doSubmit(); }} data-testid="confirm-account-checkout">Confirmar traslado y check-out</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Partial payment warning dialog */}
      <Dialog open={showCollectionWarning} onOpenChange={setShowCollectionWarning}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Revisar cobro y comprobante</DialogTitle><DialogDescription>Confirmá los importes para continuar con la operación.</DialogDescription></DialogHeader>
          {collectionDifference.excess > 0.02 && <p className="text-sm">Se está cobrando o aplicando <strong>${fmtMoney(collectionDifference.collected)}</strong>, mientras que el comprobante incluye <strong>${fmtMoney(collectionDifference.documented)}</strong>. La diferencia de <strong>${fmtMoney(collectionDifference.excess)}</strong> quedará como anticipo disponible de esta reserva para otros cargos. No se agregarán conceptos al comprobante.</p>}
          <DialogFooter><Button variant="outline" onClick={()=>setShowCollectionWarning(false)}>Volver a revisar</Button><Button data-testid="confirm-collection-difference" onClick={()=>{setShowCollectionWarning(false);void doSubmit(true);}}>Confirmar y continuar</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={showPartialWarning} onOpenChange={o => { if (!o) setShowPartialWarning(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              Saldo sin abonar
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <p>
              El monto ingresado cubre <strong>${fmtMoney(totalPayments)}</strong> pero el saldo de los cargos seleccionados es{" "}
              <strong className="text-red-600 dark:text-red-400">${fmtMoney(selectedBalance)}</strong>.
              Quedarán <strong className="text-red-600 dark:text-red-400">${fmtMoney(saldoRestante)}</strong> sin abonar.
            </p>
            <p className="text-muted-foreground">
               Si continuás, se emitirá el comprobante fiscal por <strong>${fmtMoney(invoiceAmount)}</strong>,
               únicamente por la parte cubierta. El saldo restante quedará pendiente en el folio para una facturación posterior.
            </p>
            <p className="font-medium">¿Querés continuar igual?</p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowPartialWarning(false)}>
              Volver a revisar
            </Button>
            <Button
              className="bg-amber-600 hover:bg-amber-700 text-white"
              onClick={() => { setShowPartialWarning(false); doSubmit(); }}
            >
              Sí, continuar con saldo pendiente
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reversal confirmation dialog */}
      <RevertTransferDialog
        open={revertDialogOpen}
        onClose={() => setRevertDialogOpen(false)}
        reservationId={reservationId}
        charge={revertCharge}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "transfer-remaining"] });
          refetchFolio();
          refetchTransferRemaining();
        }}
      />

      {/* Nota de Crédito sub-dialog */}
      <NotaCreditoDialog
        open={ncDialogOpen}
        onClose={() => setNcDialogOpen(false)}
        reservationId={reservationId}
        invoices={ncEligibleInvoices}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", reservationId, "credit-notes"] });
          queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
          queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
          refetchFolio();
          refetchEmittedInvoices();
        }}
      />

      {/* Nota de Débito sub-dialog */}
      <NotaDebitoDialog
        open={ndDialogOpen}
        onClose={() => setNdDialogOpen(false)}
        reservationId={reservationId}
        creditNotes={ndEligibleCreditNotes}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reservations", String(reservationId), "invoices"] });
          queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
          refetchFolio();
          refetchEmittedInvoices();
          refetchEmittedCreditNotes();
        }}
      />
    </Dialog>
  );
}

// ─── NotaCreditoDialog sub-component ─────────────────────────────────────────

interface NcInvoice {
  id: number;
  tipo_comprobante: string;
  punto_venta: number;
  numero: number;
  fecha_emision: string;
  cliente_razon_social: string;
  cliente_cuit: string | null;
  cliente_condicion_iva: string;
  monto_total: string;
  monto_acreditado: string | null;
  estado: string;
  items: any[] | null;
  cash_forma_pago?: string | null;
  source_charge_ids?: unknown;
  source_charge_amounts?: unknown;
  credit_source_charge_amounts?: unknown;
}

interface NcItemRow {
  key: string;
  sourceId: string;
  descripcion: string;
  subtotal: number;
  amount: string; // editable partial amount
  selected: boolean;
}

function NotaCreditoDialog({
  open, onClose, reservationId, invoices, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  invoices: NcInvoice[];
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>("");
  const [motivo, setMotivo] = useState("");
  const [ncItems, setNcItems] = useState<NcItemRow[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [emittedNc, setEmittedNc] = useState<any>(null);
  const [mappingWarning, setMappingWarning] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const selectedInvoice = invoices.find(inv => String(inv.id) === selectedInvoiceId) ?? null;

  // Reset when dialog opens
  useEffect(() => {
    if (open) {
      setSelectedInvoiceId(invoices.length === 1 ? String(invoices[0].id) : "");
      setMotivo("");
      setNcItems([]);
      setEmittedNc(null);
      setMappingWarning(null);
      setDialogError(null);
    }
  }, [open]);

  // Build item rows when invoice changes
  useEffect(() => {
    if (!selectedInvoice) { setNcItems([]); setMappingWarning(null); return; }
    const montoTotal = parseFloat(selectedInvoice.monto_total);
    const montoAcreditado = parseFloat(selectedInvoice.monto_acreditado || "0");
    const rawItems = parseJsonValue(selectedInvoice.items);
    const sourceAmounts = parseJsonValue(selectedInvoice.source_charge_amounts);
    const sourceIds = getSourceIds(selectedInvoice);
    const creditMaps = parseJsonValue(selectedInvoice.credit_source_charge_amounts);

    if (!Array.isArray(rawItems) || !sourceAmounts || typeof sourceAmounts !== "object" ||
      Array.isArray(sourceAmounts) || Object.keys(sourceAmounts).length === 0) {
      setNcItems([]);
      setMappingWarning("Esta factura no tiene una relación segura entre sus conceptos y los cargos del Folio. No se puede emitir una NC automática.");
      return;
    }

    const previouslyCredited: Record<string, number> = {};
    if (!Array.isArray(creditMaps) && montoAcreditado > 0.009) {
      setNcItems([]);
      setMappingWarning("La factura tiene una Nota de Crédito anterior sin detalle por cargo. Revisá el vínculo original antes de continuar.");
      return;
    }
    for (const map of Array.isArray(creditMaps) ? creditMaps : []) {
      if (!map || typeof map !== "object" || Array.isArray(map)) {
        setNcItems([]);
        setMappingWarning("La factura tiene una Nota de Crédito anterior sin detalle por cargo. Revisá el vínculo original antes de continuar.");
        return;
      }
      for (const [sourceId, amount] of Object.entries(map as Record<string, unknown>)) {
        previouslyCredited[sourceId] = (previouslyCredited[sourceId] || 0) + (parseFloat(String(amount)) || 0);
      }
    }
    const totalMappedCredits = Object.values(previouslyCredited).reduce((total, amount) => total + amount, 0);
    if (Math.abs(totalMappedCredits - montoAcreditado) > 0.02) {
      setNcItems([]);
      setMappingWarning("El detalle de las NC anteriores no coincide con el total acreditado de esta factura. No se aplicará un ajuste automático.");
      return;
    }

    const rows: NcItemRow[] = [];
    for (const [sourceId, originalValue] of Object.entries(sourceAmounts as Record<string, unknown>)) {
      const index = sourceIds.indexOf(sourceId);
      const originalItem = (index >= 0 ? rawItems[index] : sourceIds.length === 1 ? rawItems[0] : null) as any;
      if (!originalItem) {
        setNcItems([]);
        setMappingWarning("No se pudo conservar el concepto fiscal original para uno de los cargos facturados.");
        return;
      }
      const available = Math.max(0, (parseFloat(String(originalValue)) || 0) - (previouslyCredited[sourceId] || 0));
      if (available > 0.009) {
        rows.push({
          key: sourceId,
          sourceId,
          descripcion: originalItem.descripcion || `Cargo ${sourceId}`,
          subtotal: available,
          amount: available.toFixed(2),
          selected: true,
        });
      }
    }
    setMappingWarning(rows.length === 0 ? "La factura ya no tiene conceptos disponibles para acreditar." : null);
    setNcItems(rows);
  }, [selectedInvoiceId, selectedInvoice, invoices]);

  function toggleItem(key: string) {
    setNcItems(prev => prev.map(it => it.key === key ? { ...it, selected: !it.selected } : it));
  }

  function updateAmount(key: string, val: string) {
    setNcItems(prev => prev.map(it => it.key === key ? { ...it, amount: val } : it));
  }

  const totalNc = ncItems
    .filter(it => it.selected)
    .reduce((acc, it) => acc + (parseFloat(it.amount) || 0), 0);

  const saldoPendienteInvoice = selectedInvoice
    ? parseFloat(selectedInvoice.monto_total) - parseFloat(selectedInvoice.monto_acreditado || "0")
    : 0;

  async function handleSubmit() {
    if (!selectedInvoice) {
      setDialogError("Seleccioná una factura."); return;
    }
    if (totalNc <= 0) {
      setDialogError("El monto de la NC debe ser mayor a $0."); return;
    }
    if (totalNc > saldoPendienteInvoice + 0.01) {
      setDialogError(`El monto ($${fmtMoney(totalNc)}) supera el saldo disponible de la factura ($${fmtMoney(saldoPendienteInvoice)}).`); return;
    }
    if (!motivo.trim()) {
      setDialogError("Ingresá un motivo para la Nota de Crédito."); return;
    }
    if (mappingWarning) {
      setDialogError(mappingWarning); return;
    }
    if (ncItems.some(item => item.selected && ((parseFloat(item.amount) || 0) > item.subtotal + 0.01))) {
      setDialogError("Un importe supera el saldo disponible de su concepto."); return;
    }

    setIsSubmitting(true);
    setDialogError(null);
    try {
      const res = await apiRequest("POST", `/api/billing/invoices/${selectedInvoice.id}/nota-credito`, {
        motivo: motivo.trim(),
        monto: totalNc,
        items: ncItems
          .filter(item => item.selected && (parseFloat(item.amount) || 0) > 0)
          .map(item => ({ sourceId: item.sourceId, amount: parseFloat(item.amount) })),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || body?.message || "Error al emitir NC");

      setEmittedNc(body);
      const ncLabel = `${body.tipoComprobante ?? body.tipo_comprobante} ${String(body.puntoVenta ?? body.punto_venta ?? 0).padStart(4,"0")}-${String(body.numero ?? 0).padStart(8,"0")}`;
      toast({
        title: `NC emitida: ${ncLabel}`,
        description: "Los pagos se conservaron; el ajuste se registró en el Folio.",
      });
      onSuccess();

      // Auto-open PDF
      setTimeout(() => window.open(`/api/billing/invoices/${body.id}/pdf`, "_blank"), 300);
    } catch (err: any) {
      setDialogError(parseApiError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (emittedNc) {
    return (
      <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
        <DialogContent className="max-w-md max-h-[90dvh] flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="shrink-0 border-b px-6 pt-6 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <CircleCheck className="h-5 w-5 text-green-600" />
              Nota de Crédito emitida
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            <Card className="border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-900/10">
              <CardContent className="p-4 space-y-1 text-sm">
                <div className="font-bold text-green-700 dark:text-green-400">
                  {emittedNc.tipoComprobante ?? emittedNc.tipo_comprobante}{" "}
                  {String(emittedNc.puntoVenta ?? emittedNc.punto_venta ?? 0).padStart(4,"0")}-{String(emittedNc.numero ?? 0).padStart(8,"0")}
                </div>
                <div className="text-muted-foreground">Monto: <span className="font-medium text-foreground">${fmtMoney(emittedNc.montoTotal ?? emittedNc.monto_total)}</span></div>
                {emittedNc.cae && <div className="text-muted-foreground">CAE: <span className="font-mono text-xs">{emittedNc.cae}</span></div>}
              </CardContent>
            </Card>
          </div>
          <DialogFooter className="shrink-0 border-t px-6 py-4 gap-2">
            <Button
              variant="outline" size="sm"
              onClick={() => window.open(`/api/billing/invoices/${emittedNc.id}/pdf`, "_blank")}
            >
              <Printer className="h-4 w-4 mr-1" />Ver PDF
            </Button>
            <Button onClick={onClose}>Cerrar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[90dvh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b px-6 pt-6 pb-4">
          <DialogTitle className="flex items-center gap-2">
            <MinusCircle className="h-5 w-5 text-amber-600" />
            Emitir Nota de Crédito
          </DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Invoice selector */}
          {/* Bug N: always show invoice selector — ensures user knows which invoice is being credited */}
          {invoices.length > 1 && (
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">Factura a acreditar</Label>
              <Select value={selectedInvoiceId} onValueChange={setSelectedInvoiceId}>
                <SelectTrigger>
                  <SelectValue placeholder="Seleccionar factura..." />
                </SelectTrigger>
                <SelectContent>
                  {invoices.map(inv => {
                    const saldo = parseFloat(inv.monto_total) - parseFloat(inv.monto_acreditado || "0");
                    return (
                      <SelectItem key={inv.id} value={String(inv.id)}>
                        {inv.tipo_comprobante} {String(inv.punto_venta).padStart(4,"0")}-{String(inv.numero).padStart(8,"0")} — ${fmtMoney(saldo)} pendiente
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Invoice summary */}
          {selectedInvoice && (
            <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1">
              <div className="font-medium">
                {selectedInvoice.tipo_comprobante}{" "}
                {String(selectedInvoice.punto_venta).padStart(4,"0")}-{String(selectedInvoice.numero).padStart(8,"0")}
                {" · "}{formatDateAR(selectedInvoice.fecha_emision)}
              </div>
              <div className="text-muted-foreground">
                <span>Cliente: </span><span className="text-foreground">{selectedInvoice.cliente_razon_social}</span>
                {selectedInvoice.cliente_cuit && <span className="ml-2 text-xs">CUIT {selectedInvoice.cliente_cuit}</span>}
              </div>
              <div className="text-muted-foreground flex gap-4">
                <span>Total: <span className="text-foreground font-medium">${fmtMoney(selectedInvoice.monto_total)}</span></span>
                {parseFloat(selectedInvoice.monto_acreditado || "0") > 0 && (
                  <span>Ya acreditado: <span className="text-amber-700 font-medium">${fmtMoney(selectedInvoice.monto_acreditado || "0")}</span></span>
                )}
                <span>Saldo disponible: <span className="font-bold text-green-700 dark:text-green-400">${fmtMoney(saldoPendienteInvoice)}</span></span>
              </div>
               <div className="pt-1 text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                 <span>Receptor, tipo de comprobante y punto de venta: <strong className="text-foreground">se conservan de la factura original</strong></span>
                 <span>Forma de cobro: <strong className="text-foreground">{selectedInvoice.cash_forma_pago ? (PAYMENT_METHOD_LABELS[selectedInvoice.cash_forma_pago] || selectedInvoice.cash_forma_pago) : "No informada"}</strong></span>
               </div>
            </div>
          )}

          {mappingWarning && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30 px-3 py-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-800 dark:text-amber-300">{mappingWarning}</p>
            </div>
          )}

          {/* Items table */}
          {ncItems.length > 0 && (
            <div className="rounded-md border overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    <TableHead className="w-8"></TableHead>
                    <TableHead>Descripción</TableHead>
                    <TableHead className="w-32 text-right">Disponible</TableHead>
                    <TableHead className="w-36 text-right">Monto NC</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ncItems.map(item => (
                    <TableRow key={item.key} className={!item.selected ? "opacity-40" : undefined}>
                      <TableCell>
                        <Checkbox checked={item.selected} onCheckedChange={() => toggleItem(item.key)} />
                      </TableCell>
                      <TableCell className="text-sm">{item.descripcion}</TableCell>
                      <TableCell className="text-right text-sm text-muted-foreground">${fmtMoney(item.subtotal)}</TableCell>
                      <TableCell className="text-right">
                        {item.selected ? (
                          <Input
                            type="number"
                            step="0.01"
                            min="0.01"
                            max={item.subtotal}
                            value={item.amount}
                            onChange={e => updateAmount(item.key, e.target.value)}
                            className="h-7 text-sm w-28 text-right ml-auto"
                          />
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="border-t bg-muted/30 px-4 py-2 flex justify-end text-sm gap-2">
                <span className="text-muted-foreground">Total NC:</span>
                <span className="font-bold">${fmtMoney(totalNc)}</span>
              </div>
            </div>
          )}

          {selectedInvoice && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20 px-3 py-2 text-xs text-blue-800 dark:text-blue-300">
              Esta operación acredita la factura y ajusta el cargo asociado. Los pagos registrados se conservan; una devolución o anulación de cobro se gestiona por separado.
            </div>
          )}

          {/* Motivo */}
          {selectedInvoice && (
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">Motivo <span className="text-red-500">*</span></Label>
              <Input
                value={motivo}
                onChange={e => setMotivo(e.target.value)}
                placeholder="Ej: Error en facturación, devolución de servicio..."
                className="text-sm"
              />
            </div>
          )}

          {!selectedInvoice && invoices.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">No hay facturas emitidas para esta reserva.</p>
          )}

          {!selectedInvoice && invoices.length > 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">Seleccioná una factura para continuar.</p>
          )}

          {dialogError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30 px-3 py-2">
              <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <p className="text-sm text-red-700 dark:text-red-300">{dialogError}</p>
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t px-6 py-4 gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancelar</Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || !selectedInvoice || !!mappingWarning || totalNc <= 0 || !motivo.trim()}
            className="bg-amber-600 hover:bg-amber-700 text-white"
          >
            {isSubmitting ? (
              <><Loader2 className="h-4 w-4 animate-spin mr-1" />Emitiendo...</>
            ) : (
              <><MinusCircle className="h-4 w-4 mr-1" />Emitir NC por ${fmtMoney(totalNc)}</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── NotaDebitoDialog sub-component ──────────────────────────────────────────

function NotaDebitoDialog({
  open, onClose, reservationId, creditNotes, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  creditNotes: Array<NcInvoice & {
    monto_revertido?: string | null;
    original_tipo_comprobante?: string;
    original_punto_venta?: number;
    original_numero?: number;
    original_monto_total?: string;
  }>;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [selectedCreditNoteId, setSelectedCreditNoteId] = useState<string>("");
  const [motivo, setMotivo] = useState("");
  const [monto, setMonto] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [emittedNd, setEmittedNd] = useState<any>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const selectedCreditNote = creditNotes.find(nc => String(nc.id) === selectedCreditNoteId) ?? null;

  // Reset when dialog opens
  useEffect(() => {
    if (open) {
      setSelectedCreditNoteId(creditNotes.length === 1 ? String(creditNotes[0].id) : "");
      setMotivo("");
      setMonto(creditNotes.length === 1 && isDebitAnnulmentCredit(creditNotes[0]) ? String(Number(creditNotes[0].monto_total) - Number(creditNotes[0].monto_revertido || 0)) : "");
      setEmittedNd(null);
      setDialogError(null);
    }
  }, [open, creditNotes]);

  const montoNum = parseFloat(monto) || 0;
  const reversibleBalance = selectedCreditNote
    ? Math.max(0, parseFloat(selectedCreditNote.monto_total || "0") - parseFloat(selectedCreditNote.monto_revertido || "0"))
    : 0;

  async function handleSubmit() {
    if (!selectedCreditNote) {
      setDialogError("Seleccioná una Nota de Crédito."); return;
    }
    if (montoNum <= 0) {
      setDialogError("El monto debe ser mayor a $0."); return;
    }
    if (montoNum > reversibleBalance + 0.01) {
      setDialogError(`El monto supera el saldo reversible de la Nota de Crédito ($${fmtMoney(reversibleBalance)}).`); return;
    }
    if (!motivo.trim()) {
      setDialogError("Ingresá un motivo para la Nota de Débito."); return;
    }

    setIsSubmitting(true);
    setDialogError(null);
    try {
      const correctionKey = `prefactura-nd-correction:${selectedCreditNote.id}`;
      const isDebitRestoration = isDebitAnnulmentCredit(selectedCreditNote);
      const operationId = isDebitRestoration ? window.sessionStorage.getItem(correctionKey) || crypto.randomUUID() : undefined;
      if (operationId) window.sessionStorage.setItem(correctionKey, operationId);
      const res = await apiRequest("POST", `/api/billing/invoices/${selectedCreditNote.id}/nota-debito`, {
        motivo: motivo.trim(),
        monto: montoNum,
        ...(operationId ? { operationId } : {}),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || body?.message || "Error al emitir ND");
      if (operationId) window.sessionStorage.removeItem(correctionKey);

      setEmittedNd(body);
      toast({ title: `ND emitida: ${body.tipoComprobante ?? body.tipo_comprobante} ${String(body.puntoVenta ?? body.punto_venta ?? 0).padStart(4,"0")}-${String(body.numero ?? 0).padStart(8,"0")}` });
      onSuccess();

      // Auto-open PDF
      setTimeout(() => window.open(`/api/billing/invoices/${body.id}/pdf`, "_blank"), 300);
    } catch (err: any) {
      setDialogError(parseApiError(err));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (emittedNd) {
    return (
      <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CircleCheck className="h-5 w-5 text-blue-600" />
              Nota de Débito emitida
            </DialogTitle>
          </DialogHeader>
          <Card className="border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-900/10">
            <CardContent className="p-4 space-y-1 text-sm">
              <div className="font-bold text-blue-700 dark:text-blue-400">
                {emittedNd.tipoComprobante ?? emittedNd.tipo_comprobante}{" "}
                {String(emittedNd.puntoVenta ?? emittedNd.punto_venta ?? 0).padStart(4,"0")}-{String(emittedNd.numero ?? 0).padStart(8,"0")}
              </div>
              <div className="text-muted-foreground">Monto: <span className="font-medium text-foreground">${fmtMoney(emittedNd.montoTotal ?? emittedNd.monto_total)}</span></div>
              {emittedNd.cae && <div className="text-muted-foreground">CAE: <span className="font-mono text-xs">{emittedNd.cae}</span></div>}
            </CardContent>
          </Card>
          <DialogFooter className="gap-2">
            <Button
              variant="outline" size="sm"
              onClick={() => window.open(`/api/billing/invoices/${emittedNd.id}/pdf`, "_blank")}
            >
              <Printer className="h-4 w-4 mr-1" />Ver PDF
            </Button>
            <Button onClick={onClose}>Cerrar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PlusCircle className="h-5 w-5 text-blue-600" />
            Emitir Nota de Débito
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20 px-4 py-3 text-sm text-blue-800 dark:text-blue-300">
            {isDebitAnnulmentCredit(selectedCreditNote) ? "Esta Nota de Crédito anuló una Nota de Débito. Su reversión restaura esa Nota de Débito por el total y conserva el historial y el cobro." : "Esta Nota de Débito revierte total o parcialmente una Nota de Crédito. Restaura la factura original sin registrar un nuevo cobro."}
            (Para sumar un importe nuevo que no revierte nada, se emite desde el Centro de Comprobantes.)
          </div>

          {/* Credit note selector */}
          {creditNotes.length > 1 ? (
            <div>
              <Label className="text-xs text-muted-foreground mb-1 block">Nota de Crédito a revertir</Label>
              <Select value={selectedCreditNoteId} onValueChange={value => { setSelectedCreditNoteId(value); const note = creditNotes.find(row => String(row.id) === value); setMonto(isDebitAnnulmentCredit(note) ? String(Number(note?.monto_total) - Number(note?.monto_revertido || 0)) : ""); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Seleccionar Nota de Crédito..." />
                </SelectTrigger>
                <SelectContent>
                  {creditNotes.map(nc => (
                    <SelectItem key={nc.id} value={String(nc.id)}>
                      {nc.tipo_comprobante} {String(nc.punto_venta).padStart(4,"0")}-{String(nc.numero).padStart(8,"0")} — ${fmtMoney(parseFloat(nc.monto_total) - parseFloat(nc.monto_revertido || "0"))} reversible
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : creditNotes.length === 1 && !selectedCreditNoteId ? (
            // auto-select handled by useEffect; show nothing extra
            null
          ) : null}

          {/* Invoice summary */}
          {selectedCreditNote && (
            <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1">
              <div className="font-medium">
                {selectedCreditNote.tipo_comprobante}{" "}
                {String(selectedCreditNote.punto_venta).padStart(4,"0")}-{String(selectedCreditNote.numero).padStart(8,"0")}
                {" · "}{formatDateAR(selectedCreditNote.fecha_emision)}
              </div>
              <div className="text-muted-foreground">
                Factura original: <span className="text-foreground font-medium">
                  {selectedCreditNote.original_tipo_comprobante} {String(selectedCreditNote.original_punto_venta || 0).padStart(4, "0")}-{String(selectedCreditNote.original_numero || 0).padStart(8, "0")}
                </span>
              </div>
              <div className="text-muted-foreground flex flex-wrap gap-x-4">
                <span>Total NC: <span className="text-foreground font-medium">${fmtMoney(selectedCreditNote.monto_total)}</span></span>
                <span>Ya revertido: <span className="text-foreground">${fmtMoney(selectedCreditNote.monto_revertido || "0")}</span></span>
                <span>Saldo reversible: <span className="font-bold text-blue-700 dark:text-blue-300">${fmtMoney(reversibleBalance)}</span></span>
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                La ND se emitirá como <strong>{{
                  FA: "NDA (Nota de Débito A)",
                  FT: "NDT (Nota de Débito T)",
                  FM: "NDM (Nota de Débito MiPyme A)",
                  FMB: "NDMB (Nota de Débito MiPyme B)",
                  FC: "NDC (Nota de Débito C)",
                }[selectedCreditNote.original_tipo_comprobante || ""] ?? "NDB (Nota de Débito B)"}</strong>
              </div>
            </div>
          )}

          {/* Motivo */}
          {selectedCreditNote && (
            <>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">Motivo / Descripción <span className="text-red-500">*</span></Label>
                <Input
                  value={motivo}
                  onChange={e => setMotivo(e.target.value)}
                  placeholder="Ej: Diferencia de tarifa no facturada, cargo adicional..."
                  className="text-sm"
                />
              </div>

              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">Monto de la NC a revertir <span className="text-red-500">*</span></Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={reversibleBalance}
                  value={monto}
                  readOnly={isDebitAnnulmentCredit(selectedCreditNote)}
                  onChange={e => setMonto(e.target.value)}
                  placeholder="0.00"
                  className="text-sm"
                />
                {montoNum > 0 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Se emitirá una ND por <strong>${fmtMoney(montoNum)}</strong> adicionales.
                  </p>
                )}
              </div>
            </>
          )}

          {dialogError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30 px-3 py-2">
              <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <p className="text-sm text-red-700 dark:text-red-300">{dialogError}</p>
            </div>
          )}

          {creditNotes.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">No hay Notas de Crédito con saldo reversible para esta reserva.</p>
          )}

          {creditNotes.length > 1 && !selectedCreditNote && (
            <p className="text-sm text-muted-foreground text-center py-4">Seleccioná una Nota de Crédito para continuar.</p>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancelar</Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || !selectedCreditNote || montoNum <= 0 || montoNum > reversibleBalance + 0.01 || !motivo.trim()}
            className="bg-blue-600 hover:bg-blue-700 text-white"
          >
            {isSubmitting ? (
              <><Loader2 className="h-4 w-4 animate-spin mr-1" />Emitiendo...</>
            ) : (
              <><PlusCircle className="h-4 w-4 mr-1" />Emitir ND por ${fmtMoney(montoNum)}</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── ChargeRow sub-component ──────────────────────────────────────────────────

function ChargeRow({
  id, amount, description, date, alreadyPaid, selected, onToggle,
  editing, editingValue, onStartEdit, onEditChange, onSaveEdit, onCancelEdit,
  onTransfer, onRevert, alreadyReversed, alreadyInvoiced, category, editAction, voidAction, selectionDisabled, onViewOrigin,
}: {
  onViewOrigin?: () => void;
  editAction?: React.ReactNode;
  voidAction?: React.ReactNode;
  selectionDisabled?: boolean;
  id: string; amount: number; description: string; date?: string; alreadyPaid: number;
  selected: boolean; onToggle: () => void;
  editing: boolean; editingValue: string;
  onStartEdit: () => void; onEditChange: (v: string) => void;
  onSaveEdit: () => void; onCancelEdit: () => void;
  onTransfer?: () => void;
  onRevert?: () => void;
  alreadyReversed?: boolean;
  alreadyInvoiced?: boolean;
  category?: string;
}) {
  const pending = Math.max(0, amount - alreadyPaid);
  const isTransferOut = category === "transfer_out";
  const isTransferIn = category === "transfer_in";
  const isTransfer = isTransferOut || isTransferIn;
  // A reversal counter-entry should not itself show a Revertir button
  const isReversal = isTransfer && description.includes("[rev:");

  // Strip machine-readable tags from visible description
  const cleanDescription = description
    .replace(/\s*\[xfer:[^\]]+\]/g, "")
    .replace(/\s*\[selected-transfer:[^\]]+\]/g, "")
    .replace(/\s*\[corr:[^\]]+\]/g, "")
    .replace(/\s*\[rev:[^\]]+\]/g, "")
    .replace(/\s*\[res:[^\]]+\]/g, "")
    .trim();

  // Parse paired reservation ID for transfer entries (embedded as [res:ID])
  const pairedResMatch = isTransfer ? description.match(/\[res:([^\]]+)\]/) : null;
  const pairedResId = pairedResMatch ? pairedResMatch[1] : null;

  // Render transfer description with the room number portion as a clickable link
  function renderTransferDescription() {
    if (!pairedResId) return <span className="text-sm">{cleanDescription}</span>;
    // Match "Hab.XXX" in the clean description and wrap it in a link
    const roomMatch = cleanDescription.match(/(.*?)(Hab\.\S+)(.*)/);
    if (!roomMatch) return <span className="text-sm">{cleanDescription}</span>;
    const [, before, roomPart, after] = roomMatch;
    return (
      <span className="text-sm">
        {before}
        <a
          href={`/reservations?view=${pairedResId}`}
          onClick={e => e.stopPropagation()}
          className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2 hover:opacity-80 transition-opacity"
          style={{ color: isTransferOut ? "#c2410c" : "#1d4ed8" }}
          title="Ver folio de la reserva relacionada"
          target="_blank"
          rel="noreferrer"
        >
          {roomPart}
        </a>
        {after}
      </span>
    );
  }

  const rowCls = isTransfer
    ? (isTransferOut
        ? "bg-orange-50/60 dark:bg-orange-950/20 opacity-80"
        : "bg-blue-50/60 dark:bg-blue-950/20 opacity-80")
     : undefined;

  return (
    <TableRow className={`${rowCls ?? ""} ${alreadyReversed || alreadyInvoiced ? "opacity-40" : ""}`}>
      <TableCell className="w-8">
        {isTransfer ? (
          <ArrowRightLeft className={`h-3.5 w-3.5 mx-auto ${isTransferOut ? "text-orange-500" : "text-blue-500"}`} />
        ) : (
          <Checkbox aria-label={`Seleccionar ${cleanDescription}`} checked={selected} onCheckedChange={alreadyInvoiced || selectionDisabled ? undefined : onToggle} disabled={alreadyInvoiced || selectionDisabled} />
        )}
      </TableCell>
      <TableCell>
        {editing && !isTransfer ? (
          <div className="flex items-center gap-1">
            <Input
              value={editingValue}
              onChange={e => onEditChange(e.target.value)}
              className="h-7 text-sm flex-1"
              autoFocus
              onKeyDown={e => { if (e.key === "Enter") onSaveEdit(); if (e.key === "Escape") onCancelEdit(); }}
            />
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onSaveEdit}><Check className="h-3.5 w-3.5 text-green-600" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onCancelEdit}><X className="h-3.5 w-3.5 text-muted-foreground" /></Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 group">
            {isTransfer && (
              <Badge variant="outline" className={`text-[10px] px-1 py-0 shrink-0 ${isTransferOut ? "border-orange-400 text-orange-700 dark:text-orange-400" : "border-blue-400 text-blue-700 dark:text-blue-400"}`}>
                {isReversal ? "Reversa" : (isTransferOut ? "Transferencia salida" : "Transferencia entrada")}
              </Badge>
            )}
            {alreadyReversed && (
              <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0 border-gray-400 text-gray-500 dark:text-gray-400">
                Revertida
              </Badge>
            )}
            {alreadyInvoiced && (
              <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0 border-green-500 text-green-700 dark:text-green-400">
                Ya facturado
              </Badge>
            )}
             {!isTransfer && !alreadyInvoiced && pending > 0.01 && alreadyPaid > 0.01 && (
               <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0 border-amber-500 text-amber-700 dark:text-amber-400">
                 Facturado parcialmente · quedan ${fmtMoney(pending)}
               </Badge>
             )}
             {!isTransfer && !alreadyInvoiced && pending > 0.01 && alreadyPaid <= 0.01 && (
               <Badge variant="outline" className="text-[10px] px-1 py-0 shrink-0 border-blue-400 text-blue-700 dark:text-blue-400">
                 Seleccionable
               </Badge>
             )}
            {isTransfer ? renderTransferDescription() : <span className="text-sm">{cleanDescription}</span>}
            {date && <span className="text-xs text-muted-foreground">{formatDateAR(date)}</span>}
            {!editAction && !isTransfer && (
              <Button
                size="icon" variant="ghost"
                className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                onClick={onStartEdit}
              >
                <Edit2 className="h-3 w-3 text-muted-foreground" />
              </Button>
            )}
          </div>
        )}
      </TableCell>
      <TableCell className={`text-right text-sm ${isTransferOut ? "text-orange-700 dark:text-orange-400" : isTransferIn ? "text-blue-700 dark:text-blue-400" : ""}`}>
        ${fmtMoney(amount)}
      </TableCell>
      <TableCell className="text-right text-sm text-green-700 dark:text-green-400">
        {alreadyPaid > 0 ? `$${fmtMoney(alreadyPaid)}` : "—"}
      </TableCell>
      <TableCell className="text-right text-sm font-medium">
        {isTransfer ? "—" : `$${fmtMoney(pending)}`}
      </TableCell>
      <TableCell className="w-20 whitespace-nowrap text-right">
        {onViewOrigin && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" title="Ver detalle del consumo" data-testid={`button-view-origin-prefactura-charge-${id}`} onClick={event => { event.stopPropagation(); onViewOrigin(); }}><Eye className="h-3 w-3 mr-1" />Ver origen</Button>}
        {editAction}
        {voidAction}
        {!isTransfer && onTransfer ? (
          <Button
            size="icon" variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-blue-600 shrink-0"
            title="Transferir a otra habitación"
            onClick={e => { e.stopPropagation(); onTransfer(); }}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
          </Button>
        ) : isTransfer && !isReversal && !alreadyReversed && onRevert ? (
          <Button
            size="icon" variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-red-600 shrink-0"
            title="Revertir transferencia"
            onClick={e => { e.stopPropagation(); onRevert(); }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

// ─── RevertTransferDialog sub-component ──────────────────────────────────────

export function RevertTransferDialog({
  open, onClose, reservationId, charge, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  charge: { id: string; description: string; amount: number; category: string } | null;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [partialResult, setPartialResult] = useState<{ otherRoom: string | null } | null>(null);

  // Reset on open
  useEffect(() => {
    if (open) setPartialResult(null);
  }, [open]);

  if (!charge) return null;

  const isOut = charge.category === "transfer_out";
  const cleanDesc = charge.description
    .replace(/\s*\[xfer:[^\]]+\]/g, "")
    .replace(/\s*\[selected-transfer:[^\]]+\]/g, "")
    .replace(/\s*\[corr:[^\]]+\]/g, "")
    .replace(/\s*\[rev:[^\]]+\]/g, "")
    .trim();

  async function handleRevert() {
    setIsSubmitting(true);
    try {
      const res = await apiRequest("POST", `/api/reservations/${reservationId}/reverse-transfer-charge`, {
        chargeId: charge!.id,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "Error al revertir");

      if (!body.pairedReversed) {
        // Partial reversal — stay open to show the warning
        setPartialResult({ otherRoom: body.otherRoom ?? null });
        onSuccess();
      } else {
        toast({ title: body.message || "Transferencia revertida en ambos folios" });
        onSuccess();
        onClose();
      }
    } catch (err: any) {
      toast({ title: parseApiError(err), variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  // Partial-reversal result view
  if (partialResult !== null) {
    return (
      <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-amber-600" />
              Reversión parcial
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="flex items-start gap-3 rounded-lg border border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-950/40 px-4 py-3">
              <CircleCheck className="h-4 w-4 text-green-600 mt-0.5 shrink-0" />
              <p className="text-sm text-green-800 dark:text-green-300">
                El cargo en <strong>este folio</strong> fue revertido correctamente.
              </p>
            </div>
            <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
              <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-800 dark:text-amber-300">
                No se encontró el cargo correspondiente en el folio{partialResult.otherRoom ? ` de Hab. ${partialResult.otherRoom}` : " destino/origen"}.
                Revisá ese folio manualmente para completar la reversión.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={onClose}>Entendido</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-red-600" />
            Revertir transferencia
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
            <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-sm text-amber-800 dark:text-amber-300">
              Esto creará un cargo compensatorio para cancelar esta transferencia. La operación afectará ambos folios.
            </p>
          </div>

          <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-2">
            <div>
              <span className="text-muted-foreground">Cargo a revertir: </span>
              <span className="font-medium">{cleanDesc}</span>
            </div>
            <div>
              <span className="text-muted-foreground">Monto: </span>
              <span className="font-semibold">${fmtMoney(charge.amount)}</span>
            </div>
            <div>
              <span className="text-muted-foreground">Tipo: </span>
              <span className={isOut ? "text-orange-700 dark:text-orange-400" : "text-blue-700 dark:text-blue-400"}>
                {isOut ? "Transferencia salida (cargo negativo en este folio)" : "Transferencia entrada (cargo positivo en este folio)"}
              </span>
            </div>
          </div>

          <p className="text-sm text-muted-foreground">
            Se creará un contra-cargo de <strong>${fmtMoney(charge.amount)}</strong> en este folio para neutralizar la transferencia, y se buscará el cargo correspondiente en el folio {isOut ? "destino" : "origen"} para revertirlo también.
          </p>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancelar</Button>
          <Button
            onClick={handleRevert}
            disabled={isSubmitting}
            className="bg-red-600 hover:bg-red-700 text-white"
          >
            {isSubmitting ? (
              <><Loader2 className="h-4 w-4 animate-spin mr-1" />Revirtiendo...</>
            ) : (
              <><RotateCcw className="h-4 w-4 mr-1" />Revertir transferencia</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── BulkTransferDialog sub-component ────────────────────────────────────────

function BulkTransferDialog({
  open, onClose, reservationId, folio, transferRemaining, selectedChargeIds: initialSelectedChargeIds,
  includeAccommodation: initialIncludeAccommodation, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  folio: PrefacturaFolioData | null;
  transferRemaining?: { accommodation: number; charges: Record<string, number> };
  selectedChargeIds: string[];
  includeAccommodation: boolean;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [targetReservationId, setTargetReservationId] = useState("");
  const [includeAccommodation, setIncludeAccommodation] = useState(false);
  const [selectedChargeIds, setSelectedChargeIds] = useState<Set<string>>(new Set());
  const [transferNote, setTransferNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fetch active reservations for the target picker
  const { data: activeReservations = [] } = useQuery<any[]>({
    queryKey: ["/api/reservations", "active-for-transfer"],
    queryFn: async () => {
      const res = await fetch("/api/reservations");
      if (!res.ok) throw new Error("Error cargando reservas");
      const all: any[] = await res.json();
      return all.filter((r: any) =>
        r.status === "checked_in" &&
        String(r.id) !== String(reservationId)
      ).sort(compareReservationsByRoom);
    },
    enabled: open,
  });

  // Reset on open
  useEffect(() => {
    if (open) {
      setTargetReservationId("");
      setIncludeAccommodation(initialIncludeAccommodation);
      setSelectedChargeIds(new Set(initialSelectedChargeIds));
      setTransferNote("");
    }
  }, [open, initialIncludeAccommodation, initialSelectedChargeIds]);

  const billableCharges = (folio?.charges || []).filter(
    (c: any) => c.category !== "transfer_out" && c.category !== "transfer_in" && parseFloat(c.amount) > 0
  );

  const nothingSelected = !includeAccommodation && selectedChargeIds.size === 0;

  async function handleSubmit() {
    if (!targetReservationId) {
      toast({ title: "Seleccioná una habitación destino", variant: "destructive" }); return;
    }
    if (nothingSelected) {
      toast({ title: "Seleccioná al menos un cargo para transferir", variant: "destructive" }); return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiRequest("POST", `/api/reservations/${reservationId}/bulk-transfer`, {
        targetReservationId,
        chargeIds: Array.from(selectedChargeIds),
        includeAccommodation,
        transferNote: transferNote.trim(),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "Error al transferir");
      const parts: string[] = [];
      if (body.accommodationTransferred) parts.push("alojamiento");
      if (body.chargesTransferred > 0) parts.push(`${body.chargesTransferred} cargo(s)`);
      toast({ title: `Transferencia realizada: ${parts.join(" y ")} → otra habitación` });
      onSuccess();
    } catch (err: any) {
      toast({ title: parseApiError(err), variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  const targetRes = activeReservations.find((r: any) => String(r.id) === targetReservationId);

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[85dvh] flex flex-col p-0 gap-0">
        <DialogHeader className="px-6 pt-6 pb-4 shrink-0 border-b">
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5 text-orange-600" />
            Transferir a otra habitación
          </DialogTitle>
          <DialogDescription>
            Los cargos ya seleccionados en Prefactura se moverán al folio destino para facturarlos allí.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Target reservation */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Habitación destino</Label>
            <Select value={targetReservationId} onValueChange={setTargetReservationId}>
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar habitación activa..." />
              </SelectTrigger>
              <SelectContent>
                {activeReservations.map((r: any) => {
                  const roomNum = r.room?.roomNumber || "?";
                  const guestName = r.guest
                    ? `${r.guest.lastName ?? ""} ${r.guest.firstName ?? ""}`.trim()
                    : "Huésped";
                  const statusLabel = "CI";
                  return (
                    <SelectItem key={r.id} value={String(r.id)}>
                      Hab. {roomNum} — {guestName} ({statusLabel})
                    </SelectItem>
                  );
                })}
                {activeReservations.length === 0 && (
                  <SelectItem value="_none" disabled>Sin reservas activas disponibles</SelectItem>
                )}
              </SelectContent>
            </Select>
            {targetRes && (
              <p className="text-xs text-muted-foreground">
                Destino: Hab. {targetRes.room?.roomNumber} — {targetRes.guest?.lastName} {targetRes.guest?.firstName}
              </p>
            )}
          </div>

          {/* Charges selected in Prefactura */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Cargos seleccionados para transferir</Label>
            <div className="border rounded-lg divide-y">
              {/* Accommodation */}
              {(folio?.roomTotal ?? 0) > 0 && (() => {
                const accomRemaining = transferRemaining?.accommodation ?? folio?.roomTotal ?? 0;
                if (accomRemaining <= 0) return null; // fully transferred already
                return (
                  <div className="flex items-center gap-3 p-3">
                    <input
                      type="checkbox"
                      id="bulk-pfx-accommodation"
                      className="h-4 w-4 rounded border-gray-300 shrink-0"
                      checked={includeAccommodation}
                      disabled
                    />
                    <label htmlFor="bulk-pfx-accommodation" className="flex-1 flex justify-between items-center text-sm gap-2">
                      <span className="font-medium">Alojamiento Hab. {folio?.roomNumber} ({folio?.nights} noche{folio?.nights !== 1 ? "s" : ""})</span>
                      <div className="text-right shrink-0">
                        {transferRemaining && accomRemaining < (folio?.roomTotal ?? 0) && (
                          <div className="text-xs text-muted-foreground line-through">${fmtMoney(folio?.roomTotal ?? 0)}</div>
                        )}
                        <span className="font-semibold tabular-nums">${fmtMoney(accomRemaining)}</span>
                      </div>
                    </label>
                  </div>
                );
              })()}
              {/* Extra charges */}
              {billableCharges.length === 0 && (folio?.roomTotal ?? 0) === 0 ? (
                <div className="p-3 text-sm text-muted-foreground text-center">Sin cargos disponibles</div>
              ) : billableCharges.length > 0 ? (
                <>
                  {billableCharges.map((charge: any) => {
                    const remaining = transferRemaining?.charges?.[String(charge.id)] ?? parseFloat(charge.amount);
                    const alreadyTransferred = remaining <= 0;
                    return (
                      <div key={charge.id} className={`flex items-center gap-3 p-3 ${alreadyTransferred ? "opacity-40" : ""}`}>
                        <input
                          type="checkbox"
                          id={`bulk-pfx-${charge.id}`}
                          className="h-4 w-4 rounded border-gray-300 shrink-0"
                          checked={selectedChargeIds.has(String(charge.id))}
                          disabled
                        />
                        <label htmlFor={`bulk-pfx-${charge.id}`} className="flex-1 flex justify-between items-center text-sm gap-2">
                          <span className="truncate">{charge.description}</span>
                          <div className="text-right shrink-0">
                            {!alreadyTransferred && remaining < parseFloat(charge.amount) && (
                              <div className="text-xs text-muted-foreground line-through">${fmtMoney(charge.amount)}</div>
                            )}
                            <span className={`font-medium tabular-nums ${alreadyTransferred ? "line-through" : ""}`}>
                              ${fmtMoney(alreadyTransferred ? parseFloat(charge.amount) : remaining)}
                            </span>
                            {alreadyTransferred && <span className="text-xs text-muted-foreground ml-1">(transferido)</span>}
                          </div>
                        </label>
                      </div>
                    );
                  })}
                </>
              ) : null}
            </div>
          </div>

          {/* Note */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">Nota (opcional)</Label>
            <Input
              value={transferNote}
              onChange={e => setTransferNote(e.target.value)}
              placeholder="Ej: Folio Maestro grupo, pedido del huésped..."
              className="text-sm"
            />
          </div>

          {/* Preview */}
          {!nothingSelected && targetReservationId && (
            <div className="rounded-lg border bg-orange-50/60 dark:bg-orange-950/20 px-4 py-3 text-sm space-y-1">
              <p className="font-medium text-orange-700 dark:text-orange-400">Resultado de la transferencia</p>
              <p className="text-muted-foreground text-xs">
                Los cargos seleccionados se moverán al folio de Hab. {targetRes?.room?.roomNumber ?? "destino"}.
                Este folio quedará sin esos cargos y el destino los recibirá para facturar allí.
              </p>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t flex justify-end gap-2 shrink-0">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancelar</Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || nothingSelected || !targetReservationId}
            className="bg-orange-600 hover:bg-orange-700 text-white"
          >
            {isSubmitting
              ? <><Loader2 className="h-4 w-4 animate-spin mr-1" />Transfiriendo...</>
              : <><ArrowRightLeft className="h-4 w-4 mr-1" />Transferir</>
            }
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TransferChargeDialog({
  open, onClose, reservationId, charge, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string | number;
  charge: { id: string; description: string; maxAmount: number; originalAmount?: number } | null;
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [targetReservationId, setTargetReservationId] = useState("");
  const [amount, setAmount] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fetch active reservations (in-house / checked_in only) for the target picker
  const { data: activeReservations = [] } = useQuery<any[]>({
    queryKey: ["/api/reservations", "active-for-transfer"],
    queryFn: async () => {
      const res = await fetch("/api/reservations");
      if (!res.ok) throw new Error("Error cargando reservas");
      const all: any[] = await res.json();
      return all.filter((r: any) =>
        r.status === "checked_in" &&
        String(r.id) !== String(reservationId)
      ).sort(compareReservationsByRoom);
    },
    enabled: open,
  });

  // Reset on open — default to the full remaining amount
  useEffect(() => {
    if (open && charge) {
      setAmount(charge.maxAmount > 0 ? String(charge.maxAmount.toFixed(2)) : "");
      setTargetReservationId("");
    }
  }, [open, charge?.id]);

  async function handleSubmit() {
    if (!targetReservationId) {
      toast({ title: "Seleccioná una habitación destino", variant: "destructive" });
      return;
    }
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      toast({ title: "El monto debe ser mayor a 0", variant: "destructive" });
      return;
    }
    if (charge && amt > charge.maxAmount + 0.01) {
      toast({ title: `El monto no puede superar $${fmtMoney(charge.maxAmount)}`, variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiRequest("POST", `/api/reservations/${reservationId}/transfer-charge`, {
        chargeId: charge?.id,
        amount: amt,
        targetReservationId,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || "Error al transferir");
      toast({ title: `Transferencia realizada: $${fmtMoney(amt)} → Hab. ${body.targetRoom}` });
      onSuccess();
      onClose();
    } catch (err: any) {
      toast({ title: parseApiError(err), variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!charge) return null;

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !isSubmitting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5" />
            Transferir cargo a otra habitación
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Charge info */}
          <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1">
            <div><span className="text-muted-foreground">Cargo: </span><span className="font-medium">{charge.description}</span></div>
            {charge.originalAmount !== undefined && charge.originalAmount !== charge.maxAmount ? (
              <>
                <div><span className="text-muted-foreground">Total original: </span><span className="font-medium">${fmtMoney(charge.originalAmount)}</span></div>
                <div>
                  <span className="text-muted-foreground">Disponible para transferir: </span>
                  <span className={`font-semibold ${charge.maxAmount <= 0 ? "text-red-600" : "text-blue-700 dark:text-blue-400"}`}>
                    ${fmtMoney(charge.maxAmount)}
                  </span>
                  <span className="text-muted-foreground ml-1">(ya transferido: ${fmtMoney(charge.originalAmount - charge.maxAmount)})</span>
                </div>
              </>
            ) : (
              <div><span className="text-muted-foreground">Monto total: </span><span className="font-medium">${fmtMoney(charge.maxAmount)}</span></div>
            )}
          </div>

          {charge.maxAmount <= 0 ? (
            <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 px-4 py-3">
              <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-800 dark:text-amber-300">Este cargo ya fue transferido en su totalidad. No hay saldo disponible para transferir.</p>
            </div>
          ) : (
            <>
              {/* Target room picker */}
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">Habitación destino</Label>
                <Select value={targetReservationId} onValueChange={setTargetReservationId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar habitación activa..." />
                  </SelectTrigger>
                  <SelectContent>
                    {activeReservations.map((r: any) => {
                      const roomNum = r.room?.roomNumber || r.roomId || "?";
                      const guestName = r.guest
                        ? `${r.guest.lastName ?? ""} ${r.guest.firstName ?? ""}`.trim()
                        : "Huésped";
                      const statusLabel = "CI";
                      return (
                        <SelectItem key={r.id} value={String(r.id)}>
                          Hab. {roomNum} — {guestName} ({statusLabel})
                        </SelectItem>
                      );
                    })}
                    {activeReservations.length === 0 && (
                      <SelectItem value="_none" disabled>Sin reservas activas disponibles</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Amount */}
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">
                  Monto a transferir (máx. ${fmtMoney(charge.maxAmount)})
                </Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={charge.maxAmount}
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="text-sm"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Se creará un descuento en este folio y se agregará el cargo al folio destino.
                </p>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancelar</Button>
          {charge.maxAmount > 0 && (
            <Button onClick={handleSubmit} disabled={isSubmitting || !targetReservationId}>
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <ArrowRightLeft className="h-4 w-4 mr-1" />}
              Transferir
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
