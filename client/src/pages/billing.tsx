import { useSpaReceiptDelivery } from "@/components/spa/use-spa-receipt-delivery";
import { occasionalRecipientError, type OccasionalRecipientSave } from "@shared/occasionalRecipient";
import { BillingCatalogPicker, defaultCatalogArea, type CatalogArea, type SaleCatalogOption, type SaleCatalogGroup } from "@/components/billing-catalog-picker";
import { useRegisteredAdvanceInvoiceRecovery } from "@/hooks/use-registered-advance-invoice-recovery";
import { RegisteredAdvanceInvoiceStatus } from "@/components/registered-advance-invoice-status";
import type { ChargeType } from "@shared/schema";
import { isSelectableGuest } from "@shared/guest-selection";
import {billingPointOptions} from "@shared/billing-point-of-sale";
import { giftVoucherExpiryError } from "@shared/gift-voucher-expiry";
import { canReviewCreditNoteAccount } from "@shared/credit-note-account-recovery";
import {creditTypeForInvoice} from '@shared/fiscal-document-types';
import { creditTypeForDebitNote } from '@shared/debitNoteActions';
import { DebitNoteActionDialog } from '@/components/debit-note-action-dialog';
import { CashCardRectification } from '@/components/cash-card-rectification';
import { CashTenderRectification } from '@/components/cash-tender-rectification';
import { useAuth } from '@/App';
import { formatDisplayDate } from "@shared/date-display";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { PrefacturaDialog } from "@/components/PrefacturaDialog";
import { ArcaCredentialDiagnosticPanel } from "@/components/arca-credential-diagnostic";
import { fmtMoney, getArgentinaToday } from "@/lib/utils";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest, parseApiError } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { allocateGroupInvoiceSources, grossItemsTotal } from "@/lib/group-invoice-allocation";
import { buildGroupInvoiceComposition, type GroupInvoiceCompositionKind } from "@shared/groupInvoiceComposition";
import { formatInvoiceCreatedTime, isInvoiceReconciliationPending } from "@/lib/invoicePresentation";
import { ToastAction } from "@/components/ui/toast";
import { format } from "date-fns";
import {
  FileText, Plus, Eye, Settings, Search, RefreshCw, AlertTriangle, CheckCircle2, XCircle,
  FlaskConical, ShieldCheck, ShieldAlert, Upload, Wifi, Trash2, BookOpen, Gift, Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";

const today = () => getArgentinaToday();
const firstOfCurrentMonth = () => today().slice(0, 7) + "-01";

function fPeso(n: number | string | undefined | null) {
  const num = parseFloat(String(n ?? 0)) || 0;
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num);
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function redistributeNonRetentionRows(rows: any[], targetGross: number): any[] {
  const retentionTotal = rows.reduce((sum, row) => sum + Number(row.retention?.monto || 0), 0);
  const targetCents = Math.round((targetGross - retentionTotal) * 100);
  const eligible = rows.map((row, index) => ({ row, index }))
    .filter(({ row }) => row.method !== "retencion" && Number(row.amount || 0) > 0);
  if (targetCents < 0 || eligible.length === 0) return rows.map((row) => ({ ...row, amount: "-1" }));
  const weightTotal = eligible.reduce((sum, entry) => sum + Number(entry.row.amount || 0), 0);
  let allocated = 0;
  const centsByIndex = new Map<number, number>();
  eligible.forEach((entry, position) => {
    const cents = position === eligible.length - 1
      ? targetCents - allocated
      : Math.floor(targetCents * Number(entry.row.amount || 0) / weightTotal);
    centsByIndex.set(entry.index, cents);
    allocated += cents;
  });
  return rows.map((row, index) =>
    centsByIndex.has(index) ? { ...row, amount: (centsByIndex.get(index)! / 100).toFixed(2) } : row
  );
}

function fDate(d: string | undefined | null) {
  return formatDisplayDate(d);
}

function padNum(n: number | undefined, len: number) {
  return String(n ?? 0).padStart(len, "0");
}

function getReconciliationError(invoice: any): string | null {
  return invoice?.reconciliation_error ?? invoice?.reconciliationError ?? null;
}

function isCenterCreditOnly(invoice: any): boolean {
  const detail = invoice.cash_forma_pago_detalle;
  return Array.isArray(detail) && detail.length > 0
    ? detail.every((row: any) => row.method === "cuenta_corriente")
    : invoice.cash_forma_pago === "cuenta_corriente";
}

export const CONDICION_IVA_OPTIONS = [
  "Responsable Inscripto", "Consumidor Final", "Monotributista", "Exento", "No Categorizado",
];

// An IVA Exento recipient receives B, retaining their exempt fiscal status.
export function isFacturaARecipient(condicionIva: string): boolean {
  return String(condicionIva || "").trim().toLowerCase().replace(/[\s-]+/g, "_") === "responsable_inscripto";
}

// companies.condicionIva / agencies.condicionIva store the machine IvaCondition
// code (shared/schema.ts, e.g. "responsable_inscripto"), while the Select here
// uses CONDICION_IVA_OPTIONS' Title Case labels as both value and display text.
// Setting the raw DB value straight into state left the Select matching no
// SelectItem — blank, same failure mode as the tipo-select bug above.
const CONDICION_IVA_DB_TO_LABEL: Record<string, string> = {
  responsable_inscripto: "Responsable Inscripto",
  consumidor_final: "Consumidor Final",
  monotributo: "Monotributista",
  monotributista: "Monotributista",
  exento: "Exento",
  no_responsable: "Consumidor Final",
  no_categorizado: "No Categorizado",
};
function normalizeCondicionIvaLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (CONDICION_IVA_OPTIONS.includes(raw)) return raw;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return CONDICION_IVA_DB_TO_LABEL[key] ?? null;
}

const AREA_LABELS: Record<string, { label: string; color: string }> = {
  recepcion: { label: "Recepción", color: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" },
  restaurant: { label: "Restaurant", color: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300" },
  spa: { label: "SPA", color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
  eventos: { label: "Eventos", color: "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300" },
  cocina: { label: "Cocina", color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300" },
  bar: { label: "Bar", color: "bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-300" },
};

const TIPO_LABELS: Record<string, { nombre: string; color: string }> = {
  FA:  { nombre: "Factura A",    color: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" },
  FB:  { nombre: "Factura B",    color: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300" },
  FC:  { nombre: "Factura C",    color: "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300" },
  NCA: { nombre: "Nota Créd. A", color: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300" },
  NCB: { nombre: "Nota Créd. B", color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300" },
  NDA: { nombre: "Nota Déb. A",  color: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300" },
  NDB: { nombre: "Nota Déb. B",  color: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300" },
  NDC: { nombre: "Nota Déb. C",  color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
  ticket: { nombre: "Ticket", color: "bg-slate-100 text-slate-800 dark:bg-slate-900/30 dark:text-slate-300" },
  voucher_justo: { nombre: "Voucher Justo", color: "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300" },
  voucher_pedidos_ya: { nombre: "Voucher Pedidos Ya", color: "bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-300" },
  voucher_room_service: { nombre: "Room Service", color: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300" },
  voucher_consumo_interno: { nombre: "Consumo Interno", color: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300" },
  cierre_habitacion: { nombre: "Voucher Habitaciones", color: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300" },
  cierre_spa: { nombre: "Voucher SPA", color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
  cierre_spa_agustin: { nombre: "Voucher SPA — Agustín I", color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
  cierre_spa_cortesia: { nombre: "Voucher SPA — Cortesía", color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
};

// Tipos no-fiscales: no llaman a ARCA, no generan CAE real (solo numeración local interna).
export const NON_FISCAL_TIPOS_SET = new Set(["ticket", "voucher_justo", "voucher_pedidos_ya", "voucher_room_service", "voucher_consumo_interno", "cierre_habitacion", "cierre_spa", "cierre_spa_agustin", "cierre_spa_cortesia"]);

// cashArea (recepcion/restaurant/spa/events, per emitir-comprobante-button.tsx
// and the Centro de Comprobantes) uses "events" while pos_configs.area (see
// pos-configs.tsx) uses the Spanish "eventos" — everything else matches as-is.
export const CASH_AREA_TO_PV_AREA: Record<string, string> = { events: "eventos" };
const NON_FISCAL_LABELS: Record<string, string> = {
  ticket: "Ticket — Comprobante interno",
  voucher_justo: "Voucher Justo — Comprobante interno",
  voucher_pedidos_ya: "Voucher Pedidos Ya — Comprobante interno",
  voucher_room_service: "Room Service — Comprobante interno",
  voucher_consumo_interno: "Consumo Interno — Comprobante interno",
  cierre_habitacion: "Voucher Habitaciones — Comprobante interno",
  cierre_spa: "Voucher SPA — Comprobante interno",
  cierre_spa_agustin: "Voucher SPA — Agustín I — Comprobante interno",
  cierre_spa_cortesia: "Voucher SPA — Cortesía — Comprobante interno",
};

type AmbienteMode = "ficticio" | "homologacion" | "produccion";

function AmbienteBadge({ ambiente }: { ambiente: AmbienteMode | undefined }) {
  if (!ambiente || ambiente === "ficticio")
    return <Badge variant="outline" className="text-xs text-yellow-700 border-yellow-400 bg-yellow-50 dark:bg-yellow-950/20"><AlertTriangle className="w-3 h-3 mr-1" />Ficticio</Badge>;
  if (ambiente === "homologacion")
    return <Badge variant="outline" className="text-xs text-blue-700 border-blue-400 bg-blue-50 dark:bg-blue-950/20"><FlaskConical className="w-3 h-3 mr-1" />Homologación</Badge>;
  return <Badge variant="outline" className="text-xs text-red-700 border-red-400 bg-red-50 dark:bg-red-950/20"><ShieldAlert className="w-3 h-3 mr-1" />Producción ARCA</Badge>;
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function BillingPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("facturas");
  const [showResPicker, setShowResPicker] = useState(false);
  const [resPickerSearch, setResPickerSearch] = useState("");
  const [prefacturaResId, setPrefacturaResId] = useState<number | null>(null);

  // Fetch the full reservation detail so PrefacturaDialog always receives a
  // complete object (guest.vatCondition, guest.cuilCuit, company.*, agency.*),
  // regardless of what the list endpoint returns.
  const { data: prefacturaRes = null } = useQuery<any | null>({
    queryKey: ["/api/reservations", prefacturaResId, "detail"],
    queryFn: () =>
      fetch(`/api/reservations/${prefacturaResId}`, { credentials: "include" }).then(r => r.json()),
    enabled: prefacturaResId !== null,
    staleTime: 0,
  });

  // Debounced search: only send a request after the user stops typing for 300 ms.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(resPickerSearch), 300);
    return () => clearTimeout(id);
  }, [resPickerSearch]);

  const pickerQs = new URLSearchParams({
    dateMode: "all",
    statuses: "confirmed,checked_in,checked_out",
    limit: debouncedSearch.trim() ? "15" : "10",
    ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
  }).toString();

  const { data: pickerReservations = [], isFetching: pickerFetching } = useQuery<any[]>({
    queryKey: ["/api/reservations", "picker", pickerQs],
    queryFn: () => fetch(`/api/reservations?${pickerQs}`, { credentials: "include" }).then(r => r.json()),
    enabled: showResPicker,
    staleTime: 30_000,
  });
  const [showNC, setShowNC] = useState<number | null>(null);
  const [showEdit, setShowEdit] = useState<number | null>(null);
  const [debitNoteAction, setDebitNoteAction] = useState<{ id: number; action: "edit" | "annul" } | null>(null);
  const [retryingCenterInvoiceId, setRetryingCenterInvoiceId] = useState<number | null>(null);
  const [centerRecoveryTarget, setCenterRecoveryTarget] = useState<any>(null);
  const [centerCorrectionTarget, setCenterCorrectionTarget] = useState<any>(null);
  async function correctCenterRejection(invoice: any) {
    setRetryingCenterInvoiceId(invoice.id);
    try {
      await apiRequest("POST", `/api/billing/invoices/${invoice.id}/correct-rejected-center`);
      await queryClient.invalidateQueries({ queryKey:["/api/billing/invoices"] });
      setCenterCorrectionTarget(null);
      toast({ title:"Intento rechazado cerrado", description:"ARCA confirmó que no está autorizado. Se conservó el historial, sin emitir ni registrar dinero o deuda. Revisá los datos del receptor antes de volver a emitir." });
    } catch (error: any) {
      toast({ title:"El intento se conserva", description:parseApiError(error), variant:"destructive" });
    } finally {
      setRetryingCenterInvoiceId(null);
    }
  }
  async function retryCenterSettlement(invoice: any, recoverAuthorization = false) {
    const invoiceId = invoice.id;
    const creditOnly = isCenterCreditOnly(invoice);
    setRetryingCenterInvoiceId(invoiceId);
    try {
      const response = await apiRequest("POST", `/api/billing/invoices/${invoiceId}/${recoverAuthorization ? "recover-center" : "settle-center"}`);
      const result = await response.json();
      if (result.cashMovementError) throw new Error(result.cashMovementError);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/account-movements"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] }),
      ]);
      setCenterRecoveryTarget(null);
      toast({ title: creditOnly ? "Deuda registrada en Cuenta Corriente" : "Registro completado", description: creditOnly ? "Se conserva la factura original. No se registró dinero recibido." : "Se completó la operación original sin emitir otra factura." });
    } catch (error: any) {
      toast({ title: recoverAuthorization ? "La autorización requiere revisión" : "El registro sigue pendiente", description: parseApiError(error), variant: "destructive" });
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
      setRetryingCenterInvoiceId(null);
    }
  }
  const [initialPeriod] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("desde") || "", to = params.get("hasta") || "";
    const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && formatDisplayDate(value) !== "—";
    return validDate(from) && validDate(to) && from <= to
      ? { from, to } : { from: firstOfCurrentMonth(), to: today() };
  });
  const [filtroDesde, setFiltroDesde] = useState(initialPeriod.from);
  const [filtroHasta, setFiltroHasta] = useState(initialPeriod.to);
  const [filtroTipo, setFiltroTipo] = useState("");
  const [filtroArea, setFiltroArea] = useState("");
  const [filtroCliente, setFiltroCliente] = useState("");

  // Debounced: espera a que dejen de escribir para no pegarle a la API en cada tecla.
  const [debouncedFiltroCliente, setDebouncedFiltroCliente] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDebouncedFiltroCliente(filtroCliente), 300);
    return () => clearTimeout(id);
  }, [filtroCliente]);

  const qp = new URLSearchParams({
    desde: filtroDesde,
    hasta: filtroHasta,
    ...(filtroTipo ? { tipo: filtroTipo } : {}),
    ...(filtroArea ? { area: filtroArea } : {}),
    ...(debouncedFiltroCliente.trim() ? { cliente: debouncedFiltroCliente.trim() } : {}),
  }).toString();

  const { data: invoices = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["/api/billing/invoices", qp],
    queryFn: () => fetch(`/api/billing/invoices?${qp}`, { credentials: "include" }).then(r => r.json()),
  });

  const { data: pendingCreditNotes = [] } = useQuery<any[]>({
    queryKey: ["/api/billing/credit-note-reconciliations/pending"],
    queryFn: async () => {
      const response = await fetch("/api/billing/credit-note-reconciliations/pending", { credentials: "include" });
      if (!response.ok) throw new Error("No se pudieron cargar las conciliaciones pendientes");
      return response.json();
    },
  });

  const cashInformationKey = ["/api/billing/group-cash-information/pending"];
  const { data: pendingCashInformation = [], isError: cashInformationFailed, refetch: refreshCashInformation } = useQuery<any[]>({
    queryKey: cashInformationKey,
    queryFn: async () => {
      const response = await fetch(cashInformationKey[0], { credentials: "include" });
      if (response.status === 403) return [];
      if (!response.ok) throw new Error("No se pudieron consultar los registros informativos de Caja.");
      return response.json();
    },
  });
  const completeCashInformation = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/billing/invoices/${id}/complete-cash-information`),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: cashInformationKey }),
        queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/cash/shifts"] }),
      ]);
      toast({ title: "Registro informativo de Caja completado", description: "No se emitieron comprobantes ni se registraron cobros." });
    },
    onError: (error: Error) => toast({ title: parseApiError(error), variant: "destructive" }),
  });

  const [annulTarget, setAnnulTarget] = useState<any>(null);
  const [annulReason, setAnnulReason] = useState("");
  const annulNonFiscal = useMutation({
    mutationFn: () => apiRequest("POST", `/api/billing/invoices/${annulTarget.id}/annul-non-fiscal`, { reason: annulReason.trim() }),
    onSuccess: async () => {
      setAnnulTarget(null); setAnnulReason("");
      toast({ title: "Comprobante eliminado", description: "Quedó registrado en Caja con el motivo. El cobro se conserva; no se devolvió dinero." });
      await queryClient.invalidateQueries();
    },
    onError: (error: Error) => toast({ title: "No se pudo eliminar el comprobante", description: parseApiError(error), variant: "destructive" }),
  });

  const discardInvalidCreditDraftMutation = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/billing/credit-notes/${id}/discard-invalid-draft`),
    onSuccess: async () => {
      toast({ title: "Intento descartado", description: "ARCA confirmó que no está autorizado. Se conservó la auditoría; no se emitió ni cobró nada." });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/billing/credit-note-reconciliations/pending"] }),
      ]);
    },
    onError: (error: Error) => toast({ title: "No se descartó el intento", description: parseApiError(error), variant: "destructive" }),
  });

  const reconcileCreditNoteMutation = useMutation({
    mutationFn: (creditNoteId: number) => apiRequest("POST", `/api/billing/credit-notes/${creditNoteId}/reconcile`),
    onSuccess: async (response: Response) => {
      const data = await response.json();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/companies"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/agencies"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/account-summary"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/account-movements"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/groups"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/billing/credit-note-reconciliations/pending"] }),
      ]);
      toast({
        title: data.accountRecovery && data.accountRecovery.status !== "not_applicable" ? "Cuenta corriente revisada" : "NC conciliada",
        description: data.accountRecovery ? (data.accountRecovery.status === "applied" ? `Se registró el descuento faltante de $${Number(data.accountRecovery.amount).toLocaleString("es-AR")}.` : data.accountRecovery.status === "not_applicable" ? "Esta NC corresponde a un cobro de Caja; no tiene un cargo de Cuenta Corriente para compensar." : data.accountRecovery.status === "no_matching_charge" ? "No se encontró un cargo vinculado; requiere revisión." : "El descuento ya estaba registrado o el cargo ya fue compensado.") : `${data.tipo_comprobante} ${padNum(data.punto_venta, 4)}-${padNum(data.numero, 8)} ya corrigió la factura y el Folio.`,
      });
    },
    onError: async (error: any) => {
      // The server persists reconciliation_error on every failed attempt.
      // Refresh the queue so the operator sees the latest ARCA message,
      // rather than the one from the previous attempt.
      await queryClient.invalidateQueries({ queryKey: ["/api/billing/credit-note-reconciliations/pending"] });
      toast({
        title: parseApiError(error),
        variant: "destructive",
      });
    },
  });

  const { data: config } = useQuery<any>({ queryKey: ["/api/billing/config"] });

  const totales = (invoices as any[]).reduce((acc, f) => {
    if (f.estado !== "anulada") { acc.count++; acc.total += parseFloat(f.monto_total ?? "0") || 0; }
    return acc;
  }, { count: 0, total: 0 });

  const ambiente: AmbienteMode = config?.arcaAmbiente ?? "ficticio";

  return (
    <div className="min-h-screen bg-background">
      <div className="w-full min-w-0 p-4 sm:p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">Facturación Electrónica</h1>
            <div className="flex items-center gap-2 mt-1">
              <p className="text-muted-foreground text-sm">
                {ambiente === "ficticio" ? "Modo Prueba (ficticio)"
                  : ambiente === "homologacion" ? "Homologación ARCA — pruebas sin efecto fiscal"
                  : "Producción ARCA — comprobantes válidos fiscalmente"}
              </p>
              <AmbienteBadge ambiente={ambiente} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setActiveTab("config")} data-testid="btn-billing-config">
              <Settings className="w-4 h-4 mr-1" />
              Configuración
            </Button>
            <Button onClick={() => { setResPickerSearch(""); setShowResPicker(true); }} data-testid="btn-emitir-factura">
              <Plus className="w-4 h-4 mr-1" />
              Emitir Factura
            </Button>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="mb-4">
            <TabsTrigger value="facturas">Comprobantes emitidos</TabsTrigger>
            <TabsTrigger value="config">Configuración</TabsTrigger>
          </TabsList>

          {/* ── FACTURAS TAB ─────────────────────────────────── */}
          <TabsContent value="facturas">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
              <Card><CardContent className="pt-4 pb-3"><div className="text-xs text-muted-foreground">Período</div><div className="font-semibold text-sm">{fDate(filtroDesde)} — {fDate(filtroHasta)}</div></CardContent></Card>
              <Card><CardContent className="pt-4 pb-3"><div className="text-xs text-muted-foreground">Comprobantes emitidos</div><div className="font-bold text-xl">{totales.count}</div></CardContent></Card>
              <Card><CardContent className="pt-4 pb-3"><div className="text-xs text-muted-foreground">Importe de comprobantes</div><div className="font-bold text-xl text-green-600">${fPeso(totales.total)}</div></CardContent></Card>
            </div>

            <div className="flex flex-wrap gap-2 mb-4 items-center">
              <div className="flex items-center gap-1">
                <Input type="date" value={filtroDesde} onChange={e => setFiltroDesde(e.target.value)} className="w-36 text-sm h-8" />
                <span className="text-muted-foreground text-sm">a</span>
                <Input type="date" value={filtroHasta} onChange={e => setFiltroHasta(e.target.value)} className="w-36 text-sm h-8" />
              </div>
              <Select value={filtroTipo || "__all__"} onValueChange={(v) => setFiltroTipo(v === "__all__" ? "" : v)}>
                <SelectTrigger className="w-36 h-8 text-sm" data-testid="select-filtro-tipo"><SelectValue placeholder="Tipo..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todos los tipos</SelectItem>
                  <SelectItem value="FA">Factura A</SelectItem>
                  <SelectItem value="FB">Factura B</SelectItem>
                  <SelectItem value="FT">Factura T</SelectItem>
                  <SelectItem value="FM">Factura MiPyme A</SelectItem>
                  <SelectItem value="FMB">Factura MiPyme B</SelectItem>
                  <SelectItem value="FC">Factura C</SelectItem>
                  <SelectItem value="NCA">NC A</SelectItem>
                  <SelectItem value="NCB">NC B</SelectItem>
                  <SelectItem value="NCT">NC T</SelectItem>
                  <SelectItem value="NCM">NC MiPyme A</SelectItem>
                  <SelectItem value="NCMB">NC MiPyme B</SelectItem>
                  <SelectItem value="NDA">ND A</SelectItem>
                  <SelectItem value="NDB">ND B</SelectItem>
                  <SelectItem value="NDC">ND C</SelectItem>
                  <SelectItem value="NDT">ND T</SelectItem>
                  <SelectItem value="NDM">ND MiPyme A</SelectItem>
                  <SelectItem value="NDMB">ND MiPyme B</SelectItem>
                  {[...NON_FISCAL_TIPOS_SET].map(value => <SelectItem key={value} value={value}>{TIPO_LABELS[value]?.nombre || value}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={filtroArea || "__all__"} onValueChange={(v) => setFiltroArea(v === "__all__" ? "" : v)}>
                <SelectTrigger className="w-36 h-8 text-sm" data-testid="select-filtro-area"><SelectValue placeholder="Área..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todas las áreas</SelectItem>
                  <SelectItem value="recepcion">Recepción</SelectItem>
                  <SelectItem value="restaurant">Restaurant</SelectItem>
                  <SelectItem value="spa">SPA</SelectItem>
                  <SelectItem value="eventos">Eventos</SelectItem>
                </SelectContent>
              </Select>
              <Input
                placeholder="Buscar por huésped o empresa..."
                value={filtroCliente}
                onChange={e => setFiltroCliente(e.target.value)}
                className="w-56 text-sm h-8"
                data-testid="input-filtro-cliente"
              />
              <Button variant="outline" size="sm" onClick={() => { void refetch(); void refreshCashInformation(); }} className="h-8">
                <RefreshCw className="w-3.5 h-3.5 mr-1" /> Actualizar
              </Button>
            </div>

            {cashInformationFailed && <p role="alert" className="mb-3 text-sm text-destructive">No se pudieron consultar los registros informativos de Caja. Tocá Actualizar para reintentar.</p>}
            {pendingCashInformation.length > 0 && (
              <Card className="mb-4 border-amber-300">
                <CardHeader className="pb-2"><CardTitle className="text-sm">Registros informativos de Caja pendientes ({pendingCashInformation.length})</CardTitle>
                  <p className="text-xs text-muted-foreground">Son comprobantes ya emitidos. Completar el registro no emite otra factura ni NC y no genera cobros ni devoluciones.</p>
                </CardHeader>
                <CardContent className="space-y-2">
                  {pendingCashInformation.map(document => <div key={document.id} className="flex flex-wrap items-center justify-between gap-2 border rounded-md p-2 text-xs">
                    <div>{TIPO_LABELS[document.tipo_comprobante]?.nombre || document.tipo_comprobante} {padNum(document.punto_venta,4)}-{padNum(document.numero,8)} · {document.group_name || document.cliente_razon_social} · ${fPeso(document.monto_total)}</div>
                    <Button variant="outline" size="sm" disabled={completeCashInformation.isPending} onClick={() => completeCashInformation.mutate(Number(document.id))} data-testid={`btn-complete-cash-information-${document.id}`}>Completar registro en Caja</Button>
                  </div>)}
                </CardContent>
              </Card>
            )}

            {(pendingCreditNotes as any[]).length > 0 && (
              <Card className="mb-4 border-amber-300 bg-amber-50/60 dark:bg-amber-950/20">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2 text-amber-900 dark:text-amber-100">
                    <AlertTriangle className="w-4 h-4" />
                    Conciliaciones fiscales pendientes ({(pendingCreditNotes as any[]).length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {(pendingCreditNotes as any[]).map((nc: any) => (
                    <div key={nc.id} className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between rounded-md border border-amber-200 bg-background/70 p-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium">
                          {TIPO_LABELS[nc.tipo_comprobante]?.nombre || nc.tipo_comprobante} {padNum(nc.punto_venta, 4)}-{padNum(nc.numero, 8)}
                          <span className="font-normal text-muted-foreground"> · {nc.group_id ? `Grupo #${nc.group_id}` : `Reserva #${nc.reserva_id}`}</span>
                        </div>
                        <div className="text-muted-foreground mt-0.5">
                          Factura original {nc.original_tipo_comprobante} {padNum(nc.original_punto_venta, 4)}-{padNum(nc.original_numero, 8)} · ${fPeso(nc.monto_total)}
                        </div>
                        {!creditTypeForInvoice(nc.original_tipo_comprobante)&&!creditTypeForDebitNote(nc.original_tipo_comprobante)&&<p className="mt-1 text-amber-800 dark:text-amber-200">El original es un comprobante interno o no verificable como factura fiscal. Requiere revisión antes de conciliar; no emitir otra NC.</p>}
                        {getReconciliationError(nc) && (
                          <div className="text-amber-800 dark:text-amber-200 mt-1">{getReconciliationError(nc)}</div>
                        )}
                      </div>
                      {nc.canDiscardInvalidOriginalDraft && <Button size="sm" variant="outline" disabled={discardInvalidCreditDraftMutation.isPending}
                        data-testid={`btn-discard-invalid-credit-draft-${nc.id}`}
                        onClick={() => { if (window.confirm(`¿Consultar en ARCA la NC ${padNum(nc.punto_venta,4)}-${padNum(nc.numero,8)} y descartar el intento solo si no está autorizado y no tiene movimientos? Se conservará la auditoría. No se emite ni cobra nada.`)) discardInvalidCreditDraftMutation.mutate(Number(nc.id)); }}>
                        Verificar y descartar intento
                      </Button>}
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0 border-amber-400 text-amber-900 hover:bg-amber-100 dark:text-amber-100"
                        onClick={() => reconcileCreditNoteMutation.mutate(Number(nc.id))}
                        disabled={reconcileCreditNoteMutation.isPending||!creditTypeForInvoice(nc.original_tipo_comprobante)&&!creditTypeForDebitNote(nc.original_tipo_comprobante)}
                        data-testid={`btn-reconcile-credit-note-${nc.id}`}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 mr-1 ${reconcileCreditNoteMutation.isPending ? "animate-spin" : ""}`} />
                        {creditTypeForInvoice(nc.original_tipo_comprobante)||creditTypeForDebitNote(nc.original_tipo_comprobante)?'Reintentar y conciliar':'Revisión requerida'}
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="p-0">
                {isLoading ? (
                  <div className="p-8 text-center text-muted-foreground">Cargando...</div>
                ) : (invoices as any[]).length === 0 ? (
                  <div className="p-8 text-center text-muted-foreground">No hay comprobantes en el período seleccionado</div>
                ) : (
                  <div className="relative isolate overflow-x-auto" data-testid="billing-invoices-scroll">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted text-xs text-muted-foreground">
                          <th className="px-3 py-2 text-left">Tipo / N°</th>
                          <th className="px-3 py-2 text-left">Origen</th>
                          <th className="px-3 py-2 text-left">Fecha</th>
                          <th className="px-3 py-2 text-left">Cliente</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-left">CAE</th>
                          <th scope="col" className="sticky right-0 z-20 bg-inherit px-3 py-2 text-left">Estado / Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {(invoices as any[]).map((f: any) => {
                          const tl = TIPO_LABELS[f.tipo_comprobante] ?? { nombre: f.tipo_comprobante, color: "bg-gray-100 text-gray-700" };
                          return (
                            <tr key={f.id} className={`bg-card hover:bg-muted ${f.estado === "anulada" ? "opacity-50" : ""}`} data-testid={`row-invoice-${f.id}`}>
                              <td className="px-3 py-2">
                                <div className="flex flex-col gap-0.5">
                                  <Badge variant="outline" className={`text-xs w-fit px-1.5 ${tl.color}`}>{tl.nombre}</Badge>
                                  <span className="text-xs font-mono">{padNum(f.punto_venta, 4)}-{padNum(f.numero, 8)}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2">
                                {f.group_id ? (
                                  <div className="flex flex-col gap-0.5">
                                    <Badge variant="outline" className="text-[10px] px-1.5 w-fit bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300">
                                      Grupo
                                    </Badge>
                                    <span className="text-xs font-medium max-w-[180px] truncate" title={f.group_name || f.group_code}>
                                      {f.group_name || f.group_code || f.group_id}
                                      {f.group_name && f.group_code ? ` (${f.group_code})` : ""}
                                    </span>
                                  </div>
                                ) : f.area_name ? (
                                  <Badge variant="outline" className={`text-[10px] px-1.5 ${AREA_LABELS[f.area_name]?.color || "bg-gray-100 text-gray-700"}`}>
                                    {AREA_LABELS[f.area_name]?.label || f.area_name}
                                  </Badge>
                                ) : <span className="text-xs text-muted-foreground">—</span>}
                              </td>
                              <td className="px-3 py-2 text-xs whitespace-nowrap">
                                <div><span className="text-muted-foreground">Fiscal:</span> {fDate(f.fecha_emision)}</div>
                                <div><span className="text-muted-foreground">Creado:</span> {formatInvoiceCreatedTime(f.created_at)}</div>
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-medium text-xs truncate max-w-[160px]">{f.cliente_razon_social}</div>
                                <div className="text-xs text-muted-foreground">{f.cliente_cuit || f.cliente_dni || f.cliente_condicion_iva}</div>
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="font-semibold">${fPeso(f.monto_total)}</div>
                                {f.cash_forma_pago && <div className="text-xs text-muted-foreground">{f.cash_forma_pago === "transferencia" ? "Transferencia" : f.cash_forma_pago === "echeq" ? "eCheq" : f.cash_forma_pago === "cheque" ? "Cheque" : f.cash_forma_pago === "efectivo" ? "Efectivo" : f.cash_forma_pago === "compensacion" ? "Compensación" : f.cash_forma_pago === "tarjeta" ? "Tarjeta" : f.cash_forma_pago === "cuenta_corriente" ? "Cta. Corriente" : f.cash_forma_pago}</div>}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-1">
                                  <span className="text-xs font-mono">{f.cae ? f.cae.substring(0, 8) + "..." : "—"}</span>
                                  {f.modo_ficticio && <Badge variant="outline" className="text-xs px-1 text-yellow-600 border-yellow-400">Ficticio</Badge>}
                                </div>
                                <div className="text-xs text-muted-foreground">Vto: {fDate(f.cae_fecha_vto)}</div>
                              </td>
                              <td className="sticky right-0 z-10 bg-inherit px-3 py-2" data-testid={`invoice-actions-${f.id}`}>
                                <div className="flex items-center gap-3">
                                <div className="min-w-0">
                                {f.non_fiscal_annulment && f.estado === "anulada" ? (
                                  <div><Badge variant="destructive" className="text-xs">Eliminado</Badge>
                                    <div className="text-xs text-muted-foreground">{f.non_fiscal_annulment.reason}</div>
                                    <div className="text-[10px] text-muted-foreground">{f.non_fiscal_annulment.actor}</div>
                                  </div>
                                ) : f.estado === "autorizacion_pendiente" ? (
                                  <div>
                                    <Badge variant="outline" className="text-xs text-amber-800 border-amber-400">{f.center_rejection_correctable ? "Rechazado por ARCA" : "Autorización ARCA pendiente"}</Badge>
                                    {getReconciliationError(f) && <div className="text-[10px] text-amber-700 dark:text-amber-300">{getReconciliationError(f)}</div>}
                                  </div>
                                ) : f.center_settlement_status === "pending" ? (
                                  <Badge variant="outline" className="text-xs text-amber-800 border-amber-400">{isCenterCreditOnly(f) ? "Registro en Cuenta Corriente pendiente" : "Registro del cobro pendiente"}</Badge>
                                ) : isInvoiceReconciliationPending(f) ? (
                                  <div>
                                    <Badge variant="outline" className="text-xs text-amber-800 border-amber-400 bg-amber-50 dark:bg-amber-950/20">
                                      <AlertTriangle className="w-3 h-3 mr-1" />Pendiente de conciliar
                                    </Badge>
                                    <div className="text-[10px] text-amber-700 dark:text-amber-300">{f.tipo_comprobante?.startsWith("NC") ? "No emitir otra NC" : f.group_id ? "Vinculación con el grupo pendiente" : f.restaurant_order_id ? "Revisión administrativa de Caja" : "Revisión de la operación pendiente"}</div>
                                    {getReconciliationError(f) && (
                                      <div className="text-[10px] text-amber-700 dark:text-amber-300">{getReconciliationError(f)}</div>
                                    )}
                                  </div>
                                ) : f.estado === "emitida" || f.estado === "parcial" ? (
                                  <Badge variant="outline" className="text-xs text-green-700 border-green-400 bg-green-50 dark:bg-green-950/20"><CheckCircle2 className="w-3 h-3 mr-1" />Emitida</Badge>
                                ) : f.estado === "registrada" ? (
                                  <Badge variant="outline" className="text-xs">Registrada (emitida afuera)</Badge>
                                ) : (
                                  <Badge variant="destructive" className="text-xs"><XCircle className="w-3 h-3 mr-1" />Anulada</Badge>
                                )}
                                {f.estado === "parcial" && <div className="text-[10px] text-amber-700 dark:text-amber-300">Saldo pendiente</div>}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {f.estado === "autorizacion_pendiente" && !f.center_rejection_correctable && f.center_settlement_area && ["FA", "FB", "FM", "FMB"].includes(f.tipo_comprobante) && (
                                    <Button variant="outline" size="sm" disabled={retryingCenterInvoiceId === f.id} onClick={() => setCenterRecoveryTarget(f)} data-testid={`btn-recover-center-${f.id}`}>Recuperar autorización</Button>
                                  )}
                                  {f.center_rejection_correctable === true && (
                                    <Button variant="outline" size="sm" disabled={retryingCenterInvoiceId === f.id} onClick={() => setCenterCorrectionTarget(f)} data-testid={`btn-correct-center-${f.id}`}>Verificar rechazo y cerrar intento</Button>
                                  )}
                                  {f.center_settlement_status === "pending" && f.estado === "emitida" && (
                                    <Button variant="outline" size="sm" disabled={retryingCenterInvoiceId === f.id} onClick={() => retryCenterSettlement(f)} data-testid={`btn-retry-center-${f.id}`}>{isCenterCreditOnly(f) ? "Registrar en Cuenta Corriente" : "Completar registro del cobro"}</Button>
                                  )}
                                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0" disabled={f.estado === "autorizacion_pendiente"} onClick={() => window.open(`/api/billing/invoices/${f.id}/pdf`, "_blank")} title="Ver / descargar comprobante" aria-label="Ver / descargar comprobante" data-testid={`btn-pdf-${f.id}`}>
                                    <Eye className="w-3.5 h-3.5" />
                                  </Button>
                                  {f.estado !== "anulada" && f.estado !== "autorizacion_pendiente" && !f.tipo_comprobante?.startsWith("NC") && !f.tipo_comprobante?.startsWith("ND") && (
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setShowEdit(f.id)} title="Editar comprobante" aria-label="Editar comprobante" data-testid={`btn-editar-${f.id}`}>
                                      <Pencil className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  {!!creditTypeForDebitNote(f.tipo_comprobante) && ["emitida", "parcial", "registrada"].includes(f.estado) && <>
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Editar Nota de Débito" aria-label="Editar Nota de Débito" data-testid={`btn-editar-${f.id}`} onClick={() => setDebitNoteAction({ id: f.id, action: "edit" })}>
                                      <Pencil className="w-3.5 h-3.5" />
                                    </Button>
                                    {f.estado !== "registrada" && <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" title="Anular Nota de Débito mediante Nota de Crédito" aria-label="Anular Nota de Débito" data-testid={`btn-annul-debit-${f.id}`} onClick={() => setDebitNoteAction({ id: f.id, action: "annul" })}>
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </Button>}
                                  </>}
                                  {f.tipo_comprobante?.startsWith("NC") && f.reserva_id && f.estado === "emitida" && !isInvoiceReconciliationPending(f) && canReviewCreditNoteAccount(f) && (
                                    <Button variant="ghost" size="sm" title="Revisar y recuperar descuento en cuenta corriente"
                                      disabled={reconcileCreditNoteMutation.isPending}
                                      onClick={() => {if(window.confirm("¿Revisar el descuento de esta NC en cuenta corriente? Solo se registrará si falta; no se emite otro comprobante.")) reconcileCreditNoteMutation.mutate(Number(f.id));}}>
                                      <RefreshCw className="w-3.5 h-3.5 mr-1"/>Revisar CC
                                    </Button>
                                  )}
                                  {f.canAnnulNonFiscal && NON_FISCAL_TIPOS_SET.has(f.tipo_comprobante) && f.estado !== "anulada" && (
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" title="Eliminar comprobante no fiscal" aria-label="Eliminar comprobante no fiscal"
                                      data-testid={`btn-annul-non-fiscal-${f.id}`} onClick={() => { setAnnulTarget(f); setAnnulReason(""); }}>
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  {(f.estado === "emitida" || f.estado === "parcial") && !!creditTypeForInvoice(f.tipo_comprobante) && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0 text-orange-600 hover:text-orange-700"
                                      onClick={() => setShowNC(f.id)}
                                      title={f.estado === "parcial" ? "Emitir otra Nota de Crédito sobre el saldo pendiente" : "Emitir Nota de Crédito"}
                                      aria-label="Emitir Nota de Crédito"
                                      data-testid={`btn-nc-${f.id}`}
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                </div>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── CONFIG TAB ───────────────────────────────────── */}
          <TabsContent value="config">
            <BillingConfigPanel config={config} />
          </TabsContent>
        </Tabs>
      </div>

      {/* Selector de reserva → PrefacturaDialog */}
      <Dialog open={showResPicker} onOpenChange={v => { if (!v) setShowResPicker(false); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Emitir comprobante — seleccioná una reserva</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <Input
              placeholder="Buscar por huésped, habitación o ID..."
              value={resPickerSearch}
              onChange={e => setResPickerSearch(e.target.value)}
              autoFocus
              data-testid="input-res-picker-search"
            />
            <div className="max-h-72 overflow-y-auto divide-y rounded-md border">
              {pickerFetching ? (
                <p className="text-sm text-muted-foreground text-center py-6">Buscando...</p>
              ) : pickerReservations.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">Sin reservas encontradas</p>
              ) : null}
              {pickerReservations.map((r: any) => {
                const name = [r.guest?.firstName, r.guest?.lastName].filter(Boolean).join(" ") || "Sin huésped";
                const room = r.room?.number || r.roomNumber || "—";
                const ci = r.checkInDate ? r.checkInDate.slice(8, 10) + "/" + r.checkInDate.slice(5, 7) : "";
                const co = r.checkOutDate ? r.checkOutDate.slice(8, 10) + "/" + r.checkOutDate.slice(5, 7) : "";
                const statusLabel: Record<string, string> = {
                  confirmed: "Confirmada", checked_in: "Check-in", checked_out: "Check-out"
                };
                return (
                  <button
                    key={r.id}
                    type="button"
                    className="w-full text-left px-3 py-2.5 hover:bg-muted/50 transition-colors"
                    onClick={() => {
                      setShowResPicker(false);
                      setPrefacturaResId(r.id);
                    }}
                    data-testid={`row-res-picker-${r.id}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-sm">{name}</span>
                        <span className="text-xs text-muted-foreground ml-2">Hab. {room}</span>
                      </div>
                      <span className="text-xs text-muted-foreground shrink-0">{ci}–{co}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">{statusLabel[r.status] || r.status} · ID {r.id}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!centerRecoveryTarget} onOpenChange={open => { if (!open && retryingCenterInvoiceId === null) setCenterRecoveryTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Recuperar autorización del intento original</DialogTitle>
            <DialogDescription>Se consultará ARCA por este mismo número. Si ya está autorizado, se recuperará su CAE; si ARCA confirma que no existe y el intento admite reintento, se completará su autorización original.</DialogDescription>
          </DialogHeader>
          {centerRecoveryTarget && <p>{centerRecoveryTarget.tipo_comprobante} {padNum(centerRecoveryTarget.punto_venta, 4)}-{padNum(centerRecoveryTarget.numero, 8)} · {centerRecoveryTarget.cliente_razon_social} · ${fPeso(centerRecoveryTarget.monto_total)}</p>}
          <p className="text-sm">Se conservarán cliente, importe y formas de pago. {centerRecoveryTarget && isCenterCreditOnly(centerRecoveryTarget) ? "Al autorizarse, se registrará la deuda en Cuenta Corriente, sin ingresar dinero en Caja." : "Al autorizarse, se completará el registro de los medios de cobro originales."}</p>
          <DialogFooter>
            <Button variant="outline" disabled={retryingCenterInvoiceId !== null} onClick={() => setCenterRecoveryTarget(null)}>Cancelar</Button>
            <Button disabled={retryingCenterInvoiceId !== null} onClick={() => retryCenterSettlement(centerRecoveryTarget, true)}>Confirmar recuperación</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!centerCorrectionTarget} onOpenChange={open => { if (!open && retryingCenterInvoiceId === null) setCenterCorrectionTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verificar rechazo y cerrar intento</DialogTitle>
            <DialogDescription>Se consultará el comprobante en ARCA. Sólo si confirma que no está autorizado y no hay movimientos vinculados se cerrará este borrador, conservando su historial. No se emitirá otra factura ni se registrarán pagos o deuda.</DialogDescription>
          </DialogHeader>
          {centerCorrectionTarget && <p>{centerCorrectionTarget.tipo_comprobante} {padNum(centerCorrectionTarget.punto_venta,4)}-{padNum(centerCorrectionTarget.numero,8)} · {centerCorrectionTarget.cliente_razon_social} · ${fPeso(centerCorrectionTarget.monto_total)}</p>}
          <p className="text-sm">Revisá el CUIT y los datos fiscales del receptor antes de volver a emitir. La numeración siguiente seguirá siendo la que indique ARCA.</p>
          <DialogFooter>
            <Button variant="outline" disabled={retryingCenterInvoiceId !== null} onClick={() => setCenterCorrectionTarget(null)}>Cancelar</Button>
            <Button disabled={retryingCenterInvoiceId !== null} onClick={() => correctCenterRejection(centerCorrectionTarget)}>Verificar en ARCA y cerrar intento</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {prefacturaResId !== null && (
        <PrefacturaDialog
          open={prefacturaResId !== null}
          onClose={() => { setPrefacturaResId(null); }}
          reservationId={prefacturaResId}
          reservation={prefacturaRes}
          mode="billing"
        />
      )}

      <Dialog open={!!annulTarget} onOpenChange={open => { if (!open && !annulNonFiscal.isPending) { setAnnulTarget(null); setAnnulReason(""); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Eliminar comprobante no fiscal</DialogTitle>
            <DialogDescription>El comprobante quedará eliminado como documento vigente y conservará su historial. El cobro se conservará; en reservas quedará disponible como anticipo. No se devolverá dinero ni se emitirá una Nota de Crédito.</DialogDescription>
          </DialogHeader>
          {annulTarget && <p className="text-sm font-medium">{TIPO_LABELS[annulTarget.tipo_comprobante]?.nombre || annulTarget.tipo_comprobante} {padNum(annulTarget.punto_venta,4)}-{padNum(annulTarget.numero,8)} · ${fPeso(annulTarget.monto_total)}</p>}
          <div className="space-y-2"><Label htmlFor="non-fiscal-annul-reason">Motivo de eliminación (obligatorio)</Label>
            <Textarea id="non-fiscal-annul-reason" value={annulReason} onChange={event=>setAnnulReason(event.target.value)} minLength={3} maxLength={500} required disabled={annulNonFiscal.isPending}
              placeholder="Ej.: comprobante duplicado o error de carga" data-testid="non-fiscal-annul-reason" />
          </div>
          <p className="text-sm text-muted-foreground">En Caja se registrarán el comprobante eliminado, el motivo y quién lo eliminó, sin alterar el efectivo. Si tiene un descuento propio de prefactura, también se retirará ese descuento.</p>
          <DialogFooter><Button variant="outline" disabled={annulNonFiscal.isPending} onClick={()=>{setAnnulTarget(null);setAnnulReason("");}}>Cancelar</Button>
            <Button variant="destructive" disabled={annulNonFiscal.isPending || annulReason.trim().length<3 || annulReason.trim().length>500} onClick={()=>annulNonFiscal.mutate()} data-testid="confirm-annul-non-fiscal">
              {annulNonFiscal.isPending ? "Eliminando…" : "Eliminar y conservar cobro"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showNC !== null && <NotaCreditoDialog invoiceId={showNC} onClose={() => setShowNC(null)} />}
      {showEdit !== null && <EditarComprobanteDialog invoiceId={showEdit} onClose={() => setShowEdit(null)} />}
      {debitNoteAction && <DebitNoteActionDialog key={`${debitNoteAction.id}-${debitNoteAction.action}`} invoiceId={debitNoteAction.id} action={debitNoteAction.action} onClose={() => setDebitNoteAction(null)} />}
    </div>
  );
}

// ─── Emitir Factura Dialog ────────────────────────────────────────────────────

type Item = {
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
  alicuotaIva: "21" | "10.5" | "exento" | "no_gravado";
  subtotalNeto: number;
  subtotal: number;
  /** Origen elegido en el catálogo del Centro de Comprobantes. */
  catalogItem?: { source: "accommodation" | "charge_type" | "restaurant" | "spa"; id: string };
  /** Descripción manual elegida explícitamente, sin vínculo con el catálogo. */
  conceptoLibre?: boolean;
  /** Tratamiento de spa_treatments elegido desde "Agregar desde catálogo" —
   * permite registrar la venta como turno vendido pendiente de agendar. */
  spaTreatmentId?: string;
  /** Presente solo si este tratamiento se compra para regalar — crea un
   * gift voucher "por prestación" vinculado a la venta, a nombre de este
   * beneficiario. Solo aplica a ítems con spaTreatmentId. */
  giftBeneficiaryName?: string;
  giftExpiresAt?: string;
};

export type EmitirFacturaInitialValues = {
  razonSocial?: string;
  cuit?: string;
  dni?: string;
  documentType?: string;
  paymentMethod?: string;
  condicionIva?: string;
  domicilio?: string;
  items?: Array<{ descripcion: string; precioUnitario: number }>;
  ccEntityType?: "guest" | "company" | "agency";
  ccEntityId?: string;
};

type RecipientProfile = {
  type: "guest" | "company" | "agency";
  id: string;
  firstName?: string;
  lastName?: string;
};

type GroupInvoiceSourcePreview = {
  id: string;
  kind?: GroupInvoiceCompositionKind;
  concept: string;
  destination: string;
  reservationCode?: string | null;
  roomNumber?: string | null;
  eligible: number;
  invoiced: number;
  available: number;
};

type GroupPaymentDestinationPreview = {
  id: string;
  concept: string;
  destination: string;
  eligible: number;
  invoiced: number;
  available: number;
};

function invoiceValidationField(key: string) {
  const fields: Record<string, { label: string; selector: string }> = {
    recipientEntity: { label: "Receptor", selector: '[data-testid="input-entity-search"]' },
    razonSocial: { label: "Nombre / Razón social", selector: '[data-testid="input-razon-social"], [data-testid="input-guest-last-name"]' },
    domicilio: { label: "Domicilio", selector: '[data-testid="input-domicilio"]' },
    dni: { label: "DNI", selector: '[data-testid="input-dni"]' },
    saveRecipient: { label: "Guardar cliente", selector: '[data-testid="save-recipient-first-name"], [data-testid="save-recipient-type"]' },
    cuit: { label: "CUIT", selector: '[data-testid="input-cuit"]' },
    condicionIva: { label: "Condición IVA", selector: '[data-testid="select-condicion-iva"]' },
    centerPayments: { label: "Cobros", selector: '[data-testid="center-amount-0"]' },
    ccEntity: { label: "Cuenta corriente", selector: '[data-testid="select-cc-entity-id"]' },
  };
  if (fields[key]) return fields[key];
  const row = /^(desc|catalog|precio|gift_beneficiary|gift_expiry)_(\d+)$/.exec(key);
  if (row) {
    const labels: Record<string, string> = { desc: "Descripción", catalog: "Concepto", precio: "Precio", gift_beneficiary: "Beneficiario", gift_expiry: "Vencimiento" };
    const target = row[1] === "precio" ? `[data-testid="item-price-${row[2]}"]`
      : row[1] === "gift_beneficiary" ? `#item-gift-beneficiary-${row[2]}`
      : row[1] === "gift_expiry" ? `#item-gift-expires-${row[2]}`
      : `[data-testid="item-description-${row[2]}"]`;
    return { label: `${labels[row[1]]} del ítem ${Number(row[2]) + 1}`, selector: target };
  }
  return { label: "Datos del comprobante", selector: "" };
}

/**
 * Renders EmitirFacturaDialog's form content either as a real modal (default,
 * unchanged behavior) or inline with no Dialog chrome, so the exact same
 * content — same handlers, same fiscal logic — can be embedded inside a host
 * page's own layout (the unified Centro de Comprobantes). Only the wrapper
 * changes; nothing about what is inside `children` is touched.
 */
function FacturaFormShell({ embedded, open, onOpenChange, title, children, contentRef }: {
  embedded?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  children: React.ReactNode;
  contentRef?: React.Ref<HTMLDivElement>;
}) {
  if (embedded) {
    return (
      <div ref={contentRef} className="space-y-4" data-testid="emitir-factura-embedded">
        <h2 className="text-lg font-semibold leading-none tracking-tight">{title}</h2>
        {children}
      </div>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent ref={contentRef} className="max-w-6xl w-[95vw] max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function EmitirFacturaDialog({ open, onClose, onBackToSource, config, initialValues, onSuccess: receiptSuccess, allowedTipos, cashArea, showPaymentMethod, allowCuentaCorriente = true, requiresEmission, paymentId, reservationId, reservationAdvancePreview, spaAccountId, groupId, groupPaymentId, groupPaymentGroupId, groupPaymentDraft, groupInvoiceSources, groupPaymentDestinations, groupFolioContext, lockCondicionIva, hideAddItems, lockItems, billingEntityType, billingEntityId, recipientProfile, compactMode, skipReview, operationKey, embedded, requireLinkedRecipient = false }: {
  open: boolean;
  onClose: () => void;
  /** Return a compact group confirmation to its originating payment draft. */
  onBackToSource?: () => void;
  config: any;
  initialValues?: EmitirFacturaInitialValues;
  onSuccess?: (invoiceData?: any) => void;
  allowedTipos?: Array<string>;
  cashArea?: string;
  /** Show the payment method without registering another cash movement. */
  showPaymentMethod?: boolean;
  allowCuentaCorriente?: boolean;
  requiresEmission?: boolean;
  paymentId?: string;
  /** Reservation owner required for a payment-linked fiscal claim. */
  reservationId?: string;
  /** Verified original receipt and shared room/group fiscal sources. */
  reservationAdvancePreview?: { amount: number; method: string; sourceChargeAmounts: Record<string, number>; sources: Array<{id: string; label: string; amount: number}> };
  /** SPA folio that must be closed and linked after invoice emission. */
  spaAccountId?: string;
  /** When set, the emitted invoice will be automatically linked to the group folio (for invoices emitted from the Resumen del Grupo without a payment) */
  groupId?: string;
  /** Parent receipt for a group payment; unlike paymentId it works even when no room allocation exists. */
  groupPaymentId?: string;
  /** Group owning groupPaymentId. */
  groupPaymentGroupId?: string;
  /** Uncommitted group collection. It is persisted only after ARCA confirms the invoice. */
  groupPaymentDraft?: { endpoint: string; body: Record<string, any> };
  /** Server snapshot shown before group emission and used for partial projections. */
  groupInvoiceSources?: GroupInvoiceSourcePreview[];
  /** Parent collection destinations, independently auditable from service concepts. */
  groupPaymentDestinations?: GroupPaymentDestinationPreview[];
  groupFolioContext?: {
    billingTarget: "guest";
    nationality?: string;
    nationalityCode?: string;
    hasAccommodation: boolean;
  };
  /** When true, the condición IVA field is read-only (pre-set from entity) */
  lockCondicionIva?: boolean;
  /** When true, the "Agregar ítem" button and extra item rows are hidden */
  hideAddItems?: boolean;
  /** When true, the pre-filled item cannot be modified or removed. */
  lockItems?: boolean;
  /** Pre-set billing entity — its address will be updated if the user changes domicilio */
  billingEntityType?: "guest" | "company" | "agency";
  /** ID of the pre-set billing entity */
  billingEntityId?: string;
  /** Reservation profile whose fiscal data was pre-filled. */
  recipientProfile?: RecipientProfile;
  /**
   * When true, skip the form screen and open directly on the confirmation/summary panel.
   * Use when all data is already pre-filled via initialValues (e.g. from a groups payment dialog).
   * The user can still click "← Editar" to expand the full form.
   */
  compactMode?: boolean;
  /** Emit directly after validation instead of showing a redundant review step. */
  skipReview?: boolean;
  /** Explicit identity for a mounted dialog that can switch between operations. */
  operationKey?: string;
  /**
   * When true, render the form content inline (no <Dialog>/<DialogContent> chrome)
   * so it can be embedded directly inside a host page's own layout — e.g. the
   * unified Centro de Comprobantes. Same content, same handlers, same fiscal
   * logic as the modal version; only the outer wrapper changes. The three
   * secondary confirmation dialogs (showCloseWarning/showRecipientChangeWarning/
   * showEntityChangeWarning) and the duplicate-amount AlertDialog still render
   * as real overlays in both modes.
   */
  embedded?: boolean;
  /** Centro de Comprobantes: receptor explícito, catálogo y cobros conciliados. */
  requireLinkedRecipient?: boolean;
}) {
  const spaDelivery = useSpaReceiptDelivery(spaAccountId || "");
  const deliverSpa = cashArea === "spa" && !!spaAccountId;
  const onSuccess = (invoice?: any) => {
    if (deliverSpa && invoice?.id) void spaDelivery.complete(String(invoice.id));
    receiptSuccess?.(invoice);
  };
  const { toast } = useToast();
  const tipos = allowedTipos && allowedTipos.length > 0 ? allowedTipos : ["FA", "FB"];
  const centerAttemptRef = useRef<{ request: string; operationId: string } | null>(null);
  const [tipo, setTipo] = useState<string>(tipos.includes("FB") ? "FB" : tipos[0]);
  const [cashFormaPago, setCashFormaPago] = useState("efectivo");
  const [centerPaymentRows, setCenterPaymentRows] = useState([{ id: 1, method: "efectivo", amount: "" }]);
  const [ccEntityType, setCcEntityType] = useState<"guest" | "company" | "agency">("company");
  const [ccEntityId, setCcEntityId] = useState("");
  const [razonSocial, setRazonSocial] = useState("");
  const [cuit, setCuit] = useState("");
  const [dni, setDni] = useState("");
  const [guestFirstName, setGuestFirstName] = useState("");
  const [guestLastName, setGuestLastName] = useState("");
  const [condicionIva, setCondicionIva] = useState("Consumidor Final");
  const [domicilio, setDomicilio] = useState("");
  const [items, setItems] = useState<Item[]>([newItem()]);
  const [catalogPickerOpen, setCatalogPickerOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogArea, setCatalogArea] = useState<CatalogArea>(() => defaultCatalogArea(cashArea));
  useEffect(() => { setCatalogArea(defaultCatalogArea(cashArea)); }, [cashArea]);
  // Buscador de catálogo propio de cada renglón — a diferencia del botón único
  // "Agregar desde catálogo" (que agrega o completa la primera fila vacía), deja
  // buscar y cambiar el concepto de una fila puntual sin tener que quitarla y
  // volver a agregarla desde arriba.
  const [rowCatalogPickerOpen, setRowCatalogPickerOpen] = useState<number | null>(null);
  const [rowCatalogSearch, setRowCatalogSearch] = useState("");
  const [retencionTipo, setRetencionTipo] = useState<"iibb" | "ganancias">("iibb");
  const [retencionMonto, setRetencionMonto] = useState("");
  // Track the billing entity so we can update its address if the user edits domicilio
  const [selectedEntityInfo, setSelectedEntityInfo] = useState<{ type: "guest" | "company" | "agency"; id: string } | null>(null);
  const [manualConsumerFinal, setManualConsumerFinal] = useState(false);
  const [occasionalRecipient, setOccasionalRecipient] = useState(false);
  const [saveOccasional, setSaveOccasional] = useState(false);
  const [saveRecipientType, setSaveRecipientType] = useState<"company" | "guest">("company");
  const [saveFirstName, setSaveFirstName] = useState("");
  const [saveLastName, setSaveLastName] = useState("");
  const occasionalSave: OccasionalRecipientSave | undefined = !saveOccasional ? undefined
    : saveRecipientType === "company" ? { type: "company" } : { type: "guest", firstName: saveFirstName, lastName: saveLastName };

  const originalDomicilioRef = useRef<string>("");
  const [puntoVentaNum, setPuntoVentaNum] = useState("");
  const [entitySearch, setEntitySearch] = useState("");
  const [showEntityDropdown, setShowEntityDropdown] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const invoiceFormRef = useRef<HTMLDivElement>(null);
  const validationSummaryRef = useRef<HTMLDivElement>(null);
  const [validationFocus, setValidationFocus] = useState<{ key: string; attempt: number } | null>(null);
  function focusInvalidField(key: string) {
    const selector = invoiceValidationField(key).selector;
    const field = selector ? invoiceFormRef.current?.querySelector<HTMLElement>(selector) : null;
    const target = field || validationSummaryRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }
  useEffect(() => {
    if (validationFocus) focusInvalidField(validationFocus.key);
  }, [validationFocus]);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showDuplicateAmountConfirm, setShowDuplicateAmountConfirm] = useState(false);
  const [duplicateAmountWarnings, setDuplicateAmountWarnings] = useState<string[]>([]);
  const [duplicateAmountAcknowledged, setDuplicateAmountAcknowledged] = useState(false);
  const [showCloseWarning, setShowCloseWarning] = useState(false);
  const [showRecipientChangeWarning, setShowRecipientChangeWarning] = useState(false);
  const [pendingEntity, setPendingEntity] = useState<any>(null);
  const [showEntityChangeWarning, setShowEntityChangeWarning] = useState(false);
  const [emitted, setEmitted] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const [groupRecoveryReady, setGroupRecoveryReady] = useState(false);
  const [linkRetrying, setLinkRetrying] = useState(false);
  const [emittedInvoiceData, setEmittedInvoiceData] = useState<any>(null);
  const originalRecipientRef = useRef<Record<string, string>>({});
  const saveRecipientOnEmitRef = useRef(false);
  const initializedOperationRef = useRef<string | null>(null);
  const pvAutoSelectedForRef = useRef<string | null>(null);
  const { data: posConfigsData = [] } = useQuery<any[]>({ queryKey: ["/api/pos-configs"] });
  const homologFiscal=config?.arcaAmbiente==='homologacion' && ['FA','FB','FC','FM','FMB'].includes(tipo);
  const invoicePointOptions=homologFiscal?billingPointOptions(config,posConfigsData):posConfigsData.filter((p:any)=>p.activo&&p.tipo==='electronico');
  const effectivePuntoVentaNum=homologFiscal?String(invoicePointOptions[0]?.numero??''):puntoVentaNum;

  const { data: companies = [] } = useQuery<any[]>({ queryKey: ["/api/companies"] });
  const { data: agencies = [] } = useQuery<any[]>({ queryKey: ["/api/agencies"] });
  const { data: guestMatches = [] } = useQuery<any[]>({
    queryKey: ["/api/guests/search", entitySearch.trim()],
    queryFn: async () => {
      const response = await fetch(`/api/guests/search?q=${encodeURIComponent(entitySearch.trim())}`, { credentials: "include" });
      if (!response.ok) throw new Error("No se pudo buscar en Huéspedes");
      return response.json();
    },
    // El buscador ofrece huésped en las tres formas de este diálogo (label dice
    // "Buscar empresa, agencia o huésped"), no solo en Centro de Comprobantes.
    enabled: open && entitySearch.trim().length >= 2,
    select: data => data.filter(isSelectableGuest),
  });

  // Keep every source available; the selected operating area only sets the
  // initial catalog filter. Browsing another area never changes cashArea.
  const { data: chargeTypesData = [] } = useQuery<ChargeType[]>({
    queryKey: ["/api/charge-types"], enabled: open,
  });
  const { data: menuItemsData = [] } = useQuery<any[]>({
    queryKey: ["/api/restaurant/menu/items"],
    enabled: open,
  });
  const { data: spaTreatmentsData = [] } = useQuery<any[]>({
    queryKey: ["/api/spa/treatments"],
    enabled: open,
  });
  // Los platos tienen un artículo espejo en Inventario; los tratamientos y el
  // alojamiento no tienen SKU propio. Consultar sólo el código, sin convertir
  // artículos de stock en nuevos conceptos facturables.
  const { data: inventoryCatalogData = [] } = useQuery<any[]>({
    queryKey: ["/api/inventory/items"],
    enabled: open,
  });
  const skuByInventoryId = new Map(inventoryCatalogData.map((item: any) => [String(item.id), String(item.sku || "")]));
  type CatalogItem = SaleCatalogOption;
  const compareCatalogNames = (a: CatalogItem, b: CatalogItem) => (a.label || a.descripcion).localeCompare(b.label || b.descripcion, "es", { sensitivity: "base", numeric: true });
  const catalogGroups: SaleCatalogGroup[] = [
    { label: "Alojamiento", area: "recepcion" as const, options: [{ id: "alojamiento", source: "accommodation" as const, descripcion: "Alojamiento en Hotel Maran", precioUnitario: 0 }] },
    {
      label: "Cargos de habitación", area: "recepcion" as const,
      options: chargeTypesData.filter(preset => preset.active !== false)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.label.localeCompare(b.label, "es", { sensitivity: "base", numeric: true }))
        .map(preset => ({ id: preset.id, source: "charge_type" as const, label: preset.label, descripcion: preset.description,
          precioUnitario: preset.allowPriceEdit ? 0 : Number(preset.defaultAmount) || 0, variable: preset.allowPriceEdit, referencePrice: Number(preset.defaultAmount) || 0 })),
    },
    {
      label: "Restaurant (Café Justo)", area: "restaurant" as const,
      options: menuItemsData.filter((m: any) => m.isAvailable !== "false" && m.isActive !== "false")
        .map((m: any) => ({ id: m.id, source: "restaurant" as const, descripcion: m.name, precioUnitario: parseFloat(m.price) || 0,
          codigo: skuByInventoryId.get(String(m.inventoryItemId)) || undefined })).sort(compareCatalogNames),
    },
    {
      label: "Spa", area: "spa" as const,
      options: spaTreatmentsData.filter((t: any) => t.isActive !== "false")
        .map((t: any) => ({ id: t.id, source: "spa" as const, descripcion: t.name, precioUnitario: parseFloat(t.price) || 0, spaTreatmentId: t.id })).sort(compareCatalogNames),
    },
  ].filter(group => group.options.length > 0);
  const catalogOptions: CatalogItem[] = catalogGroups.flatMap(group => group.options);

  const entityResults: any[] = entitySearch.length >= 2
    ? [
        ...companies.map((c: any) => ({ ...c, _type: "Empresa" })),
        ...agencies.map((a: any) => ({ ...a, _type: "Agencia" })),
      ].filter((e: any) => {
        const name = (e.razonSocial || e.nombreFantasia || "").toLowerCase();
        const cuitVal = (e.cuilCuit || "").replace(/-/g, "");
        return name.includes(entitySearch.toLowerCase()) || cuitVal.includes(entitySearch.replace(/-/g, ""));
      }).slice(0, 8).concat(guestMatches.filter((g: any) => g.active !== false).map((g: any) => ({
        ...g, _type: "Huésped", razonSocial: `${g.firstName || ""} ${g.lastName || ""}`.trim(),
        condicionIva: g.vatCondition, domicilio: g.direccion, dni: g.documentNumber,
      })))
    : [];

  const dialogOperationKey = JSON.stringify({
    operationKey: operationKey ?? null,
    paymentId: paymentId ?? null,
    reservationId: reservationId ?? null,
    spaAccountId: spaAccountId ?? null,
    groupId: groupId ?? null,
    groupPaymentId: groupPaymentId ?? null,
    groupPaymentGroupId: groupPaymentGroupId ?? null,
    groupPaymentDraft: groupPaymentDraft ?? null,
    initialValues: initialValues ?? null,
    billingEntityType: billingEntityType ?? null,
    billingEntityId: billingEntityId ?? null,
    recipientProfile: recipientProfile ?? null,
    compactMode: !!compactMode,
    allowedTipos: allowedTipos ?? null,
  });

  useEffect(() => {
    if (!open) {
      if (initializedOperationRef.current !== null) resetForm();
      initializedOperationRef.current = null;
      return;
    }
    if (initializedOperationRef.current === dialogOperationKey) return;

    // A mounted dialog can be reused by another payment. Reset first so omitted
    // fields never inherit values, review flags or emitted/link state from the
    // previous operation. The stable signature also avoids wiping user edits
    // merely because the parent recreated initialValues on a normal render.
    initializedOperationRef.current = dialogOperationKey;
    resetForm();
    if (initialValues) {
      if (initialValues.razonSocial !== undefined) setRazonSocial(initialValues.razonSocial);
      if (initialValues.cuit !== undefined) setCuit(initialValues.cuit);
      if (initialValues.dni !== undefined) setDni(initialValues.dni);
      if (initialValues.paymentMethod) setCashFormaPago(initialValues.paymentMethod);
      if (initialValues.ccEntityType) setCcEntityType(initialValues.ccEntityType);
      if (initialValues.ccEntityId) setCcEntityId(initialValues.ccEntityId);
      setGuestFirstName(recipientProfile?.firstName || "");
      setGuestLastName(recipientProfile?.lastName || "");
      const initDom = initialValues.domicilio ?? "";
      if (initialValues.domicilio !== undefined) setDomicilio(initDom);
      originalDomicilioRef.current = initDom;
      originalRecipientRef.current = {
        razonSocial: initialValues.razonSocial || "",
        cuit: initialValues.cuit || "",
        dni: initialValues.dni || "",
        condicionIva: initialValues.condicionIva || "Consumidor Final",
        domicilio: initDom,
        firstName: recipientProfile?.firstName || "",
        lastName: recipientProfile?.lastName || "",
      };
      if (initialValues.condicionIva !== undefined) setCondicionIva(initialValues.condicionIva);
      // Auto-select comprobante type based on cuit + condición IVA
      if (initialValues.cuit) {
        const iva = initialValues.condicionIva || "";
        const preferido = (iva === "Responsable Inscripto") ? "FA" : "FB";
        setTipo(tipos.includes(preferido) ? preferido : tipos.includes("FA") ? "FA" : tipos[0]);
      } else {
        setTipo(tipos.includes("FB") ? "FB" : tipos[0]);
      }
      if (initialValues.items && initialValues.items.length > 0) {
        setItems(initialValues.items.map(it => {
          const base = it.precioUnitario;
          const neto = Number((base / 1.21).toFixed(2));
          return { descripcion: it.descripcion, cantidad: 1, precioUnitario: base, alicuotaIva: "21" as const, subtotalNeto: neto, subtotal: base };
        }));
      }
      // compactMode: jump straight to the confirm/summary screen — all data is pre-filled.
      // The user can still click "← Editar" to expand the full form if needed.
      if (compactMode) {
        setShowConfirm(true);
      }
    }
    // Set entity info from props if provided (e.g. from grupos module).
    if (billingEntityType && billingEntityId) {
      setSelectedEntityInfo({ type: billingEntityType, id: billingEntityId });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dialogOperationKey]);

  // Pre-select the Punto de Venta for the operation's área (e.g. Recepción)
  // when there's exactly one active electronic PV configured for it, instead
  // of always leaving it on the generic "PV por defecto" placeholder. Waits
  // for posConfigsData to load and never overrides a value already set
  // (auto or manual) for this same operation.
  useEffect(() => {
    if (!open || !cashArea || homologFiscal) return;
    if (pvAutoSelectedForRef.current === dialogOperationKey) return;
    if (posConfigsData.length === 0) return; // wait for the PV list to load, retry next render
    // Decide once per operation — resetForm() above always clears
    // puntoVentaNum first, so this never fights a value it hasn't set itself;
    // reading puntoVentaNum here would race that same-commit reset.
    pvAutoSelectedForRef.current = dialogOperationKey;
    const pvArea = CASH_AREA_TO_PV_AREA[cashArea] ?? cashArea;
    const matches = posConfigsData.filter((p: any) => p.activo && p.tipo === "electronico" && p.area === pvArea);
    if (matches.length > 0) {
      // Varios hoteles tienen más de un PV activo para la misma área (uno
      // "principal" y otros para casos puntuales, p. ej. Factura T). Ante
      // esa ambigüedad, siempre se elige el mismo de forma predecible: el de
      // menor número, en vez de dejarlo sin elegir.
      const preferred = [...matches].sort((a: any, b: any) => Number(a.numero) - Number(b.numero))[0];
      setPuntoVentaNum(String(preferred.numero));
    }
  }, [open, cashArea, posConfigsData, dialogOperationKey, homologFiscal]);

  function applyEntity(entity: any) {
    const rs = entity.razonSocial || entity.nombreFantasia || "";
    const cuitVal = entity.cuilCuit || "";
    // Si la ficha no tiene una condición IVA reconocible, no la adivinamos
    // (antes se asumía "Responsable Inscripto" con CUIT o "Consumidor Final"
    // sin él, en silencio) — se deja sin elegir y validateForm() bloquea el
    // envío hasta que alguien la complete a mano.
    const normalizedCond = normalizeCondicionIvaLabel(entity.condicionIva);
    const condVal = normalizedCond ?? "";
    const domVal = entity.domicilio || entity.direccion || "";
    setRazonSocial(rs);
    setCuit(cuitVal);
    setDni(entity.dni || "");
    setCondicionIva(condVal);
    const nextDom = domVal || "";
    setDomicilio(nextDom);
    originalDomicilioRef.current = nextDom;
    // Track the entity so we can update its address if domicilio is edited
    const eType: "guest" | "company" | "agency" = entity._type === "Huésped" ? "guest" : entity._type === "Agencia" ? "agency" : "company";
    setSelectedEntityInfo({ type: eType, id: entity.id });
    setManualConsumerFinal(false); setOccasionalRecipient(false); setSaveOccasional(false);
    if (isFacturaARecipient(condVal) || ["Monotributista", "Exento"].includes(condVal)) {
      // Responsable Inscripto may only receive FA/MiPyme A (never FB),
      // regardless of whether CUIT is present yet — a missing CUIT surfaces
      // as a validation error on submit instead of silently switching to an
      // invalid comprobante for this condición.
      const auto = isFacturaARecipient(condVal)
        ? (tipos.includes("FA") ? "FA" : tipos.includes("FM") ? "FM" : "FA")
        : (tipos.includes("FB") ? "FB" : tipos.includes("FMB") ? "FMB" : "FB");
      const nextTipo = tipos.includes(auto) ? auto : tipos.includes("FB") ? "FB" : tipos[0];
      setTipo(nextTipo);
      recalcForTipo(nextTipo, tipo);
    }
    setEntitySearch("");
    setShowEntityDropdown(false);
    setFieldErrors(normalizedCond ? {} : { condicionIva: "Esta ficha no tiene condición IVA cargada — seleccioná la correcta antes de emitir." });
  }

  function selectEntity(entity: any) {
    const entityType = entity._type === "Huésped" ? "guest" : entity._type === "Agencia" ? "agency" : "company";
    const isChangingAssociatedRecipient = !!recipientProfile
      && recipientProfile.type !== "guest"
      && (recipientProfile.type !== entityType || recipientProfile.id !== entity.id);
    if (isChangingAssociatedRecipient) {
      setPendingEntity(entity);
      setShowEntityChangeWarning(true);
      return;
    }
    applyEntity(entity);
  }

  function validateForm(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (requireLinkedRecipient && !selectedEntityInfo && !occasionalRecipient && !(manualConsumerFinal && (tipo === "FB" || tipo === "FMB"))) {
      errs.recipientEntity = "Seleccioná una ficha de Empresa, Agencia o Huésped, o elegí Cliente ocasional para ingresar sus datos sin crear una ficha. Para Factura B también podés usar Consumidor Final.";
    }
    if (requireLinkedRecipient && occasionalRecipient) {
      const error = occasionalRecipientError({ razonSocial, cuit, dni, condicionIva, domicilio }, occasionalSave);
      if (error) errs[error.field] = error.message;
    }
    if (!razonSocial.trim()) errs.razonSocial = "Requerido";
    if (tipo === "FA") {
      const cuitClean = cuit.replace(/-/g, "");
      if (!cuitClean) errs.cuit = "Requerido para Factura A";
      else if (!/^\d{11}$/.test(cuitClean)) errs.cuit = "Debe tener 11 dígitos (ej: 20123456789)";
    }
    if (!condicionIva.trim()) {
      errs.condicionIva = "Esta ficha no tiene condición IVA cargada — seleccioná la correcta antes de emitir.";
    } else if ((tipo === "FA" || tipo === "FM") && !isFacturaARecipient(condicionIva)) {
      errs.condicionIva = "Factura A/MiPyme A requiere condición Responsable Inscripto";
    } else if ((tipo === "FB" || tipo === "FMB") && isFacturaARecipient(condicionIva)) {
      errs.condicionIva = "Factura B no corresponde a receptores Responsable Inscripto";
    }
    items.forEach((it, i) => {
      if (!it.descripcion.trim()) errs[`desc_${i}`] = "Descripción requerida";
      if (requireLinkedRecipient && !it.catalogItem && !it.conceptoLibre) errs[`catalog_${i}`] = "Elegí un concepto del catálogo o usá Concepto libre antes de revisar.";
      if (it.precioUnitario === 0) errs[`precio_${i}`] = "Precio debe ser distinto de 0";
      if (it.giftBeneficiaryName !== undefined && !it.giftBeneficiaryName.trim()) {
        errs[`gift_beneficiary_${i}`] = "Nombre del beneficiario requerido";
      }
      if (it.giftBeneficiaryName !== undefined && giftVoucherExpiryError(it.giftExpiresAt)) {
        errs[`gift_expiry_${i}`] = giftVoucherExpiryError(it.giftExpiresAt)!;
      }
    });
    if (requireLinkedRecipient) {
      const methods = centerPaymentRows.map(row => row.method);
      const retention = Number(retencionMonto || 0);
      const defaultAmount = centerPaymentRows.length === 1 ? Math.max(0, totalPreview - retention) : 0;
      const amounts = centerPaymentRows.map(row => Number(row.amount || defaultAmount));
      const total = amounts.reduce((sum, amount) => sum + Math.round(amount * 100), Math.round(retention * 100));
      if (new Set(methods).size !== methods.length || (retencionMonto !== "" && (!/^\d+(?:\.\d{1,2})?$/.test(retencionMonto) || retention < 0)) || amounts.some((amount, idx) => !Number.isFinite(amount) || amount <= 0 || !/^\d+(?:\.\d{1,2})?$/.test(centerPaymentRows[idx].amount || defaultAmount.toFixed(2)))) {
        errs.centerPayments = "Ingresá un importe positivo, con dos decimales como máximo, para cada medio sin repetirlo.";
      } else if (total !== Math.round(totalPreview * 100)) {
        errs.centerPayments = "La suma de cobros y retenciones debe coincidir con el total del comprobante.";
      } else if (methods.includes("cuenta_corriente") && !selectedEntityInfo) {
        errs.centerPayments = "Cuenta Corriente requiere un huésped, empresa o agencia elegido como receptor.";
      }
    }
    if (!requireLinkedRecipient && cashFormaPago === "cuenta_corriente" && (!ccEntityId || !["guest", "company", "agency"].includes(ccEntityType))) {
      errs.ccEntity = `Seleccione ${ccEntityType === "company" ? "una empresa" : ccEntityType === "agency" ? "una agencia" : "un huésped"}`;
    }
    return errs;
  }

  function newItem(): Item {
    return { descripcion: "", cantidad: 1, precioUnitario: 0, alicuotaIva: (tipo === "FC" || tipo === "FT") ? "no_gravado" : "21", subtotalNeto: 0, subtotal: 0 };
  }

  function addFreeItem() {
    const emptyIdx = items.findIndex(it => !it.descripcion.trim() && it.precioUnitario === 0);
    setItems(prev => {
      const item = { ...newItem(), conceptoLibre: true };
      return emptyIdx < 0 ? [...prev, item] : prev.map((it, i) => i === emptyIdx ? item : it);
    });
    if (emptyIdx >= 0) setFieldErrors(p => ({ ...p, [`catalog_${emptyIdx}`]: "" }));
  }

  function changeItemMode(idx: number, free: boolean) {
    // Un concepto manual no debe conservar vínculos de venta ni de regalo SPA.
    setItems(prev => prev.map((item, i) => i === idx ? {
      ...item, conceptoLibre: free, descripcion: free ? item.descripcion : "",
      catalogItem: undefined, spaTreatmentId: undefined,
      giftBeneficiaryName: undefined, giftExpiresAt: undefined,
    } : item));
    setFieldErrors(p => ({ ...p, [`catalog_${idx}`]: "", [`desc_${idx}`]: "", [`gift_beneficiary_${idx}`]: "", [`gift_expiry_${idx}`]: "" }));
    if (!free) setRowCatalogPickerOpen(idx);
  }

  function recalcForTipo(nextTipo: string, prevTipo?: string) {
    setItems(prev => prev.map(item => {
      // Si el ítem venía de Factura C, la alícuota fue forzada a "no_gravado" automáticamente;
      // al salir de FC hay que restaurar una alícuota real (21%) para que no quede "huérfano".
      const esNoGravadoViejo = (prevTipo === "FC" || prevTipo === "FT") && (nextTipo !== "FC" && nextTipo !== "FT");
      const alicuota = esNoGravadoViejo && item.alicuotaIva === "no_gravado" ? "21" : item.alicuotaIva;
      const base = item.cantidad * item.precioUnitario;
      if (nextTipo === "FC" || nextTipo === "FT") {
        return { ...item, alicuotaIva: "no_gravado" as const, subtotalNeto: base, subtotal: base };
      }
      // FA, FB, FM: el precio ingresado ya incluye IVA → extraer el neto dividiendo
      if (alicuota === "21") return { ...item, alicuotaIva: alicuota, subtotalNeto: Number((base / 1.21).toFixed(2)), subtotal: base };
      if (alicuota === "10.5") return { ...item, alicuotaIva: alicuota, subtotalNeto: Number((base / 1.105).toFixed(2)), subtotal: base };
      // exento / no_gravado: el monto ingresado es el total
      return { ...item, alicuotaIva: alicuota, subtotalNeto: base, subtotal: base };
    }));
  }

  // Shared by updateItem (one field at a time) and addCatalogItem (a whole
  // item at once) so both stay in sync with the same FA/FC/FB rounding rules.
  function computeItemTotals(item: Item): Item {
    const base = item.cantidad * item.precioUnitario;
    const fa = tipo === "FA";
    const fc = tipo === "FC";
    const next = { ...item };
    if (fc) {
      // Factura C no discrimina IVA: el importe ingresado es el total final.
      next.alicuotaIva = "no_gravado";
      next.subtotalNeto = base; next.subtotal = base;
    } else if (!fa) {
      if (next.alicuotaIva === "21") { next.subtotalNeto = Number((base / 1.21).toFixed(2)); next.subtotal = base; }
      else if (next.alicuotaIva === "10.5") { next.subtotalNeto = Number((base / 1.105).toFixed(2)); next.subtotal = base; }
      else { next.subtotalNeto = base; next.subtotal = base; }
    } else {
      // FA: el precio ingresado ya incluye IVA → extraer el neto dividiendo (igual que FB)
      if (next.alicuotaIva === "21") { next.subtotalNeto = Number((base / 1.21).toFixed(2)); next.subtotal = base; }
      else if (next.alicuotaIva === "10.5") { next.subtotalNeto = Number((base / 1.105).toFixed(2)); next.subtotal = base; }
      else { next.subtotalNeto = base; next.subtotal = base; }
    }
    return next;
  }

  function updateItem(idx: number, field: keyof Item, value: any) {
    setItems(prev => {
      const updated = [...prev];
      updated[idx] = computeItemTotals({ ...updated[idx], [field]: value });
      return updated;
    });
  }

  // Elegir un ítem del catálogo (alojamiento, cargos de habitación, carta o SPA) rellena la primera fila vacía en vez de siempre agregar una
  // nueva — así el renglón inicial en blanco no queda huérfano cuando el usuario
  // elige del catálogo sin haber tocado nada todavía.
  function addCatalogItem(option: CatalogItem) {
    const { descripcion, precioUnitario, spaTreatmentId, source, id } = option;
    const built = computeItemTotals({
      descripcion, cantidad: 1, precioUnitario, spaTreatmentId,
      catalogItem: { source, id },
      alicuotaIva: (tipo === "FC" || tipo === "FT") ? "no_gravado" : "21",
      subtotalNeto: 0, subtotal: 0,
    });
    setItems(prev => {
      const emptyIdx = prev.findIndex(it => !it.descripcion.trim() && it.precioUnitario === 0);
      if (emptyIdx >= 0) {
        const updated = [...prev];
        updated[emptyIdx] = built;
        return updated;
      }
      return [...prev, built];
    });
  }

  // Elegir (o cambiar) el concepto de UN renglón puntual desde su propio buscador
  // inline — a diferencia de addCatalogItem (botón único arriba de la lista, que
  // siempre completa la primera fila vacía), esto reemplaza exactamente la fila
  // en la que se hizo clic, sin importar si ya tenía otro concepto cargado.
  function selectCatalogItemForRow(idx: number, option: CatalogItem) {
    const { descripcion, precioUnitario, spaTreatmentId, source, id } = option;
    const built = computeItemTotals({
      descripcion, cantidad: 1, precioUnitario, spaTreatmentId,
      catalogItem: { source, id },
      alicuotaIva: (tipo === "FC" || tipo === "FT") ? "no_gravado" : "21",
      subtotalNeto: 0, subtotal: 0,
    });
    setItems(prev => prev.map((it, i) => i === idx ? built : it));
    if (fieldErrors[`catalog_${idx}`]) setFieldErrors(p => ({ ...p, [`catalog_${idx}`]: "" }));
  }

  function removeItem(idx: number) { setItems(prev => prev.length === 1 ? [newItem()] : prev.filter((_, i) => i !== idx)); }

  // Mirrors calcularMontos() in server/billing/invoiceService.ts: accumulate the
  // *gross* per-bucket amounts first, then round once at the aggregate level.
  // Rounding each item's neto/IVA individually before summing (the previous
  // approach) can drift the displayed total by a cent from the authoritative
  // gross sum the backend actually invoices.
  const brutos = items.reduce((acc, it) => {
    const bruto = round2(it.subtotal);
    if (it.alicuotaIva === "21") acc.bruto21 += bruto;
    else if (it.alicuotaIva === "10.5") acc.bruto105 += bruto;
    else if (it.alicuotaIva === "exento") acc.exento += bruto;
    else if (it.alicuotaIva === "no_gravado") acc.ng += bruto;
    return acc;
  }, { bruto21: 0, bruto105: 0, exento: 0, ng: 0 });
  const neto21 = round2(brutos.bruto21 / 1.21);
  const neto105 = round2(brutos.bruto105 / 1.105);
  const preview = {
    neto: round2(neto21 + neto105),
    iva21: round2(brutos.bruto21 - neto21),
    iva105: round2(brutos.bruto105 - neto105),
    exento: round2(brutos.exento),
    ng: round2(brutos.ng),
  };
  const totalPreview = round2(brutos.bruto21 + brutos.bruto105 + brutos.exento + brutos.ng);
  const groupSettlementPreview = groupPaymentDraft ? (() => {
    const priorAdvancesApplied = Math.min(
      totalPreview,
      Math.max(0, Number(groupPaymentDraft.body.settlementBreakdown?.appliedAdvances || 0)),
    );
    // This is the collection that will be persisted with the group payment.
    // It is deliberately separate from the gross fiscal document amount.
    const newCollection = (groupPaymentDraft.body.paymentRows || []).reduce(
      (sum: number, row: any) => sum + Number(row.amount || 0) + Number(row.retention?.monto || 0),
      0,
    );
    return {
      grossFiscalDocument: totalPreview,
      priorAdvancesApplied,
      newCollection: round2(newCollection),
      totalSettled: round2(priorAdvancesApplied + newCollection),
    };
  })() : null;

  const finalizedGroupPaymentBody = (invoice: any) => {
    if (!groupPaymentDraft) return {};
    const finalItems = Array.isArray(invoice.items) ? invoice.items : items;
    const concepts = finalItems
      .map((item: any) => ({
        description: String(item.descripcion || item.description || "").trim(),
        amount: Number(item.subtotal ?? (Number(item.precioUnitario || 0) * Number(item.cantidad || 1))),
      }))
      .filter((item: any) => item.description && item.amount > 0);
    const originalConceptTotal = (groupPaymentDraft.body.concepts || [])
      .reduce((sum: number, concept: any) => sum + Number(concept.amount || 0), 0);
    const finalConceptTotal = concepts.reduce((sum: number, concept: any) => sum + concept.amount, 0);
    const delta = round2(finalConceptTotal - originalConceptTotal);
    const originalGross = (groupPaymentDraft.body.paymentRows || [])
      .reduce((sum: number, row: any) => sum + Number(row.amount || 0) + Number(row.retention?.monto || 0), 0);
    const paymentRows = redistributeNonRetentionRows(groupPaymentDraft.body.paymentRows || [], round2(originalGross + delta));
    const newCollection = paymentRows
      .reduce((sum: number, row: any) => sum + Number(row.amount || 0) + Number(row.retention?.monto || 0), 0);
    return {
      ...groupPaymentDraft.body,
      concepts,
      paymentRows,
      settlementBreakdown: {
        documentTotal: finalConceptTotal,
        appliedAdvances: Number(groupPaymentDraft.body.settlementBreakdown?.appliedAdvances || 0),
        newCollection: round2(newCollection),
      },
    };
  };

  const advanceRecovery = useRegisteredAdvanceInvoiceRecovery(open, reservationId, paymentId);
  const recoveredAdvanceRef = useRef<string | null>(null);
  useEffect(() => {
    const invoice = advanceRecovery.linkedInvoice;
    if (!open || !invoice || advanceRecovery.busy || initializedOperationRef.current !== dialogOperationKey) return;
    const key = `${dialogOperationKey}:${invoice.id}`;
    if (recoveredAdvanceRef.current === key) return;
    recoveredAdvanceRef.current = key;
    queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
    queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
    toast({ title: "Factura recuperada", description: "Se vinculó el comprobante existente al anticipo, sin volver a emitir ni cobrar." });
    onSuccess?.(invoice);
    onClose(); resetForm();
  }, [advanceRecovery.linkedInvoice, advanceRecovery.busy, open, dialogOperationKey]);

  const mutation = useMutation({
    mutationFn: (body: any) => apiRequest("POST", "/api/billing/invoices", body),
    onMutate: () => dialogOperationKey,
    onSuccess: async (res: any, _body, scope) => {
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
      if (_body.saveOccasionalRecipient) {
        queryClient.invalidateQueries({ queryKey: ["/api/companies"] });
        queryClient.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith("/api/guests") });
      }
      if (scope !== initializedOperationRef.current) return;
      queryClient.invalidateQueries({ queryKey: ["/api/account-movements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/billing/group-cash-information/pending"] });
      const groupCashInformationError = groupId && data.cashMovementError;
      const esNoFiscal = NON_FISCAL_TIPOS_SET.has(data.tipo_comprobante);
      toast({
        title: groupCashInformationError
          ? "Factura emitida; registro informativo de Caja pendiente"
          : esNoFiscal ? "Comprobante emitido" : "Factura emitida",
        description: groupCashInformationError
          ? `${data.cashMovementError}. No vuelvas a emitir la factura; el comprobante fiscal ya existe.`
          : esNoFiscal
          ? `${TIPO_LABELS[data.tipo_comprobante]?.nombre ?? data.tipo_comprobante} ${padNum(data.punto_venta, 4)}-${padNum(data.numero, 8)}`
          : `${data.tipo_comprobante} ${padNum(data.punto_venta, 4)}-${padNum(data.numero, 8)} — CAE: ${data.cae}`,
        variant: groupCashInformationError ? "destructive" : "default",
      });
      setEmitted(true);
      if (!deliverSpa) setTimeout(() => window.open(`/api/billing/invoices/${data.id}/pdf`, "_blank"), 200);
      if (requireLinkedRecipient && data.cashMovementError) {
        setEmittedInvoiceData(data);
        setLinkError(true);
        toast({ title: "Factura emitida; cobro pendiente", description: data.cashMovementError, variant: "destructive" });
        return;
      }

      // Persist only changes the operator explicitly confirmed. This keeps the
      // reservation's guest/company/agency profile aligned with the receipt.
      if (saveRecipientOnEmitRef.current && recipientProfile) {
        // Usar la ficha realmente elegida (selectedEntityInfo), no la de apertura
        // del diálogo (recipientProfile): si el operador buscó y cambió a otra
        // empresa/agencia/huésped, hay que guardar en ESA ficha, no en la original.
        const target = selectedEntityInfo || { type: recipientProfile.type, id: recipientProfile.id };
        try {
          if (target.type === "guest") {
            await apiRequest("PATCH", `/api/guests/${target.id}`, {
              firstName: guestFirstName.trim(),
              lastName: guestLastName.trim(),
              documentNumber: dni.trim(),
              cuilCuit: cuit.trim(),
              vatCondition: condicionIva,
              direccion: domicilio.trim(),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/reservations"] });
          } else {
            const endpoint = target.type === "company"
              ? `/api/companies/${target.id}`
              : `/api/agencies/${target.id}`;
            await apiRequest("PATCH", endpoint, {
              razonSocial: razonSocial.trim(),
              cuilCuit: cuit.trim(),
              condicionIva,
              domicilio: domicilio.trim(),
            });
            queryClient.invalidateQueries({ queryKey: [target.type === "company" ? "/api/companies" : "/api/agencies"] });
          }
        } catch {
          toast({ title: "Factura emitida", description: "No se pudieron actualizar los datos de la ficha.", variant: "destructive" });
        } finally {
          saveRecipientOnEmitRef.current = false;
        }
      }

      // Automatically link the emitted invoice to the payment if paymentId was provided
      if (paymentId) {
        setEmittedInvoiceData(data);
        setLinkPending(true);
        try {
          const linkRes = await apiRequest("PATCH", `/api/payments/${paymentId}/invoice`, { invoiceData: data });
          setLinkPending(false);
          if (linkRes.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
            onSuccess?.(data);
            onClose(); resetForm();
          } else {
            // Link failed — persist the flag so the payment can be found and re-linked later
            setLinkError(true);
            try { await apiRequest("PATCH", `/api/payments/${paymentId}/invoice-link-failed`, { invoiceData: data }); } catch {}
            queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
          }
        } catch {
          // Network error — persist the flag so the payment can be found and re-linked later
          setLinkPending(false);
          setLinkError(true);
          try { await apiRequest("PATCH", `/api/payments/${paymentId}/invoice-link-failed`, { invoiceData: data }); } catch {}
          queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
        }
      } else if (spaAccountId) {
        setEmittedInvoiceData(data);
        setLinkPending(true);
        try {
          const linkRes = await apiRequest("POST", `/api/spa/accounts/${spaAccountId}/link-invoice`, {
            invoiceId: data.id,
          });
          setLinkPending(false);
          if (linkRes.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/spa/accounts"] });
            queryClient.invalidateQueries({ queryKey: ["/api/spa/appointments"] });
            onSuccess?.(data);
            onClose(); resetForm();
          } else {
            spaDelivery.closeUnused();
            setLinkError(true);
          }
        } catch {
          setLinkPending(false);
          spaDelivery.closeUnused();
          setLinkError(true);
        }
      } else if (groupPaymentDraft && groupPaymentGroupId) {
        setEmittedInvoiceData(data);
        setLinkPending(true);
        try {
          const linkRes = await apiRequest("POST", groupPaymentDraft.endpoint, {
            ...finalizedGroupPaymentBody(data),
            invoiceData: data,
          });
          setLinkPending(false);
          if (linkRes.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "master-folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "invoice-snapshot"] });
            queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] });
            onSuccess?.(data);
            onClose(); resetForm();
          } else {
            setLinkError(true);
            await refreshGroupDraftRecovery();
          }
        } catch {
          setLinkPending(false);
          setLinkError(true);
          await refreshGroupDraftRecovery();
        }
      } else if (groupPaymentId && groupPaymentGroupId) {
        setEmittedInvoiceData(data);
        setLinkPending(true);
        try {
          const linkRes = await apiRequest(
            "PATCH",
            `/api/groups/${groupPaymentGroupId}/payments/${groupPaymentId}/invoice`,
            { invoiceData: data }
          );
          setLinkPending(false);
          if (linkRes.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "master-folio"] });
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "invoice-snapshot"] });
            queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] });
            onSuccess?.(data);
            onClose(); resetForm();
          } else {
            setLinkError(true);
          }
        } catch {
          setLinkPending(false);
          setLinkError(true);
        }
      } else if (groupId) {
        // Link the invoice directly to the group folio (emitted from Resumen sin pago)
        // Uses the same durable pattern as paymentId: dialog stays open on failure, operator can retry
        setEmittedInvoiceData(data);
        setLinkPending(true);
        try {
          const linkRes = await apiRequest("POST", `/api/groups/${groupId}/direct-invoice`, { invoiceData: data });
          setLinkPending(false);
          if (linkRes.ok) {
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "direct-invoices"] });
            queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "invoice-snapshot"] });
            onSuccess?.(data);
            onClose(); resetForm();
          } else {
            setLinkError(true);
          }
        } catch {
          setLinkPending(false);
          setLinkError(true);
        }
      } else {
        onSuccess?.(data);
        onClose(); resetForm();
      }
    },
    onError: async (e: any, _body, scope) => {
      spaDelivery.closeUnused();
      if (scope !== initializedOperationRef.current) return;
      toast({ title: "Error", description: parseApiError(e), variant: "destructive" });
      if (paymentId && reservationId) advanceRecovery.refresh();
      if (requireLinkedRecipient) await queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
    },
  });

  function resetForm() {
    setCatalogArea(defaultCatalogArea(cashArea)); setCatalogPickerOpen(false); setRowCatalogPickerOpen(null);
    setCatalogSearch(""); setRowCatalogSearch("");
    centerAttemptRef.current = null;
    // Respect a caller-restricted tipo list (e.g. the Centro de Comprobantes
    // locking a single tipo already chosen in its selector) instead of always
    // forcing FB — FB may not even be an allowed option, which left the
    // Select with a tipo value that matched no SelectItem (blank dropdown).
    setTipo(tipos.includes("FB") ? "FB" : tipos[0]); setRazonSocial(""); setCuit(""); setDni("");
    setGuestFirstName(""); setGuestLastName("");
    setCondicionIva("Consumidor Final"); setDomicilio(""); setItems([newItem()]);
    setPuntoVentaNum(""); setCashFormaPago("efectivo"); setCenterPaymentRows([{ id: 1, method: "efectivo", amount: "" }]); setCcEntityType("company"); setCcEntityId("");
    setEntitySearch(""); setShowEntityDropdown(false); setFieldErrors({}); setValidationFocus(null);
    setShowConfirm(false); setShowCloseWarning(false); setEmitted(false);
    setShowRecipientChangeWarning(false); setPendingEntity(null); setShowEntityChangeWarning(false);
    setLinkPending(false); setLinkError(false); setLinkRetrying(false); setEmittedInvoiceData(null);
    setGroupRecoveryReady(false);
    setSelectedEntityInfo(null); originalDomicilioRef.current = "";
    setManualConsumerFinal(false); setOccasionalRecipient(false); setSaveOccasional(false);
    setSaveRecipientType("company"); setSaveFirstName(""); setSaveLastName("");
    setShowDuplicateAmountConfirm(false); setDuplicateAmountWarnings([]); setDuplicateAmountAcknowledged(false);
    setRetencionTipo("iibb"); setRetencionMonto("");
  }

  const isFA = tipo === "FA" || tipo === "FM";
  const isFC = tipo === "FC" || tipo === "FT";
  const isNonFiscal = NON_FISCAL_TIPOS_SET.has(tipo);
  const ambiente: AmbienteMode = config?.arcaAmbiente ?? "ficticio";
  const faNeedsCuit = isFA && !cuit.replace(/-/g, ""); // FA/FM requires a CUIT before proceeding

  async function refreshGroupDraftRecovery() {
    if (!groupPaymentGroupId) return;
    setGroupRecoveryReady(false);
    await queryClient.invalidateQueries({
      queryKey: ["/api/groups", groupPaymentGroupId, "pending-fiscal-collections"],
    });
    setGroupRecoveryReady(true);
  }

  function handleClose() {
    if (linkPending || (linkError && (!groupPaymentDraft || !groupRecoveryReady))) {
      // The fiscal emission is complete, but the idempotent link request is
      // still running. Non-group flows have no durable recovery handoff, so
      // keep them open until retry succeeds.
      return;
    }
    if (requiresEmission && !emitted) {
      setShowCloseWarning(true);
    } else {
      onClose(); resetForm();
    }
  }

  async function handleRetryLink() {
    if (!emittedInvoiceData || (!paymentId && !spaAccountId && !groupId && !(groupPaymentId && groupPaymentGroupId) && !(groupPaymentDraft && groupPaymentGroupId))) return;
    if (deliverSpa) spaDelivery.begin();
    setLinkRetrying(true);
    try {
      if (paymentId) {
        const linkRes = await apiRequest("PATCH", `/api/payments/${paymentId}/invoice`, { invoiceData: emittedInvoiceData });
        if (linkRes.ok) {
          queryClient.invalidateQueries({ queryKey: ["/api/payments"] });
          toast({ title: "Vínculo exitoso", description: "La factura quedó vinculada al pago." });
          onSuccess?.(emittedInvoiceData);
          onClose(); resetForm();
        } else {
          toast({ title: "Reintento fallido", description: "No se pudo vincular la factura. Intente nuevamente.", variant: "destructive" });
        }
      } else if (spaAccountId) {
        const linkRes = await apiRequest("POST", `/api/spa/accounts/${spaAccountId}/link-invoice`, {
          invoiceId: emittedInvoiceData.id,
        });
        if (linkRes.ok) {
          queryClient.invalidateQueries({ queryKey: ["/api/spa/accounts"] });
          queryClient.invalidateQueries({ queryKey: ["/api/spa/appointments"] });
          toast({ title: "Vínculo exitoso", description: "La factura quedó vinculada al folio SPA." });
          onSuccess?.(emittedInvoiceData);
          onClose(); resetForm();
        } else {
          toast({ title: "Reintento fallido", description: "No se pudo vincular la factura al folio SPA.", variant: "destructive" });
        }
      } else if (groupPaymentDraft && groupPaymentGroupId) {
        const linkRes = await apiRequest("POST", groupPaymentDraft.endpoint, {
          ...finalizedGroupPaymentBody(emittedInvoiceData),
          invoiceData: emittedInvoiceData,
        });
        if (linkRes.ok) {
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "master-folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "invoice-snapshot"] });
          queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] });
          toast({ title: "Vínculo exitoso", description: "La factura y el cobro grupal quedaron confirmados." });
          onSuccess?.(emittedInvoiceData);
          onClose(); resetForm();
        } else {
          toast({ title: "Reintento fallido", description: "No se pudo confirmar el cobro. Caja no fue modificada.", variant: "destructive" });
          await refreshGroupDraftRecovery();
        }
      } else if (groupPaymentId && groupPaymentGroupId) {
        const linkRes = await apiRequest(
          "PATCH",
          `/api/groups/${groupPaymentGroupId}/payments/${groupPaymentId}/invoice`,
          { invoiceData: emittedInvoiceData }
        );
        if (linkRes.ok) {
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "master-folio"] });
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupPaymentGroupId, "invoice-snapshot"] });
          toast({ title: "Vínculo exitoso", description: "La factura quedó vinculada al cobro grupal." });
          onSuccess?.(emittedInvoiceData);
          onClose(); resetForm();
        } else {
          toast({ title: "Reintento fallido", description: "No se pudo vincular la factura. Intente nuevamente.", variant: "destructive" });
        }
      } else if (groupId) {
        const linkRes = await apiRequest("POST", `/api/groups/${groupId}/direct-invoice`, { invoiceData: emittedInvoiceData });
        if (linkRes.ok) {
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "direct-invoices"] });
          queryClient.invalidateQueries({ queryKey: ["/api/groups", groupId, "invoice-snapshot"] });
          toast({ title: "Vínculo exitoso", description: "La factura quedó vinculada al folio del grupo." });
          onSuccess?.(emittedInvoiceData);
          onClose(); resetForm();
        } else {
          toast({ title: "Reintento fallido", description: "No se pudo vincular la factura. Intente nuevamente.", variant: "destructive" });
        }
      }
    } catch {
      toast({ title: "Reintento fallido", description: "Error de red. Intente nuevamente.", variant: "destructive" });
      if (groupPaymentDraft && groupPaymentGroupId) await refreshGroupDraftRecovery();
    } finally {
      spaDelivery.closeUnused();
      setLinkRetrying(false);
    }
  }

  function recipientHasChanges() {
    if (!recipientProfile) return false;
    const original = originalRecipientRef.current;
    return original.razonSocial !== razonSocial
      || original.cuit !== cuit
      || original.dni !== dni
      || original.condicionIva !== condicionIva
      || original.domicilio !== domicilio
      || (recipientProfile.type === "guest"
        && (original.firstName !== guestFirstName || original.lastName !== guestLastName));
  }

  /**
   * Flags group sources/destinations where the amount about to be invoiced
   * matches (or nearly matches) an amount already invoiced for the same
   * concept. The backend still hard-blocks any amount beyond what's
   * available; this is an extra sanity check for the case where an operator
   * accidentally re-selects a concept that was already billed and the
   * repeated amount would otherwise still fit within the available balance.
   */
  function computeGroupDuplicateWarnings(): string[] {
    const resolvedGroupId = groupId || groupPaymentGroupId;
    if (!resolvedGroupId) return [];
    const total = grossItemsTotal(items);
    if (total <= 0) return [];
    const warnings: string[] = [];
    const nearlyEquals = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.01);
    if (groupPaymentId) {
      const destination = (groupPaymentDestinations || []).find(d => d.id === groupPaymentId);
      if (destination && destination.invoiced > 0 && nearlyEquals(total, destination.invoiced)) {
        warnings.push(`"${destination.destination}" ya tiene $${fPeso(destination.invoiced)} facturado y este comprobante es por $${fPeso(total)}, un importe igual o muy cercano.`);
      }
    } else {
      const allocation = allocateGroupInvoiceSources(groupInvoiceSources || [], total);
      for (const [sourceId, amount] of Object.entries(allocation)) {
        const source = (groupInvoiceSources || []).find(s => s.id === sourceId);
        if (source && source.invoiced > 0 && nearlyEquals(amount, source.invoiced)) {
          warnings.push(`"${source.destination} · ${source.concept}" ya tiene $${fPeso(source.invoiced)} facturado y este comprobante agregaría $${fPeso(amount)}, un importe igual o muy cercano.`);
        }
      }
    }
    return warnings;
  }

  function continueAfterValidation(saveRecipientProfile = false) {
    if (skipReview) handleConfirmEmit(saveRecipientProfile);
    else setShowConfirm(true);
  }

  function handleSubmit() {
    if (advanceRecovery.blocksEmission) return;
    const errs = validateForm();
    setFieldErrors(errs);
    const firstError = Object.keys(errs)[0];
    if (firstError) {
      setValidationFocus(previous => ({ key: firstError, attempt: (previous?.attempt || 0) + 1 }));
      return;
    }
    setValidationFocus(null);
    if (recipientHasChanges()) {
      setShowRecipientChangeWarning(true);
      return;
    }
    continueAfterValidation();
  }

  function handleConfirmEmit(saveRecipientProfile = false) {
    if (advanceRecovery.blocksEmission) return;
    const resolvedGroupId = groupId || groupPaymentGroupId;
    const finalizedPaymentBody = groupPaymentDraft ? finalizedGroupPaymentBody({ items }) : null;
    if (groupPaymentDraft) {
      const originalConceptTotal = (groupPaymentDraft.body.concepts || [])
        .reduce((sum: number, concept: any) => sum + Number(concept.amount || 0), 0);
      const originalGross = (groupPaymentDraft.body.paymentRows || [])
        .reduce((sum: number, row: any) => sum + Number(row.amount || 0) + Number(row.retention?.monto || 0), 0);
      const retentionTotal = (groupPaymentDraft.body.paymentRows || [])
        .reduce((sum: number, row: any) => sum + Number(row.retention?.monto || 0), 0);
      const targetGross = round2(originalGross + grossItemsTotal(items) - originalConceptTotal);
      if (targetGross <= retentionTotal || targetGross <= 0) {
        toast({
          title: "Revisá el desglose del cobro",
          description: "El nuevo total no deja un importe positivo para los medios de cobro elegidos. Ajustá las retenciones o el comprobante antes de emitir.",
          variant: "destructive",
        });
        return;
      }
    }
    setShowConfirm(false);
    saveRecipientOnEmitRef.current = saveRecipientProfile;
    const groupSourceAmounts = resolvedGroupId
      ? allocateGroupInvoiceSources(groupInvoiceSources || [], grossItemsTotal(items))
      : undefined;
    const centerRetention = Number(retencionMonto || 0);
    const centerPaymentDetail = requireLinkedRecipient ? [
      ...centerPaymentRows.map(row => ({ method: row.method, amount: Number(row.amount || (totalPreview - centerRetention).toFixed(2)) })),
      ...(centerRetention > 0 ? [{ method: retencionTipo === "iibb" ? "retencion_iibb" : "retencion_ganancias", amount: centerRetention }] : []),
    ] : [];
    const requestBody = {
      tipoComprobante: tipo,
      cliente: { razonSocial, cuit: cuit || undefined, dni: dni || undefined, condicionIva, domicilio: domicilio || undefined },
      ...(requireLinkedRecipient ? { recipientMode: "centro_comprobantes", recipientConsumerFinal: manualConsumerFinal } : {}),
      ...(requireLinkedRecipient && selectedEntityInfo ? { recipientEntity: selectedEntityInfo } : {}),
      ...(requireLinkedRecipient && occasionalRecipient ? { recipientOccasional: true, ...(occasionalSave ? { saveOccasionalRecipient: occasionalSave } : {}) } : {}),
      items,
      ...(paymentId ? { paymentId } : {}),
      ...(reservationId ? { reservaId: reservationId } : {}),
      ...(reservationAdvancePreview ? { sourceChargeIds: Object.keys(reservationAdvancePreview.sourceChargeAmounts), sourceChargeAmounts: reservationAdvancePreview.sourceChargeAmounts } : {}),
      puntoVenta: effectivePuntoVentaNum ? parseInt(effectivePuntoVentaNum) : undefined,
      ...(resolvedGroupId ? {
        groupId: resolvedGroupId,
        ...(groupPaymentId ? { groupPaymentId } : {}),
        ...(groupPaymentDraft && finalizedPaymentBody ? {
          groupPaymentIntent: { ...groupPaymentDraft, body: finalizedPaymentBody },
        } : {}),
        sourceChargeIds: Object.keys(groupSourceAmounts || {}),
        sourceChargeAmounts: groupSourceAmounts,
        ...(groupFolioContext ? { folioContext: groupFolioContext } : {}),
      } : {}),
      ...(spaAccountId ? { spaAccountId } : {}),
      ...((cashArea || showPaymentMethod || cashFormaPago === "cuenta_corriente")
        ? {
            ...(cashArea ? { cashArea } : {}),
            cashFormaPago: requireLinkedRecipient ? (centerPaymentDetail.length === 1 ? centerPaymentDetail[0].method : "pago_dividido") : cashFormaPago,
              ...(cashArea ? {
              cashLabel: `${TIPO_LABELS[tipo]?.nombre ?? tipo} — ${razonSocial}${
                parseFloat(retencionMonto) > 0
                  ? ` — Ret. ${retencionTipo === "iibb" ? "IIBB" : "Ganancias"} $${fPeso(retencionMonto)}`
                  : ""
              }`,
            } : {}),
              ...(!requireLinkedRecipient && cashFormaPago === "cuenta_corriente" ? { ccEntityType, ccEntityId } : {}),
              ...(requireLinkedRecipient ? { cashFormaPagoDetalle: centerPaymentDetail } : {}),
               // An existing reservation advance has already been collected.
               // Its invoice must describe that payment in full, not collect
               // it again. The server requires detail summing to the invoice.
               ...(!requireLinkedRecipient && reservationId && paymentId
                 ? { cashFormaPagoDetalle: [{ method: cashFormaPago, amount: grossItemsTotal(items) }] }
                 : !requireLinkedRecipient && parseFloat(retencionMonto) > 0
                   ? { cashFormaPagoDetalle: [{ method: retencionTipo === "iibb" ? "retencion_iibb" : "retencion_ganancias", amount: parseFloat(retencionMonto) }] }
                   : {}),
          }
        : {}),
    };
    if (requireLinkedRecipient && !NON_FISCAL_TIPOS_SET.has(tipo)) {
      const request = JSON.stringify(requestBody);
      if (centerAttemptRef.current && centerAttemptRef.current.request !== request) {
        toast({ title: "Hay un intento anterior", description: "Revisá su autorización en Facturación antes de modificar la operación. El reintento conserva los datos originales.", variant: "destructive" });
        return;
      }
      centerAttemptRef.current ||= { request, operationId: crypto.randomUUID() };
      if (deliverSpa) spaDelivery.begin();
      mutation.mutate({ ...requestBody, operationId: centerAttemptRef.current.operationId });
    } else {
      if (deliverSpa) spaDelivery.begin();
      mutation.mutate(requestBody);
    }
  }

  const groupCompositionPreview = (() => {
    const resolvedGroupId = groupId || groupPaymentGroupId;
    if (!resolvedGroupId || !groupInvoiceSources?.length) return null;
    return buildGroupInvoiceComposition(
      groupInvoiceSources.map((source) => ({
        ...source,
        kind: source.kind
          ?? (source.id.startsWith("group-charge:")
            ? "group_charge"
            : source.id.endsWith(":accommodation")
              ? "accommodation"
              : "room_charge"),
      })),
      allocateGroupInvoiceSources(groupInvoiceSources, grossItemsTotal(items)),
    );
  })();

  return (
    <>
    <FacturaFormShell
      contentRef={invoiceFormRef}
      embedded={embedded}
      open={open}
      onOpenChange={o => { if (!o) handleClose(); }}
      title={linkPending ? ((groupId || groupPaymentGroupId) ? "Vinculando factura al folio del grupo…" : "Vinculando factura al pago…") : linkError ? "Factura emitida — vínculo pendiente" : showConfirm ? "Revisar y confirmar" : "Emitir comprobante"}
    >
        <RegisteredAdvanceInvoiceStatus recovery={advanceRecovery} />

        {linkPending ? (
          <div className="space-y-4 py-2">
            {/* Invoice emitted — link request in progress */}
            <div className="bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800 rounded-lg p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-green-600 mt-0.5 shrink-0" />
              <div className="text-sm">
                <p className="font-semibold text-green-800 dark:text-green-300">Factura emitida correctamente</p>
                {emittedInvoiceData && (
                  <p className="text-green-700 dark:text-green-400 text-xs mt-0.5">
                    {emittedInvoiceData.tipo_comprobante} {padNum(emittedInvoiceData.punto_venta, 4)}-{padNum(emittedInvoiceData.numero, 8)}
                    {emittedInvoiceData.cae ? ` — CAE: ${emittedInvoiceData.cae}` : ""}
                  </p>
                )}
              </div>
            </div>
            <div className="bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4 flex items-center gap-3">
              <RefreshCw className="w-5 h-5 text-blue-600 animate-spin shrink-0" />
              <div className="text-sm">
                <p className="font-semibold text-blue-800 dark:text-blue-300">{(groupId || groupPaymentGroupId) ? "Vinculando al folio del grupo…" : "Vinculando al registro de pago…"}</p>
                <p className="text-blue-700 dark:text-blue-400 text-xs mt-0.5">Por favor espere. No cierre este diálogo.</p>
              </div>
            </div>
          </div>
        ) : linkError && emittedInvoiceData && requireLinkedRecipient ? (
          <div className="space-y-3 p-3" data-testid="center-settlement-pending">
            <p className="font-semibold text-amber-700">Factura emitida; registro del cobro pendiente</p>
            <p className="text-sm">La factura {emittedInvoiceData.tipo_comprobante} {padNum(emittedInvoiceData.punto_venta, 4)}-{padNum(emittedInvoiceData.numero, 8)} ya existe. No vuelvas a emitirla. Podés reintentar el registro de Caja y Cuenta Corriente sin pedir otro CAE.</p>
            <Button disabled={linkRetrying} onClick={async () => {
              setLinkRetrying(true);
              try {
                await apiRequest("POST", `/api/billing/invoices/${emittedInvoiceData.id}/settle-center`);
                queryClient.invalidateQueries({ queryKey: ["/api/account-movements"] });
                queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] });
                toast({ title: "Cobro registrado", description: "La factura y sus movimientos ya están conciliados." });
                onClose(); resetForm();
              } catch (error: any) {
                toast({ title: "Cobro todavía pendiente", description: parseApiError(error), variant: "destructive" });
              } finally {
                setLinkRetrying(false);
              }
            }} data-testid="center-retry-settlement">{linkRetrying ? "Reintentando…" : "Reintentar registro del cobro"}</Button>
          </div>
        ) : linkError && emittedInvoiceData ? (
          <div className="space-y-4 py-2">
            {/* Success: invoice was emitted */}
            <div className="bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800 rounded-lg p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-green-600 mt-0.5 shrink-0" />
              <div className="text-sm">
                <p className="font-semibold text-green-800 dark:text-green-300">Factura emitida correctamente</p>
                <p className="text-green-700 dark:text-green-400 text-xs mt-0.5">
                  {emittedInvoiceData.tipo_comprobante} {padNum(emittedInvoiceData.punto_venta, 4)}-{padNum(emittedInvoiceData.numero, 8)}
                  {emittedInvoiceData.cae ? ` — CAE: ${emittedInvoiceData.cae}` : ""}
                </p>
              </div>
            </div>

            {/* The fiscal emission is complete even when the operational link
                needs reconciliation. Keep this state actionable, never a dead
                end and never imply that the invoice should be emitted again. */}
            <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
              <div className="text-sm flex-1">
                <p className="font-semibold text-amber-900 dark:text-amber-200">Vínculo operativo pendiente</p>
                <p className="text-amber-800 dark:text-amber-300 text-xs mt-1">La factura ya fue emitida. El vínculo con el folio quedó pendiente de conciliación; podés reintentar el vínculo o volver al grupo. No emitas otra factura.</p>
              </div>
            </div>

            <DialogFooter className="flex-col sm:flex-row gap-2">
              {groupPaymentDraft && groupRecoveryReady && (
                <Button
                  variant="outline"
                  onClick={() => { onClose(); resetForm(); }}
                  data-testid="btn-cerrar-sin-vincular"
                >
                  Volver al grupo
                </Button>
              )}
              {groupPaymentDraft && !groupRecoveryReady && (
                <span className="text-xs text-muted-foreground self-center">Actualizando recuperación pendiente…</span>
              )}
              <Button
                onClick={handleRetryLink}
                disabled={linkRetrying}
                data-testid="btn-reintentar-vinculo"
              >
                <RefreshCw className={`w-4 h-4 mr-1 ${linkRetrying ? "animate-spin" : ""}`} />
                {linkRetrying ? "Reintentando..." : "Reintentar vínculo"}
              </Button>
            </DialogFooter>
          </div>
        ) : showConfirm ? (
          <div className="space-y-4">
            {groupInvoiceSources && groupInvoiceSources.length > 0 && (
              <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-800 dark:bg-violet-950/20">
                <p className="mb-1 text-sm font-semibold text-violet-900 dark:text-violet-200">Distribución de fuentes fiscales</p>
                <p className="mb-2 text-xs text-violet-800 dark:text-violet-300">Define qué servicios respaldan el comprobante; no distribuye el cobro entre habitaciones.</p>
                <div className="max-h-40 space-y-1 overflow-y-auto text-xs">
                  {groupInvoiceSources.map((source) => (
                    <div key={source.id} className="grid grid-cols-[1fr_auto_auto_auto] gap-3">
                      <span className="truncate" title={`${source.destination} — ${source.concept}`}>{source.destination} · {source.concept}</span>
                      <span>Elegible ${fPeso(source.eligible)}</span>
                      <span>Fact. ${fPeso(source.invoiced)}</span>
                      <span className={source.available > 0 ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>Disp. ${fPeso(source.available)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {groupPaymentDestinations && groupPaymentDestinations.length > 0 && (
              <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3 dark:border-sky-800 dark:bg-sky-950/20">
                <p className="mb-1 text-sm font-semibold text-sky-900 dark:text-sky-200">Asignación operativa del cobro</p>
                <p className="mb-2 text-xs text-sky-800 dark:text-sky-300">Muestra el destino operativo registrado. No implica reparto igualitario.</p>
                <div className="space-y-1 text-xs">
                  {groupPaymentDestinations.map((destination) => (
                    <div key={destination.id} className="grid grid-cols-[1fr_auto_auto_auto] gap-3">
                      <span>{destination.destination}</span>
                      <span>Elegible ${fPeso(destination.eligible)}</span>
                      <span>Fact. ${fPeso(destination.invoiced)}</span>
                      <span className={destination.available > 0 ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>Disp. ${fPeso(destination.available)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-blue-600" />
                <span className="font-semibold text-sm">Vista previa del comprobante</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">Tipo:</span>
                <span className="font-medium text-sm">{TIPO_LABELS[tipo]?.nombre ?? tipo}</span>
                {isNonFiscal && <span className="text-xs text-amber-600">(sin CAE)</span>}
                {!isNonFiscal && <span className="text-xs text-green-700 dark:text-green-400">(fiscal ARCA)</span>}
              </div>
              <Separator />
              <div>
                <div className="font-semibold text-sm">{razonSocial}</div>
                {cuit && <div className="text-xs text-muted-foreground">CUIT: {cuit}</div>}
                {!cuit && dni && <div className="text-xs text-muted-foreground">DNI: {dni}</div>}
                <div className="text-xs text-muted-foreground">{condicionIva}</div>
                {domicilio && <div className="text-xs text-muted-foreground">{domicilio}</div>}
              </div>
              <Separator />
              {groupCompositionPreview && groupCompositionPreview.sections.length > 0 && (
                <div className="space-y-3 rounded-md border border-blue-200 bg-white/70 p-3 dark:border-blue-800 dark:bg-background/40">
                  <p className="text-xs font-semibold uppercase tracking-wide text-blue-900 dark:text-blue-200">
                    Composición del comprobante
                  </p>
                  {groupCompositionPreview.sections.map((section) => (
                    <div key={section.kind} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span>{section.label}</span>
                        <span>${fPeso(section.total)}</span>
                      </div>
                      {section.lines.map((line) => (
                        <div key={line.id} className="flex justify-between gap-3 pl-3 text-xs text-muted-foreground">
                          <span>{line.destination} · {line.concept}</span>
                          <span className="shrink-0 tabular-nums">${fPeso(line.amount)}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                  <div className="flex justify-between border-t pt-2 text-sm font-bold">
                    <span>Total del documento fiscal</span>
                    <span>${fPeso(groupCompositionPreview.total)}</span>
                  </div>
                </div>
              )}
              {occasionalRecipient && <p className="text-xs text-muted-foreground" data-testid="occasional-recipient-confirmation">Cliente ocasional · {saveOccasional ? `Guardar en ${saveRecipientType === "company" ? "Empresas y organizaciones" : "Huéspedes"} al emitir` : "Sin guardar una ficha"}</p>}
              <div className="space-y-1">
                {items.map((it, i) => (
                  <div key={i} className="flex justify-between text-sm">
                    <div><span>{it.descripcion}{it.cantidad > 1 ? ` ×${it.cantidad}` : ""}</span>
                      {it.giftBeneficiaryName !== undefined && <p className="text-xs text-muted-foreground">Regalo para {it.giftBeneficiaryName} · {it.giftExpiresAt ? `Válido hasta ${formatDisplayDate(it.giftExpiresAt)}` : "Sin vencimiento"}</p>}</div>
                    <span className="font-medium">${fPeso(it.subtotal)}</span>
                  </div>
                ))}
              </div>
              <Separator />
              {isFC ? (
                <div className="text-xs text-muted-foreground">Factura C — no discrimina IVA</div>
              ) : (
                <div className="space-y-0.5 text-xs text-muted-foreground">
                  <div className="flex justify-between"><span>Neto:</span><span>${fPeso(preview.neto)}</span></div>
                  {preview.iva21 > 0 && <div className="flex justify-between"><span>IVA 21%:</span><span>${fPeso(preview.iva21)}</span></div>}
                  {preview.iva105 > 0 && <div className="flex justify-between"><span>IVA 10.5%:</span><span>${fPeso(preview.iva105)}</span></div>}
                  {preview.exento > 0 && <div className="flex justify-between"><span>Exento:</span><span>${fPeso(preview.exento)}</span></div>}
                </div>
              )}
              <div className="flex justify-between font-bold text-sm pt-1">
                <span>TOTAL DEL DOCUMENTO FISCAL:</span><span>${fPeso(totalPreview)}</span>
              </div>
              {groupSettlementPreview && (
                <div className="space-y-1 border-t pt-2 text-sm" data-testid="group-invoice-settlement-summary">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Aplicación y cobro</p>
                  <div className="flex justify-between"><span>Total documento fiscal (bruto)</span><span className="font-medium">${fPeso(groupSettlementPreview.grossFiscalDocument)}</span></div>
                  <div className="flex justify-between text-amber-700 dark:text-amber-400"><span>Anticipos no fiscales previos aplicados (ya cobrados)</span><span>-${fPeso(groupSettlementPreview.priorAdvancesApplied)}</span></div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400"><span>Cobro de hoy</span><span>${fPeso(groupSettlementPreview.newCollection)}</span></div>
                  <div className="flex justify-between border-t pt-1 font-bold"><span>Total cubierto</span><span>${fPeso(groupSettlementPreview.totalSettled)}</span></div>
                </div>
              )}
              {(cashArea || showPaymentMethod) && (
                <div className="text-xs text-muted-foreground pt-1 border-t">
                  {requireLinkedRecipient ? <>Cobro: {centerPaymentRows.map(row => `${row.method.replaceAll("_", " ")} $${fPeso(Number(row.amount || (totalPreview - Number(retencionMonto || 0)).toFixed(2)))}`).join(" · ")}{Number(retencionMonto) > 0 ? ` · Retención $${fPeso(retencionMonto)}` : ""}</> : <>Forma de pago: {cashFormaPago === "efectivo" ? "Efectivo" : cashFormaPago === "tarjeta_credito" ? "Tarjeta Crédito" : cashFormaPago === "tarjeta_debito" ? "Tarjeta Débito" : cashFormaPago === "transferencia" ? "Transferencia" : cashFormaPago === "mercadopago" ? "MercadoPago" : cashFormaPago === "cuenta_corriente" ? "Cuenta Corriente" : cashFormaPago}</>}
                </div>
              )}
            </div>
            {!isNonFiscal && ambiente === "ficticio" && (
              <p className="text-xs text-yellow-700 dark:text-yellow-400 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />Modo ficticio — CAE simulado (no válido fiscalmente)
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => onBackToSource ? onBackToSource() : setShowConfirm(false)}
                data-testid="button-invoice-edit"
              >
                ← Editar
              </Button>
              <Button
                onClick={() => {
                  if (!duplicateAmountAcknowledged) {
                    const warnings = computeGroupDuplicateWarnings();
                    if (warnings.length > 0) {
                      setDuplicateAmountWarnings(warnings);
                      setShowDuplicateAmountConfirm(true);
                      return;
                    }
                  }
                  handleConfirmEmit(recipientHasChanges());
                }}
                disabled={mutation.isPending || advanceRecovery.blocksEmission}
                data-testid="btn-confirmar-emitir"
              >
                {mutation.isPending
                  ? "Emitiendo..."
                  : groupSettlementPreview
                    ? `Confirmar factura ${fPeso(groupSettlementPreview.grossFiscalDocument)} · cobrar hoy ${fPeso(groupSettlementPreview.newCollection)}`
                    : "Confirmar y emitir PDF"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
        <>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <div className="space-y-1">
          <Label>Tipo de comprobante</Label>
          <Select value={tipo} onValueChange={v => {
            const prevTipo = tipo; setTipo(v);
            if (v === "FA" || v === "FM") {
              // Keep a compatible recipient condition for the chosen A document.
              if (!isFacturaARecipient(condicionIva)) setCondicionIva("Responsable Inscripto");
            } else if ((v === "FB" || v === "FMB") && isFacturaARecipient(condicionIva)) {
              setCondicionIva("Consumidor Final");
            } else if (v === "FC" || v === "FT") {
              setCondicionIva("Consumidor Final");
            }
            recalcForTipo(v, prevTipo);
          }}>
            <SelectTrigger data-testid="select-tipo-factura"><SelectValue /></SelectTrigger>
            <SelectContent>
              {tipos.includes("FA") && <SelectItem value="FA">Factura A</SelectItem>}
              {tipos.includes("FB") && <SelectItem value="FB">Factura B</SelectItem>}
              {tipos.includes("FM") && <SelectItem value="FM">Factura MiPyme A</SelectItem>}
              {tipos.includes("FMB") && <SelectItem value="FMB">Factura MiPyme B</SelectItem>}
              {tipos.filter(t => NON_FISCAL_TIPOS_SET.has(t)).map(t => (
                <SelectItem key={t} value={t}>{NON_FISCAL_LABELS[t] ?? t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isNonFiscal && (
            <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
              <AlertTriangle className="w-3 h-3" />
              Comprobante interno — no es una factura fiscal (sin CAE)
            </p>
          )}
          {!isNonFiscal && ambiente === "ficticio" && (
            <p className="text-xs text-yellow-700 dark:text-yellow-400 flex items-center gap-1 mt-1">
              <AlertTriangle className="w-3 h-3" />
              Modo ficticio — se generará un CAE simulado (no válido fiscalmente)
            </p>
          )}
          {!isNonFiscal && ambiente === "homologacion" && (
            <p className="text-xs text-blue-700 dark:text-blue-400 flex items-center gap-1 mt-1">
              <FlaskConical className="w-3 h-3" />
              Homologación — CAE real de ARCA pero sin efecto fiscal (ambiente de pruebas)
            </p>
          )}
          {faNeedsCuit && (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Factura A requiere <strong>CUIT</strong>. Buscá la empresa o agencia en el buscador de abajo para autocompletar, o ingresá el CUIT manualmente.</span>
            </div>
          )}
        </div>

        {!requireLinkedRecipient && (cashArea || showPaymentMethod) && (
          <div className="space-y-1">
            <Label>Forma de pago</Label>
            <Select disabled={!!paymentId} value={cashFormaPago} onValueChange={v => { setCashFormaPago(v); if (v !== "cuenta_corriente") setCcEntityId(""); }}>
              <SelectTrigger data-testid="select-cash-forma-pago"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="efectivo">Efectivo</SelectItem>
                <SelectItem value="tarjeta_debito">Tarjeta Débito</SelectItem>
                <SelectItem value="tarjeta_credito">Tarjeta Crédito</SelectItem>
                <SelectItem value="transferencia">Transferencia</SelectItem>
                <SelectItem value="mercadopago">MercadoPago</SelectItem>
                    {allowCuentaCorriente && <SelectItem value="cuenta_corriente">Cuenta Corriente</SelectItem>}
              </SelectContent>
            </Select>
            {cashFormaPago === "cuenta_corriente" && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Select disabled={!!paymentId} value={ccEntityType} onValueChange={v => { setCcEntityType(v as "guest" | "company" | "agency"); setCcEntityId(""); }}>
                  <SelectTrigger data-testid="select-cc-entity-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="company">Empresa</SelectItem>
                    <SelectItem value="agency">Agencia</SelectItem>
                  </SelectContent>
                </Select>
                <Select disabled={!!paymentId} value={ccEntityId} onValueChange={setCcEntityId}>
                  <SelectTrigger data-testid="select-cc-entity-id"><SelectValue placeholder={ccEntityType === "company" ? "Seleccionar empresa..." : "Seleccionar agencia..."} /></SelectTrigger>
                  <SelectContent>
                    {(ccEntityType === "company" ? companies : agencies).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.razonSocial || e.nombreFantasia || e.name || e.id}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

        {invoicePointOptions.length > 0 && (
          <div className="space-y-1">
            <Label>Punto de Venta (ARCA)</Label>
            <Select value={effectivePuntoVentaNum} onValueChange={setPuntoVentaNum} disabled={homologFiscal}>
              <SelectTrigger data-testid="select-punto-venta"><SelectValue placeholder="PV por defecto (configuración)" /></SelectTrigger>
              <SelectContent>
                {invoicePointOptions.map((p: any) => (
                  <SelectItem key={p.id} value={String(p.numero)}>
                    PV {String(p.numero).padStart(4, "0")} — {p.nombre}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{homologFiscal?"Se usa el punto de pruebas configurado en Facturación. El punto de caja de la sesión se conserva.":"Si no se selecciona, se usa el PV configurado en Facturación."}</p>
          </div>
        )}
        </div>

        <Separator />

        <div className="space-y-3">
          <Label className="text-sm font-semibold">Datos del receptor</Label>

          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground flex items-center gap-1"><Search className="w-3 h-3" /> Buscar empresa, agencia o huésped para autocompletar</Label>
            <div className="relative">
              <Input
                value={entitySearch}
                onChange={e => { setEntitySearch(e.target.value); setShowEntityDropdown(true); }}
                onFocus={() => setShowEntityDropdown(true)}
                onBlur={() => setTimeout(() => setShowEntityDropdown(false), 200)}
                placeholder="Nombre, CUIT o documento..."
                className="text-sm"
                data-testid="input-entity-search"
              />
              {showEntityDropdown && entityResults.length > 0 && (
                <div className="absolute z-50 w-full bg-popover border rounded-md shadow-lg mt-1 max-h-48 overflow-y-auto">
                  {entityResults.map((e: any) => (
                    <button
                      key={`${e._type}-${e.id}`}
                      type="button"
                      className="w-full text-left px-3 py-2 text-sm hover:bg-muted cursor-pointer flex items-center justify-between"
                      onMouseDown={() => selectEntity(e)}
                    >
                      <span>
                        <span className="font-medium">{e.razonSocial || e.nombreFantasia}</span>
                        <span className="text-muted-foreground text-xs ml-2">{e._type}</span>
                      </span>
                      {(e.cuilCuit || e.dni) && <span className="text-muted-foreground text-xs">{e.cuilCuit || e.dni}</span>}
                    </button>
                  ))}
                </div>
              )}
              {showEntityDropdown && entitySearch.length >= 2 && entityResults.length === 0 && (
                <div className="absolute z-50 w-full bg-popover border rounded-md shadow-sm mt-1 px-3 py-2 text-sm text-muted-foreground">
                  Sin resultados
                </div>
              )}
            </div>
            {requireLinkedRecipient && (
              <div className="space-y-1">
                <Button type="button" variant={occasionalRecipient ? "secondary" : "outline"} size="sm" onClick={() => {
                  setOccasionalRecipient(true); setManualConsumerFinal(false); setSaveOccasional(false);
                  if (selectedEntityInfo || manualConsumerFinal) { setRazonSocial(""); setCuit(""); setDni(""); setDomicilio(""); setCondicionIva("Consumidor Final"); }
                  setSelectedEntityInfo(null); setEntitySearch(""); setShowEntityDropdown(false); setFieldErrors({});
                }} data-testid="button-cliente-ocasional">Cliente ocasional</Button>
                {(tipo === "FB" || tipo === "FMB") && (
                  <Button type="button" variant="outline" size="sm" onClick={() => {
                    setManualConsumerFinal(true); setSelectedEntityInfo(null); setOccasionalRecipient(false); setSaveOccasional(false);
                    setRazonSocial("Consumidor Final"); setCuit(""); setDni(""); setDomicilio("");
                    setCondicionIva("Consumidor Final"); setFieldErrors({});
                    setEntitySearch(""); setShowEntityDropdown(false);
                  }} data-testid="button-consumidor-final">Usar Consumidor Final</Button>
                )}
                {occasionalRecipient && <div className="space-y-2 rounded-md border p-3" data-testid="occasional-recipient-options">
                  <p className="text-xs text-muted-foreground">Ingresá los datos fiscales. Se conservarán en la factura sin crear una ficha. Para Cuenta Corriente, seleccioná una ficha guardada.</p>
                  <div className="flex items-center gap-2"><Checkbox id="save-occasional-recipient" checked={saveOccasional} onCheckedChange={value => setSaveOccasional(value === true)} data-testid="checkbox-save-occasional" /><Label htmlFor="save-occasional-recipient" className="text-sm">Guardar también como cliente</Label></div>
                  {saveOccasional && <>
                    <Label htmlFor="save-recipient-type" className="text-xs">Guardar en</Label>
                    <select id="save-recipient-type" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={saveRecipientType} onChange={e => setSaveRecipientType(e.target.value as "company" | "guest")} data-testid="save-recipient-type"><option value="company">Empresas y organizaciones</option><option value="guest">Huéspedes</option></select>
                    {saveRecipientType === "guest" && <div className="grid grid-cols-2 gap-2">
                      <Input aria-label="Nombre para guardar al huésped" placeholder="Nombre" value={saveFirstName} onChange={e => setSaveFirstName(e.target.value)} data-testid="save-recipient-first-name" />
                      <Input aria-label="Apellido para guardar al huésped" placeholder="Apellido" value={saveLastName} onChange={e => setSaveLastName(e.target.value)} data-testid="save-recipient-last-name" />
                    </div>}
                    <p className="text-xs text-muted-foreground">Se guardará al confirmar la emisión. Una ficha existente compatible se reutiliza; sus datos no se modifican.</p>
                    {fieldErrors.saveRecipient && <p className="text-xs text-red-500">{fieldErrors.saveRecipient}</p>}
                  </>}
                </div>}
                {selectedEntityInfo && <p className="text-xs text-muted-foreground" data-testid="recipient-linked">Ficha vinculada: {selectedEntityInfo.type === "guest" ? "Huésped" : selectedEntityInfo.type === "company" ? "Empresa" : "Agencia"}</p>}
                {fieldErrors.recipientEntity && <p className="text-xs text-red-500" data-testid="recipient-entity-error">{fieldErrors.recipientEntity}</p>}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1">
              <Label className="text-xs">{isFA ? "Razón Social *" : "Nombre / Razón Social *"}</Label>
              {/* El split Apellido/Nombre es solo para el modo huésped (reservations.tsx/spa.tsx).
                  Si el operador busca y elige otra ficha (empresa/agencia), selectedEntityInfo deja
                  de ser "guest" y hay que volver al campo único — si no, éste queda escondido y en
                  blanco aunque razonSocial ya tenga los datos de la ficha recién elegida. */}
              {recipientProfile?.type === "guest" && (selectedEntityInfo?.type ?? "guest") === "guest" ? (
                <div className="grid grid-cols-2 gap-2">
                  <Input value={guestLastName} onChange={e => { const value = e.target.value; setGuestLastName(value); setRazonSocial(`${value} ${guestFirstName}`.trim()); }} placeholder="Apellido" data-testid="input-guest-last-name" />
                  <Input value={guestFirstName} onChange={e => { const value = e.target.value; setGuestFirstName(value); setRazonSocial(`${guestLastName} ${value}`.trim()); }} placeholder="Nombre" data-testid="input-guest-first-name" />
                </div>
              ) : (
                <Input readOnly={requireLinkedRecipient && (!!selectedEntityInfo || manualConsumerFinal)} value={razonSocial} onChange={e => { setRazonSocial(e.target.value); if (fieldErrors.razonSocial) setFieldErrors(p => ({ ...p, razonSocial: "" })); }} placeholder="EMPRESA S.A." data-testid="input-razon-social" className={fieldErrors.razonSocial ? "border-red-500" : ""} />
              )}
              {fieldErrors.razonSocial && <p className="text-xs text-red-500">{fieldErrors.razonSocial}</p>}
            </div>
            {occasionalRecipient || isFA || condicionIva.trim().toLowerCase() === "exento" ? (
              <div className="space-y-1">
                <Label className="text-xs">{isFA ? "CUIT *" : "CUIT del receptor"}</Label>
                <Input readOnly={requireLinkedRecipient && !!selectedEntityInfo} value={cuit} onChange={e => { const d = e.target.value.replace(/\D/g, "").slice(0, 11); const f = d.length <= 2 ? d : d.length <= 10 ? `${d.slice(0,2)}-${d.slice(2)}` : `${d.slice(0,2)}-${d.slice(2,10)}-${d[10]}`; setCuit(f); if (fieldErrors.cuit) setFieldErrors(p => ({ ...p, cuit: "" })); }} placeholder="XX-XXXXXXXX-X" data-testid="input-cuit" className={fieldErrors.cuit ? "border-red-500" : ""} />
                {fieldErrors.cuit && <p className="text-xs text-red-500">{fieldErrors.cuit}</p>}
                {initialValues?.documentType && dni && <p className="text-[11px] text-muted-foreground">{initialValues.documentType}: {dni}</p>}
              </div>
            ) : (
              <div className="space-y-1"><Label className="text-xs">{initialValues?.documentType || "DNI"} (opcional)</Label><Input readOnly={requireLinkedRecipient && !!selectedEntityInfo} value={dni} onChange={e => setDni(e.target.value)} placeholder="00000000" data-testid="input-dni" /></div>
            )}
            {occasionalRecipient && <div className="space-y-1"><Label className="text-xs">DNI (opcional si informás CUIT)</Label><Input value={dni} onChange={e => setDni(e.target.value.replace(/\D/g, "").slice(0, 8))} data-testid="input-dni" placeholder="00000000" />{fieldErrors.dni && <p className="text-xs text-red-500">{fieldErrors.dni}</p>}</div>}
            <div className="space-y-1">
              <Label className="text-xs">Condición IVA</Label>
              {lockCondicionIva || (requireLinkedRecipient && !!selectedEntityInfo && !!condicionIva) ? (
                <div className="h-9 flex items-center px-3 border rounded-md bg-muted/30 text-sm text-muted-foreground">{condicionIva}</div>
              ) : (
                <Select value={condicionIva} onValueChange={v => {
                  setCondicionIva(v);
                  if (fieldErrors.condicionIva) setFieldErrors(p => ({ ...p, condicionIva: "" }));
                  // Auto-correct tipo when the new condición would make the
                  // current one invalid — same strict split as the tipo
                  // selector above, applied in the other direction.
                  const nowRiExento = isFacturaARecipient(v);
                  if (!nowRiExento && (tipo === "FA" || tipo === "FM") && (tipos.includes("FB") || tipos.includes("FMB"))) {
                    const next = tipos.includes("FB") ? "FB" : "FMB";
                    const prevTipo = tipo; setTipo(next); recalcForTipo(next, prevTipo);
                  } else if (nowRiExento && (tipo === "FB" || tipo === "FMB")) {
                    const next = tipos.includes("FA") ? "FA" : tipos.includes("FM") ? "FM" : tipo;
                    if (next !== tipo) { const prevTipo = tipo; setTipo(next); recalcForTipo(next, prevTipo); }
                  }
                }}>
                  <SelectTrigger data-testid="select-condicion-iva" className={fieldErrors.condicionIva ? "border-red-500" : ""}><SelectValue /></SelectTrigger>
                  <SelectContent>{CONDICION_IVA_OPTIONS.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {fieldErrors.condicionIva && <p className="text-xs text-red-500">{fieldErrors.condicionIva}</p>}
            </div>
            <div className="col-span-2 space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Domicilio (opcional)</Label>
                {selectedEntityInfo && domicilio.trim() && domicilio.trim() !== originalDomicilioRef.current.trim() && (
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                    Se actualizará en la ficha al emitir
                  </span>
                )}
              </div>
              <Input value={domicilio} onChange={e => setDomicilio(e.target.value)} placeholder="Calle 123, Ciudad" data-testid="input-domicilio" />
            </div>
          </div>
        </div>

        <Separator />

        {reservationAdvancePreview && <div className="rounded-md border bg-blue-50/60 dark:bg-blue-950/20 p-3 text-sm space-y-2" data-testid="group-advance-invoice-preview">
          <p>Esta distribución corresponde al anticipo registrado, no a las casillas de Prefactura. Se aplica primero al alojamiento pendiente y después a otros cargos.</p>
          <p>Se facturan ${fPeso(reservationAdvancePreview.amount)} del anticipo ya registrado. No se vuelve a cobrar.</p>
          <ul>{reservationAdvancePreview.sources.map(source => <li key={source.id}>{source.label}: ${fPeso(source.amount)}</li>)}</ul>
          <p className="text-xs text-muted-foreground">Estos importes descuentan lo pendiente de facturar en la habitación y en el grupo.</p>
        </div>}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-sm font-semibold">Ítems</Label>
            <div className="flex flex-wrap gap-2">
              {!hideAddItems && !lockItems && catalogOptions.length > 0 && (
                <Popover open={catalogPickerOpen} onOpenChange={(o) => { setCatalogPickerOpen(o); if (!o) setCatalogSearch(""); }}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" data-testid="btn-add-item-from-catalog">
                      <BookOpen className="w-3.5 h-3.5 mr-1" /> Agregar desde catálogo
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80 p-0 z-[100] pointer-events-auto" align="end">
                    <BillingCatalogPicker groups={catalogGroups} area={catalogArea} onAreaChange={setCatalogArea} search={catalogSearch} onSearchChange={setCatalogSearch} onSelect={option => {
                      addCatalogItem(option); setCatalogPickerOpen(false); setCatalogSearch("");
                    }} />
                  </PopoverContent>
                </Popover>
              )}
              {!requireLinkedRecipient && !hideAddItems && !lockItems && <Button variant="outline" size="sm" onClick={() => setItems(p => [...p, newItem()])} data-testid="btn-add-item"><Plus className="w-3.5 h-3.5 mr-1" /> Agregar ítem</Button>}
              {requireLinkedRecipient && !hideAddItems && !lockItems && <Button type="button" variant="outline" size="sm" onClick={addFreeItem} data-testid="btn-add-free-item"><Plus className="w-3.5 h-3.5 mr-1" /> Concepto libre</Button>}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">{isFC ? "Factura C: no discrimina IVA. Ingrese el precio final (el neto es igual al total)." : "Ingrese precios con IVA incluido"}</div>
          <div className="space-y-2">
            {items.map((item, idx) => (
              <div key={idx} className="border rounded-lg p-3 space-y-2" data-testid={`item-row-${idx}`}>
                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-12 sm:col-span-6 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Label className="text-xs" htmlFor={`item-description-input-${idx}`}>Descripción *</Label>
                      {requireLinkedRecipient && !lockItems && <Button type="button" variant="ghost" size="sm" className="h-auto p-0 text-xs text-primary underline" onClick={() => changeItemMode(idx, !item.conceptoLibre)} data-testid={`item-mode-${idx}`}>
                        {item.conceptoLibre ? "Elegir del catálogo" : "Usar concepto libre"}
                      </Button>}
                    </div>
                    {requireLinkedRecipient && !item.conceptoLibre && !lockItems && catalogOptions.length > 0 ? (
                      <Popover open={rowCatalogPickerOpen === idx} onOpenChange={o => { setRowCatalogPickerOpen(o ? idx : null); if (!o) setRowCatalogSearch(""); }}>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            role="combobox"
                            className={`w-full justify-between font-normal h-9 text-sm ${fieldErrors[`desc_${idx}`] || fieldErrors[`catalog_${idx}`] ? "border-red-500" : ""}`}
                            data-testid={`item-description-${idx}`}
                          >
                            <span className={`truncate ${item.descripcion ? "" : "text-muted-foreground"}`}>{item.descripcion || "Elegí un concepto del catálogo"}</span>
                            <Search className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-80 p-0 z-[100] pointer-events-auto" align="start">
                          <BillingCatalogPicker groups={catalogGroups} area={catalogArea} onAreaChange={setCatalogArea} search={rowCatalogSearch} onSearchChange={setRowCatalogSearch} rowIndex={idx} onSelect={option => {
                            selectCatalogItemForRow(idx, option); setRowCatalogPickerOpen(null); setRowCatalogSearch("");
                          }} />
                        </PopoverContent>
                      </Popover>
                    ) : (
                      <Input id={`item-description-input-${idx}`} data-testid={`item-description-${idx}`} readOnly={requireLinkedRecipient && (!item.conceptoLibre || !!lockItems)} value={item.descripcion} onChange={e => { updateItem(idx, "descripcion", e.target.value); if (fieldErrors[`desc_${idx}`]) setFieldErrors(p => ({ ...p, [`desc_${idx}`]: "" })); }} placeholder={requireLinkedRecipient ? (item.conceptoLibre ? "Escribí el concepto a facturar" : "Elegí un concepto del catálogo") : "Hospedaje habitación..."} className={fieldErrors[`desc_${idx}`] || fieldErrors[`catalog_${idx}`] ? "border-red-500" : ""} />
                    )}
                    {requireLinkedRecipient && item.conceptoLibre && <p className="text-xs text-muted-foreground">Se usa sólo en este comprobante; no se guarda en el catálogo.</p>}
                    {fieldErrors[`desc_${idx}`] && <p className="text-xs text-red-500">{fieldErrors[`desc_${idx}`]}</p>}
                    {fieldErrors[`catalog_${idx}`] && <p className="text-xs text-red-500" data-testid={`catalog-error-${idx}`}>{fieldErrors[`catalog_${idx}`]}</p>}
                  </div>
                   <div className="col-span-4 sm:col-span-2 space-y-1"><Label className="text-xs">Cant.</Label><Input data-testid={`item-quantity-${idx}`} disabled={lockItems} type="number" min="1" value={item.cantidad} onChange={e => updateItem(idx, "cantidad", parseFloat(e.target.value) || 1)} /></div>
                  <div className="col-span-4 sm:col-span-2 space-y-1">
                    <Label className="text-xs">P. Unit.</Label>
                     <Input data-testid={`item-price-${idx}`} disabled={lockItems} type="number" step="0.01" value={item.precioUnitario || ""} onChange={e => { updateItem(idx, "precioUnitario", parseFloat(e.target.value) || 0); if (fieldErrors[`precio_${idx}`]) setFieldErrors(p => ({ ...p, [`precio_${idx}`]: "" })); }} placeholder="0.00" className={fieldErrors[`precio_${idx}`] ? "border-red-500" : ""} />
                    {fieldErrors[`precio_${idx}`] && <p className="text-xs text-red-500">{fieldErrors[`precio_${idx}`]}</p>}
                  </div>
                  <div className="col-span-4 sm:col-span-2 space-y-1">
                    <Label className="text-xs">Alíc. IVA</Label>
                    {isFC ? (
                      <div className="h-9 flex items-center text-xs text-muted-foreground border rounded-md px-2 bg-muted/30">Sin IVA</div>
                    ) : (
                       <Select disabled={lockItems} value={item.alicuotaIva} onValueChange={v => updateItem(idx, "alicuotaIva", v)}>
                         <SelectTrigger className="h-9" data-testid={`item-iva-${idx}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="21">21%</SelectItem>
                          <SelectItem value="10.5">10.5%</SelectItem>
                          <SelectItem value="exento">Exento</SelectItem>
                          <SelectItem value="no_gravado">No Grav.</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
                {item.spaTreatmentId && (
                  <div className="space-y-1.5 border-t pt-2">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={`item-is-gift-${idx}`}
                        data-testid={`checkbox-item-is-gift-${idx}`}
                        checked={item.giftBeneficiaryName !== undefined}
                        onCheckedChange={(checked) => {
                          updateItem(idx, "giftBeneficiaryName", checked ? "" : undefined);
                          if (!checked) updateItem(idx, "giftExpiresAt", undefined);
                        }}
                      />
                      <Label htmlFor={`item-is-gift-${idx}`} className="text-xs flex items-center gap-1 cursor-pointer">
                        <Gift className="w-3.5 h-3.5" /> Es un regalo — genera un voucher por prestación
                      </Label>
                    </div>
                    {item.giftBeneficiaryName !== undefined && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`item-gift-beneficiary-${idx}`} className="text-xs">Beneficiario</Label>
                          <Input id={`item-gift-beneficiary-${idx}`} data-testid={`item-gift-beneficiary-${idx}`}
                            value={item.giftBeneficiaryName} onChange={e => updateItem(idx, "giftBeneficiaryName", e.target.value)}
                            placeholder="Nombre del beneficiario" className={fieldErrors[`gift_beneficiary_${idx}`] ? "border-red-500" : ""} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`item-gift-expires-${idx}`} className="text-xs">Válido hasta (opcional)</Label>
                          <Input id={`item-gift-expires-${idx}`} data-testid={`item-gift-expires-${idx}`} type="date"
                            value={item.giftExpiresAt || ""} onChange={e => updateItem(idx, "giftExpiresAt", e.target.value || undefined)}
                            className={fieldErrors[`gift_expiry_${idx}`] ? "border-red-500" : ""} />
                          {fieldErrors[`gift_expiry_${idx}`] && <p className="text-xs text-red-500">{fieldErrors[`gift_expiry_${idx}`]}</p>}
                        </div>
                      </div>
                    )}
                    {fieldErrors[`gift_beneficiary_${idx}`] && <p className="text-xs text-red-500">{fieldErrors[`gift_beneficiary_${idx}`]}</p>}
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">
                    {isFA
                      ? `Neto: $${fPeso(item.subtotalNeto)} + IVA ${item.alicuotaIva === "21" ? "21%" : item.alicuotaIva === "10.5" ? "10.5%" : ""} = Total: $${fPeso(item.subtotal)}`
                      : isFC
                      ? `Total (sin IVA): $${fPeso(item.subtotal)}`
                      : `Total con IVA: $${fPeso(item.subtotal)} (neto: $${fPeso(item.subtotalNeto)})`}
                  </span>
                   {!lockItems && (items.length > 1 || (requireLinkedRecipient && (!!item.catalogItem || item.conceptoLibre))) && <Button variant="ghost" size="sm" className="text-red-500 hover:text-red-700 h-6 text-xs" onClick={() => removeItem(idx)}>Quitar</Button>}
                </div>
              </div>
            ))}
          </div>
        </div>

        {requireLinkedRecipient && (
          <div className="space-y-3 border rounded-lg p-3" data-testid="center-payment-split">
            <div className="flex justify-between items-center">
              <Label className="font-semibold">Formas de cobro</Label>
              <span className="text-sm font-semibold">Total: ${fPeso(totalPreview)}</span>
            </div>
            {centerPaymentRows.map((row, index) => (
              <div key={row.id} className="grid grid-cols-12 gap-2 items-center">
                <Select value={row.method} onValueChange={method => setCenterPaymentRows(rows => rows.map(r => r.id === row.id ? { ...r, method } : r))}>
                  <SelectTrigger className="col-span-6" data-testid={`center-method-${index}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {([
                      ["efectivo", "Efectivo"], ["tarjeta_debito", "Tarjeta Débito"], ["tarjeta_credito", "Tarjeta Crédito"],
                      ["transferencia", "Transferencia"], ["mercadopago", "MercadoPago"], ["cuenta_corriente", "Cuenta Corriente"],
                    ] as const).map(([method, label]) => (
                      <SelectItem key={method} value={method} disabled={centerPaymentRows.some(other => other.id !== row.id && other.method === method) || (method === "cuenta_corriente" && !selectedEntityInfo)}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input className="col-span-5" type="number" step="0.01" min="0" value={row.amount}
                  onChange={e => setCenterPaymentRows(rows => rows.map(r => r.id === row.id ? { ...r, amount: e.target.value } : r))}
                  placeholder={centerPaymentRows.length === 1 ? `Total ${fPeso(Math.max(0, totalPreview - Number(retencionMonto || 0)))}` : "Importe"}
                  data-testid={`center-amount-${index}`} />
                <Button type="button" variant="ghost" size="icon" className="col-span-1" disabled={centerPaymentRows.length === 1}
                  onClick={() => setCenterPaymentRows(rows => rows.filter(r => r.id !== row.id))}>×</Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" disabled={centerPaymentRows.length >= (selectedEntityInfo ? 6 : 5)} onClick={() => setCenterPaymentRows(rows => [
              ...rows.map(row => row.amount ? row : { ...row, amount: Math.max(0, totalPreview - Number(retencionMonto || 0)).toFixed(2) }),
              { id: Math.max(...rows.map(row => row.id)) + 1, method: ["efectivo", "tarjeta_debito", "tarjeta_credito", "transferencia", "mercadopago", "cuenta_corriente"].find(method => !rows.some(row => row.method === method) && (method !== "cuenta_corriente" || selectedEntityInfo)) || "efectivo", amount: "" },
            ])} data-testid="center-add-payment">Agregar forma de cobro</Button>
            {centerPaymentRows.length === 1 && !centerPaymentRows[0].amount && <p className="text-xs text-muted-foreground">Si usás un solo medio, se toma el importe restante hasta completar el total.</p>}
            {centerPaymentRows.some(row => row.method === "cuenta_corriente") && <p className="text-xs text-muted-foreground">Solo el importe indicado como Cuenta Corriente se cargará como deuda a la ficha del receptor.</p>}
            {fieldErrors.centerPayments && <p className="text-xs text-red-500" data-testid="center-payment-error">{fieldErrors.centerPayments}</p>}
          </div>
        )}

        {!paymentId && (cashArea || showPaymentMethod) && (requireLinkedRecipient || cashFormaPago !== "cuenta_corriente") && (
          <div className="space-y-1">
            <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-900/10 dark:border-amber-800 p-2 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-amber-800 dark:text-amber-300">Retención impositiva</span>
                {parseFloat(retencionMonto) > 0 && (
                  <Button
                    type="button" variant="ghost" size="sm" className="h-5 w-5 p-0 text-amber-700"
                    onClick={() => setRetencionMonto("")}
                    data-testid="btn-remove-retencion"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs mb-1 block">Tipo</Label>
                  <Select value={retencionTipo} onValueChange={v => setRetencionTipo(v as "iibb" | "ganancias")}>
                    <SelectTrigger className="h-7 text-xs" data-testid="select-retencion-tipo"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="iibb">IIBB (Ingresos Brutos)</SelectItem>
                      <SelectItem value="ganancias">Ganancias</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs mb-1 block">Monto retenido</Label>
                  <Input
                    type="number" step="0.01" min="0" value={retencionMonto}
                    onChange={e => setRetencionMonto(e.target.value)}
                    placeholder="0.00" className="h-7 text-xs"
                    data-testid="input-retencion-monto"
                  />
                </div>
              </div>
              {parseFloat(retencionMonto) > 0 && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  Ret. {retencionTipo === "iibb" ? "IIBB" : "Ganancias"} ${fPeso(retencionMonto)} — se registra como referencia junto al cobro, no cambia el total facturado.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="bg-muted/30 rounded-lg p-3 text-sm space-y-1">
          {isFC ? (
            <div className="text-muted-foreground text-xs">Factura C — no discrimina IVA</div>
          ) : (
            <>
              <div className="flex justify-between text-muted-foreground text-xs"><span>Importe Neto:</span><span>${fPeso(preview.neto)}</span></div>
              {preview.iva21 > 0 && <div className="flex justify-between text-muted-foreground text-xs"><span>IVA 21%:</span><span>${fPeso(preview.iva21)}</span></div>}
              {preview.iva105 > 0 && <div className="flex justify-between text-muted-foreground text-xs"><span>IVA 10.5%:</span><span>${fPeso(preview.iva105)}</span></div>}
              {preview.exento > 0 && <div className="flex justify-between text-muted-foreground text-xs"><span>Exento:</span><span>${fPeso(preview.exento)}</span></div>}
            </>
          )}
          <div className="flex justify-between font-bold"><span>TOTAL:</span><span>${fPeso(totalPreview)}</span></div>
        </div>

        {Object.values(fieldErrors).some(Boolean) && (
          <div ref={validationSummaryRef} tabIndex={-1} role="alert"
            className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200"
            data-testid="invoice-validation-summary">
            <p className="font-semibold">Revisá estos datos para continuar</p>
            <ul className="mt-2 space-y-1">
              {Object.entries(fieldErrors).filter(([, message]) => message).map(([key, message]) => (
                <li key={key}>
                  <button type="button" className="text-left underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => focusInvalidField(key)}>
                    {`${invoiceValidationField(key).label}: ${message}`}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={handleClose} data-testid="button-invoice-cancel">Cancelar</Button>
          <Button onClick={handleSubmit} disabled={mutation.isPending || faNeedsCuit || advanceRecovery.blocksEmission} data-testid="btn-emitir-confirmar">
            {skipReview ? "Emitir comprobante" : "Revisar →"}
          </Button>
        </DialogFooter>
        </>
        )}
      </FacturaFormShell>

    <Dialog open={showCloseWarning} onOpenChange={o => { if (!o) setShowCloseWarning(false); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-600">
            <AlertTriangle className="w-5 h-5" />
            ¿Cerrar sin emitir comprobante?
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          El huésped ya realizó el check-out. Se recomienda emitir un comprobante fiscal (Factura A, B o C) o interno antes de cerrar.
        </p>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setShowCloseWarning(false)}>
            Volver a facturar
          </Button>
          <Button variant="destructive" onClick={() => { setShowCloseWarning(false); onClose(); resetForm(); }}>
            Cerrar sin comprobante
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={showRecipientChangeWarning} onOpenChange={o => { if (!o) setShowRecipientChangeWarning(false); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Guardar cambios fiscales en la ficha</DialogTitle>
          <DialogDescription>
            Los datos del receptor cambiaron. Si continuás, se emitirán en el comprobante y también se guardarán en su ficha para futuras facturas.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowRecipientChangeWarning(false)}>Seguir editando</Button>
          <Button onClick={() => { setShowRecipientChangeWarning(false); continueAfterValidation(true); }}>
            Guardar y emitir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={showEntityChangeWarning} onOpenChange={o => { if (!o) setShowEntityChangeWarning(false); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>¿Cambiar el receptor asociado?</DialogTitle>
          <DialogDescription>
            La reserva ya tiene una empresa o agencia asociada. Confirmá el cambio antes de usar otro receptor en este comprobante.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => { setPendingEntity(null); setShowEntityChangeWarning(false); }}>Cancelar</Button>
          <Button onClick={() => { if (pendingEntity) applyEntity(pendingEntity); setPendingEntity(null); setShowEntityChangeWarning(false); }}>
            Cambiar receptor
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={showDuplicateAmountConfirm} onOpenChange={setShowDuplicateAmountConfirm}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Importe igual o muy cercano a uno ya facturado</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm text-foreground">
              {duplicateAmountWarnings.map((w, i) => <p key={i}>{w}</p>)}
              <p className="text-muted-foreground">Verificá que no se trate del mismo concepto ya facturado antes de continuar.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => setShowDuplicateAmountConfirm(false)}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setDuplicateAmountAcknowledged(true);
              setShowDuplicateAmountConfirm(false);
              handleConfirmEmit(recipientHasChanges());
            }}
            data-testid="btn-confirmar-importe-duplicado"
          >
            Sí, es correcto — continuar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}

// ─── Nota de Crédito Dialog ────────────────────────────────────────────────────

type AdminNcChargeRow = {
  sourceId: string;
  description: string;
  originalAmount: number;
  availableAmount: number;
  amount: string;
  selected: boolean;
};

function parseAdminNcJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
}

const NC_PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: "Efectivo", tarjeta_debito: "Tarjeta Débito", tarjeta_credito: "Tarjeta Crédito",
  transferencia: "Transferencia", mercadopago: "MercadoPago", cuenta_corriente: "Cuenta Corriente",
  retencion_iibb: "Retención IIBB", retencion_ganancias: "Retención Ganancias",
};

export function NotaCreditoDialog({ invoiceId, onClose, onSuccess }: { invoiceId: number; onClose: () => void; onSuccess?: (ncData: any) => void }) {
  const { toast } = useToast();
  const { data: invoice } = useQuery<any>({
    queryKey: ["/api/billing/invoices", invoiceId],
    queryFn: () => fetch(`/api/billing/invoices/${invoiceId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!invoiceId,
  });
  const [motivo, setMotivo] = useState("");
  const [modoParcial, setModoParcial] = useState(false);
  const [montoParcial, setMontoParcial] = useState("");
  const [ncItems, setNcItems] = useState<AdminNcChargeRow[]>([]);
  const [mappingWarning, setMappingWarning] = useState<string | null>(null);

  const isReservationInvoice = Boolean(invoice?.reserva_id);
  const isSourceMappedInvoice = isReservationInvoice || Boolean(invoice?.group_id && invoice?.source_charge_amounts);

  useEffect(() => {
    // NotaCreditoDialog is shared by several invoice lists and can receive a
    // different invoiceId without unmounting. Never carry a reason, partial
    // amount, selected charge or warning into the newly selected invoice.
    setMotivo("");
    setModoParcial(false);
    setMontoParcial("");
    setNcItems([]);
    setMappingWarning(null);
  }, [invoiceId]);

  useEffect(() => {
    if (!invoice || !isSourceMappedInvoice) {
      setNcItems([]);
      setMappingWarning(null);
      return;
    }

    const rawItems = parseAdminNcJson(invoice.items);
    const sourceIdsValue = parseAdminNcJson(invoice.source_charge_ids);
    const sourceAmountsValue = parseAdminNcJson(invoice.source_charge_amounts);
    const creditMapsValue = parseAdminNcJson(invoice.credit_source_charge_amounts);
    const sourceIds = Array.isArray(sourceIdsValue) ? sourceIdsValue.map(String) : [];
    const sourceAmounts = sourceAmountsValue && typeof sourceAmountsValue === "object" && !Array.isArray(sourceAmountsValue)
      ? sourceAmountsValue as Record<string, unknown>
      : null;
    const creditMaps = Array.isArray(creditMapsValue) ? creditMapsValue : [];
    const montoAcreditado = parseFloat(String(invoice.monto_acreditado || "0")) || 0;

    if (!Array.isArray(rawItems) || !sourceAmounts || sourceIds.length === 0) {
      setNcItems([]);
      setMappingWarning("Esta factura no tiene un detalle seguro por concepto. Revisá el vínculo original antes de emitir la NC.");
      return;
    }

    const originalAmountsBySource: Record<string, number> = {};
    for (const [sourceId, rawAmount] of Object.entries(sourceAmounts)) {
      const amount = Number(rawAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
        setNcItems([]);
        setMappingWarning("Esta factura tiene un importe histórico inválido por cargo. Revisá el Folio antes de emitir una corrección.");
        return;
      }
      originalAmountsBySource[sourceId] = amount;
    }

    const creditedBySource: Record<string, number> = {};
    for (const creditMap of creditMaps) {
      if (!creditMap || typeof creditMap !== "object" || Array.isArray(creditMap)) {
        setNcItems([]);
        setMappingWarning("Esta factura tiene una NC anterior sin detalle por cargo. Revisá el Folio antes de emitir una nueva corrección.");
        return;
      }
      for (const [sourceId, amount] of Object.entries(creditMap as Record<string, unknown>)) {
        const creditAmount = Number(amount);
        if (!Object.prototype.hasOwnProperty.call(originalAmountsBySource, sourceId) ||
          !Number.isFinite(creditAmount) ||
          creditAmount <= 0 ||
          (creditedBySource[sourceId] || 0) + creditAmount > originalAmountsBySource[sourceId] + 0.01) {
          setNcItems([]);
          setMappingWarning("Esta factura tiene una NC anterior con cargos o importes inconsistentes. Revisá el Folio antes de emitir una nueva corrección.");
          return;
        }
        creditedBySource[sourceId] = (creditedBySource[sourceId] || 0) + creditAmount;
      }
    }
    const totalMappedCredits = Object.values(creditedBySource).reduce((sum, amount) => sum + amount, 0);
    if (Math.abs(totalMappedCredits - montoAcreditado) > 0.01) {
      setNcItems([]);
      setMappingWarning("El detalle por cargo de las NC anteriores no coincide con el total acreditado. Revisá el Folio antes de continuar.");
      return;
    }

    const rows: AdminNcChargeRow[] = [];
    for (const [sourceId, rawAmount] of Object.entries(sourceAmounts)) {
      const originalAmount = originalAmountsBySource[sourceId];
      const itemIndex = sourceIds.indexOf(sourceId);
      const item = itemIndex >= 0 ? rawItems[itemIndex] as any : null;
      const credited = creditedBySource[sourceId] || 0;
      const availableAmount = Math.max(0, originalAmount - credited);

      if (originalAmount <= 0 || !item) {
        setNcItems([]);
        setMappingWarning("No se pudo conservar el concepto fiscal original de uno de los cargos. Revisá el Folio antes de emitir la NC.");
        return;
      }
      if (availableAmount <= 0.009) continue;
      rows.push({
        sourceId,
        description: item.descripcion || `Cargo ${sourceId}`,
        originalAmount,
        availableAmount,
        amount: availableAmount.toFixed(2),
        selected: false,
      });
    }

    setNcItems(rows);
    setMappingWarning(rows.length > 0
      ? null
      : "La factura de reserva ya no tiene cargos disponibles para acreditar.");
  }, [invoice, isSourceMappedInvoice]);

  const mutation = useMutation({
    mutationFn: (body: any) => apiRequest("POST", `/api/billing/invoices/${invoiceId}/nota-credito`, body),
    onSuccess: async (res: any) => {
      const data = await res.json();
      queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
      // Group invoices claim fiscal availability from the group; refresh every
      // group-scoped view so facturado/disponible reflects the NC immediately,
      // regardless of which screen opened this dialog.
      if (invoice?.group_id) {
        queryClient.invalidateQueries({ queryKey: ["/api/groups", invoice.group_id, "invoice-snapshot"] });
        queryClient.invalidateQueries({ queryKey: ["/api/groups", invoice.group_id, "folio"] });
        queryClient.invalidateQueries({ queryKey: ["/api/groups", invoice.group_id, "master-folio"] });
        queryClient.invalidateQueries({ queryKey: ["/api/groups", invoice.group_id, "direct-invoices"] });
      }
      toast({ title: "Nota de Crédito emitida", description: data.accountRecovery ? (data.accountRecovery.status === "applied" ? `Se registró el descuento faltante de $${Number(data.accountRecovery.amount).toLocaleString("es-AR")}.` : data.accountRecovery.status === "not_applicable" ? "Esta NC corresponde a un cobro de Caja; no tiene un cargo de Cuenta Corriente para compensar." : data.accountRecovery.status === "no_matching_charge" ? "No se encontró un cargo vinculado; requiere revisión." : "El descuento ya estaba registrado o el cargo ya fue compensado.") : `${data.tipo_comprobante} N° ${padNum(data.punto_venta, 4)}-${padNum(data.numero, 8)}` });
      onSuccess?.(data);
      onClose();
      setTimeout(() => window.open(`/api/billing/invoices/${data.id}/pdf`, "_blank"), 200);
    },
    onError: (e: any) => toast({ title: "Error", description: parseApiError(e), variant: "destructive" }),
  });

  if (!invoice) return null;

  if(!creditTypeForInvoice(invoice.tipo_comprobante))return <Dialog open={!!invoiceId} onOpenChange={o=>!o&&onClose()}>
    <DialogContent className="max-w-md"><DialogHeader><DialogTitle>Comprobante no elegible para Nota de Crédito</DialogTitle></DialogHeader>
      <p className="text-sm">Ningún comprobante no fiscal admite una Nota de Crédito fiscal. Esta acción requiere una factura fiscal original.</p>
      <DialogFooter><Button onClick={onClose}>Cerrar</Button></DialogFooter>
    </DialogContent>
  </Dialog>;

  // A partial NC leaves the original invoice in estado=parcial, so it is
  // intentionally possible to open this dialog again for the remaining balance.
  if (invoice.estado === "anulada") {
    return (
      <Dialog open={!!invoiceId} onOpenChange={o => !o && onClose()}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Nota de Crédito</DialogTitle></DialogHeader>
          <div className="p-3 rounded-md bg-amber-50 dark:bg-amber-950/20 border border-amber-300 text-sm text-amber-800 dark:text-amber-200">
            Ya existe una NC en curso para este comprobante. No es posible emitir una segunda nota de crédito.
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Cerrar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const tipoNC: Record<string, string> = { FA: "Nota de Crédito A", FT: "Nota de Crédito T", FM: "Nota de Crédito MiPyme A", FMB: "Nota de Crédito MiPyme B" };
  const tipoNCLabel = tipoNC[invoice.tipo_comprobante] ?? "Nota de Crédito B";
  const totalOriginal = parseFloat(invoice.monto_total) || 0;
  const saldoPendiente = Math.max(0, totalOriginal - (parseFloat(invoice.monto_acreditado || "0") || 0));
  const totalNcByCharge = ncItems
    .filter(item => item.selected)
    .reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
  const montoNC = isSourceMappedInvoice
    ? totalNcByCharge
    : modoParcial ? parseFloat(montoParcial) || 0 : saldoPendiente;
  const montoInvalido = isSourceMappedInvoice
    ? Boolean(mappingWarning) ||
      montoNC <= 0 ||
      montoNC > saldoPendiente + 0.01 ||
      ncItems.some(item => item.selected && ((parseFloat(item.amount) || 0) <= 0 || (parseFloat(item.amount) || 0) > item.availableAmount + 0.01))
    : modoParcial && (!montoParcial || montoNC <= 0 || montoNC > saldoPendiente + 0.01);

  function handleSubmit() {
    if (montoInvalido) return;
    if (!motivo.trim()) {
      toast({ title: "Ingresá un motivo para la Nota de Crédito", variant: "destructive" });
      return;
    }
    mutation.mutate({
      motivo: motivo.trim(),
      ...(isSourceMappedInvoice
        ? {
            items: ncItems
              .filter(item => item.selected && (parseFloat(item.amount) || 0) > 0)
              .map(item => ({ sourceId: item.sourceId, amount: parseFloat(item.amount) })),
          }
        : { monto: modoParcial ? montoNC : undefined }),
    });
  }

  return (
    <Dialog open={!!invoiceId} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-4xl w-[95vw] max-h-[90dvh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b px-6 pt-6 pb-4"><DialogTitle>Emitir {tipoNCLabel}</DialogTitle></DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 space-y-3">
          <div className="bg-muted/30 rounded-lg p-3 text-sm space-y-1">
            <div className="font-medium">Factura original:</div>
            <div className="text-muted-foreground text-xs">{invoice.tipo_comprobante} {padNum(invoice.punto_venta, 4)}-{padNum(invoice.numero, 8)} — {invoice.cliente_razon_social}</div>
            <div className="text-muted-foreground text-xs">Total: ${fPeso(invoice.monto_total)} · Saldo pendiente: ${fPeso(saldoPendiente)}</div>
            {isReservationInvoice && <div className="text-xs text-muted-foreground">Reserva #{invoice.reserva_id}</div>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">Receptor heredado</div>
              <div className="font-medium truncate">{invoice.cliente_razon_social || "—"}</div>
              <div className="text-muted-foreground">{invoice.cliente_cuit || invoice.cliente_dni || invoice.cliente_condicion_iva || "—"}</div>
            </div>
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">Punto de venta</div>
              <div className="font-medium">{padNum(invoice.punto_venta, 4)}</div>
              <div className="text-muted-foreground">Heredado y bloqueado</div>
            </div>
            <div className="rounded border bg-muted/20 p-2">
              <div className="text-muted-foreground">Cómo se cobró</div>
              {Array.isArray(invoice.cash_forma_pago_detalle) && invoice.cash_forma_pago_detalle.length > 0 ? (
                <div className="font-medium space-y-0.5">
                  {invoice.cash_forma_pago_detalle.map((row: { method: string; amount: number }, i: number) => (
                    <div key={i}>{NC_PAYMENT_METHOD_LABELS[row.method] ?? row.method}: ${fPeso(row.amount)}</div>
                  ))}
                </div>
              ) : (
                <div className="font-medium">{invoice.cash_forma_pago || "No informada"}</div>
              )}
              <div className="text-muted-foreground">Heredada y bloqueada</div>
            </div>
          </div>
          {Array.isArray(invoice.cash_forma_pago_detalle) && invoice.cash_forma_pago_detalle.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-2.5 text-xs text-amber-800 dark:text-amber-200" data-testid="nc-payment-untouched-warning">
              Esta Nota de Crédito no modifica los cobros de la factura original ni el saldo de Cuenta Corriente. Si corresponde reintegrar dinero o ajustar un saldo, hacelo como una operación aparte.
            </div>
          )}
          {isSourceMappedInvoice ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Conceptos a acreditar *</Label>
                <span className="text-xs text-muted-foreground">Seleccioná el cargo exacto; podés ajustar el importe.</span>
              </div>
              {mappingWarning ? (
                <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                  <p>{mappingWarning}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(`/reservations?view=${invoice.reserva_id}`, "_blank", "noopener,noreferrer")}
                    data-testid="btn-nc-open-folio"
                  >
                    Abrir reserva y revisar Folio
                  </Button>
                </div>
              ) : (
                <div className="rounded-md border divide-y max-h-80 overflow-y-auto">
                  {ncItems.map(item => (
                    <div key={item.sourceId} className={`flex items-center gap-2 p-2.5 ${item.selected ? "bg-orange-50 dark:bg-orange-950/20" : ""}`}>
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => setNcItems(prev => prev.map(row => row.sourceId === item.sourceId ? { ...row, selected: !row.selected } : row))}
                        data-testid={`checkbox-nc-cargo-${item.sourceId}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm truncate">{item.description}</div>
                        <div className="text-[11px] text-muted-foreground">Disponible: ${fPeso(item.availableAmount)}</div>
                      </div>
                      <Input
                        className="w-28 h-8 text-right"
                        type="number"
                        min="0"
                        max={item.availableAmount}
                        step="0.01"
                        value={item.amount}
                        disabled={!item.selected}
                        onChange={e => setNcItems(prev => prev.map(row => row.sourceId === item.sourceId ? { ...row, amount: e.target.value } : row))}
                        data-testid={`input-nc-cargo-${item.sourceId}`}
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between text-sm font-medium">
                <span>Total seleccionado</span>
                <span>${fPeso(montoNC)}</span>
              </div>
              {montoInvalido && !mappingWarning && <p className="text-xs text-red-600">Seleccioná al menos un cargo e ingresá importes válidos dentro del saldo disponible.</p>}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="nc-parcial" checked={modoParcial} onChange={e => { setModoParcial(e.target.checked); if (!e.target.checked) setMontoParcial(""); }} data-testid="checkbox-nc-parcial" />
                <Label htmlFor="nc-parcial" className="cursor-pointer">Nota de crédito parcial</Label>
              </div>
              {modoParcial ? (
                <div className="space-y-1">
                  <Label className="text-xs">Monto a acreditar *</Label>
                  <Input type="number" min="0" max={saldoPendiente} step="0.01" value={montoParcial} onChange={e => setMontoParcial(e.target.value)} placeholder="0.00" data-testid="input-monto-parcial" />
                  {montoInvalido && <p className="text-xs text-red-600">Ingrese un monto válido entre $0 y ${fPeso(saldoPendiente)}</p>}
                </div>
              ) : null}
            </>
          )}
          <div className="bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-300 rounded-lg p-3 text-sm text-yellow-800 dark:text-yellow-200">
            {isSourceMappedInvoice
              ? `Se emitirá una ${tipoNCLabel} por $${fPeso(montoNC)} con el concepto seleccionado. Receptor, punto de venta y forma de pago se heredan de la factura original.`
              : modoParcial
                ? `Se emitirá una ${tipoNCLabel} parcial por $${fPeso(montoNC)}. La factura original permanece vigente (no se anula).`
                : `Se emitirá una ${tipoNCLabel} por el mismo importe que anula la factura original. La factura original quedará marcada como anulada.`}
          </div>
          <div className="space-y-1"><Label>Motivo *</Label><Textarea value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Error en facturación, devolución de servicio..." rows={2} /></div>
        </div>
        <DialogFooter className="shrink-0 border-t px-6 py-4">
          <Button variant="outline" onClick={onClose} data-testid="button-nc-cancel">Cancelar</Button>
          <Button onClick={handleSubmit} disabled={mutation.isPending || montoInvalido} className="bg-orange-600 hover:bg-orange-700" data-testid="btn-nc-confirmar">
            {mutation.isPending ? "Emitiendo NC..." : `Emitir ${tipoNCLabel}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Editar un comprobante ya emitido ──────────────────────────────────────────
// Alcance acotado a propósito (ver PATCH /api/billing/invoices/:id en
// server/billing/routes.ts): un comprobante ARCA cobrado desde el Centro de
// Comprobantes solo permite corregir la forma de pago (revirtiendo y
// rehaciendo Caja/Cta Cte reales); uno "registrado" (cargado a mano) también
// solo la forma de pago, pero puramente informativa; un voucher no fiscal
// solo permite corregir los datos del cliente. Las NC/ND nunca se editan.
const EDIT_PAYMENT_METHODS = [
  ["efectivo", "Efectivo"], ["tarjeta_debito", "Tarjeta Débito"], ["tarjeta_credito", "Tarjeta Crédito"],
  ["transferencia", "Transferencia"], ["mercadopago", "MercadoPago"], ["cuenta_corriente", "Cuenta Corriente"],
] as const;

export function EditarComprobanteDialog({ invoiceId, onClose }: { invoiceId: number; onClose: () => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { data: invoice } = useQuery<any>({
    queryKey: ["/api/billing/invoices", invoiceId],
    queryFn: () => fetch(`/api/billing/invoices/${invoiceId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!invoiceId,
  });

  const isNonFiscal = invoice ? NON_FISCAL_TIPOS_SET.has(invoice.tipo_comprobante) : false;
  const isRegistrada = invoice?.estado === "registrada";
  const isCentro = !!invoice?.center_settlement_area;
  // Factura de Recepción (reserva) cobrada con un único medio real de Caja —
  // no pasó por el Centro de Comprobantes. Alcance acotado a propósito (ver
  // editReservationInvoiceCashMethod): no cubre Cuenta Corriente todavía.
  const isReservaCash = invoice && !isNonFiscal && !isRegistrada && !isCentro && !!invoice.reserva_id;
  // Pedido de Restaurante cobrado con un único medio real de Caja — mismo
  // alcance acotado que arriba (ver editRestaurantInvoiceCashMethod).
  const isRestaurantCash = invoice && !isNonFiscal && !isRegistrada && !isCentro && !isReservaCash && !!invoice.restaurant_order_id;
  // Factura de Evento con un único pago activo, con un medio real de Caja —
  // mismo alcance acotado (ver editEventInvoiceCashMethod). El vínculo lo da
  // el join del propio GET (events.invoice_id), no una columna en la factura.
  const isEventCash = invoice && !isNonFiscal && !isRegistrada && !isCentro && !isReservaCash && !isRestaurantCash && !!invoice.event_id;
  // Factura de SPA (siempre un único pago real, por diseño de link-invoice)
  // — mismo alcance acotado (ver editSpaInvoiceCashMethod).
  const isSpaCash = invoice && !isNonFiscal && !isRegistrada && !isCentro && !isReservaCash && !isRestaurantCash && !isEventCash && !!invoice.spa_account_id;
  // Factura de Grupo con un único método real de Caja, sin retención — mismo
  // alcance acotado (ver editGroupInvoiceCashMethod). Grupos no tiene folio.
  const isGroupCash = invoice && !isNonFiscal && !isRegistrada && !isCentro && !isReservaCash && !isRestaurantCash && !isEventCash && !isSpaCash && !!invoice.group_payment_id;
  const isBloqueado = invoice && !isNonFiscal && !isRegistrada && !isCentro && !isReservaCash && !isRestaurantCash && !isEventCash && !isSpaCash && !isGroupCash;

  const [razonSocial, setRazonSocial] = useState("");
  const [cuit, setCuit] = useState("");
  const [dni, setDni] = useState("");
  const [condicionIva, setCondicionIva] = useState("Consumidor Final");
  const [domicilio, setDomicilio] = useState("");
  const [registradaMethod, setRegistradaMethod] = useState("efectivo");
  const [reservaMethod, setReservaMethod] = useState("efectivo");
  const [rectifyClosedCard,setRectifyClosedCard] = useState(false);
  useEffect(()=>{setRectifyClosedCard(false);},[invoiceId]);
  const [restaurantMethod, setRestaurantMethod] = useState("efectivo");
  const [eventMethod, setEventMethod] = useState("efectivo");
  const [spaMethod, setSpaMethod] = useState("efectivo");
  const [groupMethod, setGroupMethod] = useState("efectivo");
  const [paymentRows, setPaymentRows] = useState<{ id: number; method: string; amount: string }[]>([{ id: 1, method: "efectivo", amount: "" }]);

  useEffect(() => {
    if (!invoice) return;
    setRazonSocial(invoice.cliente_razon_social || "");
    setCuit(invoice.cliente_cuit || "");
    setDni(invoice.cliente_dni || "");
    setCondicionIva(invoice.cliente_condicion_iva || "Consumidor Final");
    setDomicilio(invoice.cliente_domicilio || "");
    setRegistradaMethod(invoice.cash_forma_pago || "efectivo");
    setReservaMethod(invoice.cash_forma_pago && invoice.cash_forma_pago !== "cuenta_corriente" ? invoice.cash_forma_pago : "efectivo");
    setRestaurantMethod(invoice.cash_forma_pago && invoice.cash_forma_pago !== "cuenta_corriente" ? invoice.cash_forma_pago : "efectivo");
    setEventMethod(invoice.event_payment_method || (invoice.cash_forma_pago && invoice.cash_forma_pago !== "cuenta_corriente" ? invoice.cash_forma_pago : "efectivo"));
    setSpaMethod(invoice.cash_forma_pago && invoice.cash_forma_pago !== "cuenta_corriente" ? invoice.cash_forma_pago : "efectivo");
    setGroupMethod(invoice.group_payment_method || (invoice.cash_forma_pago && invoice.cash_forma_pago !== "cuenta_corriente" ? invoice.cash_forma_pago : "efectivo"));
    const detalle = Array.isArray(invoice.cash_forma_pago_detalle) ? invoice.cash_forma_pago_detalle : null;
    setPaymentRows(detalle && detalle.length
      ? detalle.map((row: { method: string; amount: number }, i: number) => ({ id: i + 1, method: row.method, amount: String(row.amount) }))
      : [{ id: 1, method: invoice.cash_forma_pago || "efectivo", amount: String(invoice.monto_total || "") }]);
  }, [invoice]);

  const montoTotal = parseFloat(invoice?.monto_total || "0") || 0;
  const hasRecipient = !!invoice?.recipient_entity_id;
  const rowsTotal = paymentRows.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0);
  const paymentRowsValid = paymentRows.length > 0 && paymentRows.every(row => parseFloat(row.amount) > 0) &&
    Math.abs(rowsTotal - montoTotal) < 0.01 && new Set(paymentRows.map(row => row.method)).size === paymentRows.length;

  const mutation = useMutation({
    mutationFn: async (body: any) => {
      const response = await apiRequest("PATCH", `/api/billing/invoices/${invoiceId}`, body);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/billing/invoices"] });
      toast({ title: "Comprobante actualizado" });
      onClose();
    },
    onError: (error: Error) => {
      const message=parseApiError(error);
      if(/turno.*cerrado/i.test(message))setRectifyClosedCard(true);
      toast({ title: "No se pudo editar", description: message, variant: "destructive" });
    },
  });

  if (!invoice) return null;

  return (
    <Dialog open={!!invoiceId} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Editar comprobante</DialogTitle></DialogHeader>
        <div className="bg-muted/30 rounded-lg p-3 text-sm space-y-1">
          <div className="font-medium">{invoice.tipo_comprobante} {padNum(invoice.punto_venta, 4)}-{padNum(invoice.numero, 8)}</div>
          <div className="text-muted-foreground text-xs">{invoice.cliente_razon_social} · Total: ${fPeso(invoice.monto_total)}</div>
        </div>

        {isNonFiscal ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Voucher no fiscal — solo se pueden corregir los datos del cliente.</p>
            <div><Label className="text-xs">Razón Social *</Label><Input value={razonSocial} onChange={e => setRazonSocial(e.target.value)} data-testid="input-edit-razon-social" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label className="text-xs">CUIT</Label><Input value={cuit} onChange={e => setCuit(e.target.value)} data-testid="input-edit-cuit" /></div>
              <div><Label className="text-xs">DNI</Label><Input value={dni} onChange={e => setDni(e.target.value)} data-testid="input-edit-dni" /></div>
            </div>
            <div>
              <Label className="text-xs">Condición IVA</Label>
              <Select value={condicionIva} onValueChange={setCondicionIva}>
                <SelectTrigger data-testid="select-edit-condicion-iva"><SelectValue /></SelectTrigger>
                <SelectContent>{CONDICION_IVA_OPTIONS.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label className="text-xs">Domicilio</Label><Input value={domicilio} onChange={e => setDomicilio(e.target.value)} data-testid="input-edit-domicilio" /></div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={!razonSocial.trim() || mutation.isPending}
                onClick={() => mutation.mutate({ cliente: { razonSocial, cuit: cuit || undefined, dni: dni || undefined, condicionIva, domicilio: domicilio || undefined } })}
                data-testid="btn-guardar-edicion-cliente"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isRegistrada ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Comprobante registrado — la forma de pago es informativa, no genera movimientos de Caja.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={registradaMethod} onValueChange={setRegistradaMethod}>
                <SelectTrigger data-testid="select-edit-registrada-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPago: registradaMethod })}
                data-testid="btn-guardar-edicion-fp-registrada"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isReservaCash ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Corrige el medio del cobro ya registrado, sin cobrar nuevamente. Admite un pago único o su crédito íntegro reaplicado y conciliado. No permite pasar a Cuenta Corriente.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={reservaMethod} onValueChange={setReservaMethod}>
                <SelectTrigger data-testid="select-edit-reserva-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.filter(([method]) => method !== "cuenta_corriente").map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {user?.role==='admin'&&<CashTenderRectification invoiceId={invoiceId} method={reservaMethod} onSaved={()=>{
              queryClient.invalidateQueries({queryKey:['/api/billing/invoices']});
              queryClient.invalidateQueries({queryKey:['/api/cash/shifts']});
              queryClient.invalidateQueries({queryKey:['/api/payments']});
              queryClient.invalidateQueries({queryKey:['/api/reservations',String(invoice.reserva_id),'folio']});
              toast({title:'Rectificación de medio registrada',description:'Se conservaron el total cobrado y el cierre original.'});onClose();
            }}/>}
            {rectifyClosedCard&&['tarjeta_debito','tarjeta_credito'].includes(reservaMethod)&&<CashCardRectification invoiceId={invoiceId} method={reservaMethod} onSaved={()=>{
              queryClient.invalidateQueries({queryKey:['/api/billing/invoices']});
              queryClient.invalidateQueries({queryKey:['/api/cash/shifts']});
              queryClient.invalidateQueries({queryKey:['/api/payments']});
              queryClient.invalidateQueries({queryKey:['/api/reservations',String(invoice.reserva_id),'folio']});
              toast({title:'Medio corregido y cierre rectificado',description:'Se conservaron el cierre original, el efectivo contado y el importe del cobro.'});onClose();
            }}/>}
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending || rectifyClosedCard}
                onClick={() => mutation.mutate({ cashFormaPago: reservaMethod })}
                data-testid="btn-guardar-edicion-fp-reserva"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isRestaurantCash ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Pedido de Restaurante cobrado con un medio real de Caja. Por ahora solo se puede cambiar entre formas de pago reales — todavía no a Cuenta Corriente ni Cuenta de Habitación.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={restaurantMethod} onValueChange={setRestaurantMethod}>
                <SelectTrigger data-testid="select-edit-restaurant-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.filter(([method]) => method !== "cuenta_corriente").map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPago: restaurantMethod })}
                data-testid="btn-guardar-edicion-fp-restaurant"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isEventCash ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Evento cobrado con un único pago real de Caja. Por ahora solo se puede cambiar entre formas de pago reales — todavía no a Cuenta Corriente ni Cuenta de Habitación.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={eventMethod} onValueChange={setEventMethod}>
                <SelectTrigger data-testid="select-edit-event-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.filter(([method]) => method !== "cuenta_corriente").map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPago: eventMethod })}
                data-testid="btn-guardar-edicion-fp-event"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isSpaCash ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Factura de SPA cobrada con un medio real de Caja. Por ahora solo se puede cambiar entre formas de pago reales — todavía no a Cuenta Corriente.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={spaMethod} onValueChange={setSpaMethod}>
                <SelectTrigger data-testid="select-edit-spa-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.filter(([method]) => method !== "cuenta_corriente").map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPago: spaMethod })}
                data-testid="btn-guardar-edicion-fp-spa"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isGroupCash ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Factura de Grupo cobrada con un único medio real de Caja. Por ahora solo se puede cambiar entre formas de pago reales — todavía no a Cuenta Corriente.</p>
            <div>
              <Label className="text-xs">Forma de pago</Label>
              <Select value={groupMethod} onValueChange={setGroupMethod}>
                <SelectTrigger data-testid="select-edit-group-fp"><SelectValue /></SelectTrigger>
                <SelectContent>{EDIT_PAYMENT_METHODS.filter(([method]) => method !== "cuenta_corriente").map(([method, label]) => <SelectItem key={method} value={method}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPago: groupMethod })}
                data-testid="btn-guardar-edicion-fp-group"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        ) : isBloqueado ? (
          <div className="space-y-3">
            <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm text-amber-800 dark:text-amber-200">
              Este comprobante no se cobró desde el Centro de Comprobantes — no se puede editar la forma de pago desde acá.
            </div>
            <DialogFooter><Button variant="outline" onClick={onClose}>Cerrar</Button></DialogFooter>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Corrige la forma de pago y revierte/rehace los movimientos reales de Caja y Cuenta Corriente.</p>
            <div className="space-y-2 border rounded-lg p-3">
              <div className="flex justify-between items-center">
                <Label className="font-semibold text-xs">Formas de cobro</Label>
                <span className="text-xs font-semibold">Total: ${fPeso(montoTotal)}</span>
              </div>
              {paymentRows.map((row, index) => (
                <div key={row.id} className="grid grid-cols-12 gap-2 items-center">
                  <Select value={row.method} onValueChange={method => setPaymentRows(rows => rows.map(r => r.id === row.id ? { ...r, method } : r))}>
                    <SelectTrigger className="col-span-6" data-testid={`edit-fp-method-${index}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {EDIT_PAYMENT_METHODS.map(([method, label]) => (
                        <SelectItem key={method} value={method} disabled={paymentRows.some(other => other.id !== row.id && other.method === method) || (method === "cuenta_corriente" && !hasRecipient)}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input className="col-span-5" type="number" step="0.01" min="0" value={row.amount}
                    onChange={e => setPaymentRows(rows => rows.map(r => r.id === row.id ? { ...r, amount: e.target.value } : r))}
                    data-testid={`edit-fp-amount-${index}`} />
                  <Button type="button" variant="ghost" size="icon" className="col-span-1" disabled={paymentRows.length === 1}
                    onClick={() => setPaymentRows(rows => rows.filter(r => r.id !== row.id))}>×</Button>
                </div>
              ))}
              <Button type="button" size="sm" variant="outline" disabled={paymentRows.length >= (hasRecipient ? 6 : 5)} onClick={() => setPaymentRows(rows => [
                ...rows,
                { id: Math.max(...rows.map(row => row.id)) + 1, method: EDIT_PAYMENT_METHODS.map(([m]) => m).find(method => !rows.some(row => row.method === method) && (method !== "cuenta_corriente" || hasRecipient)) || "efectivo", amount: "" },
              ])} data-testid="edit-fp-add">Agregar forma de cobro</Button>
              {!paymentRowsValid && <p className="text-xs text-red-500" data-testid="edit-fp-error">La suma de los importes debe coincidir con el total, sin repetir forma de pago.</p>}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button
                disabled={!paymentRowsValid || mutation.isPending}
                onClick={() => mutation.mutate({ cashFormaPagoDetalle: paymentRows.map(row => ({ method: row.method, amount: Number(row.amount) })) })}
                data-testid="btn-guardar-edicion-fp"
              >
                Guardar
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── Logo Upload Panel ────────────────────────────────────────────────────────

function LogoUploadPanel() {
  const { toast } = useToast();
  const { data: config, refetch } = useQuery<any>({ queryKey: ["/api/billing/config"] });
  const logoRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const hasCustomLogo = !!config?.logoUrl;

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Archivo inválido", description: "Seleccioná una imagen PNG o JPG.", variant: "destructive" });
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast({ title: "Imagen demasiado grande", description: "El máximo es 3 MB.", variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const reader = new FileReader();
      const imageData = await new Promise<string>((res, rej) => {
        reader.onload = () => res(reader.result as string);
        reader.onerror = rej;
        reader.readAsDataURL(file);
      });
      const resp = await apiRequest("POST", "/api/billing/config/logo", { imageData });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || "Error al subir logo");
      }
      await refetch();
      toast({ title: "Logo actualizado", description: "Aparecerá en las próximas facturas." });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
      if (logoRef.current) logoRef.current.value = "";
    }
  }

  async function handleDelete() {
    setUploading(true);
    try {
      await apiRequest("DELETE", "/api/billing/config/logo", undefined);
      await refetch();
      toast({ title: "Logo eliminado", description: "Se usará el logo del hotel por defecto." });
    } catch {
      toast({ title: "Error al eliminar logo", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex items-center gap-4 p-3 rounded-lg border bg-muted/30">
      {/* Preview */}
      <div className="w-28 h-14 flex items-center justify-center rounded border bg-white overflow-hidden shrink-0">
        {hasCustomLogo
          ? <img src={config.logoUrl} alt="Logo" className="max-w-full max-h-full object-contain" />
          : <span className="text-[10px] text-muted-foreground text-center px-1">Logo del hotel (predeterminado)</span>
        }
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-1.5">
        <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleFile} />
        <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => logoRef.current?.click()}>
          {uploading ? "Subiendo…" : hasCustomLogo ? "Cambiar logo" : "Subir logo"}
        </Button>
        {hasCustomLogo && (
          <Button type="button" variant="ghost" size="sm" disabled={uploading} onClick={handleDelete}
            className="text-destructive hover:text-destructive text-xs h-7">
            Usar logo predeterminado
          </Button>
        )}
        <p className="text-[10px] text-muted-foreground">PNG, JPG o WebP · máx. 3 MB</p>
      </div>
    </div>
  );
}

// ─── Billing Config Panel ─────────────────────────────────────────────────────

function BillingConfigPanel({ config }: { config: any }) {
  const { toast } = useToast();
  const certRef = useRef<HTMLInputElement>(null);
  const keyRef  = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    razonSocial: "", cuit: "", iibb: "", telefono: "", logoUrl: "", domicilioComercial: "", localidad: "",
    provincia: "", cp: "", condicionIva: "Responsable Inscripto",
    inicioActividades: "", puntoVenta: 1, puntoVentaHomolog: 99,
    arcaAmbiente: "ficticio" as AmbienteMode, arcaCuit: "",
    arcaCert: "", arcaKey: "",
  });

  const [testResult, setTestResult] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (config) setForm({
      razonSocial: config.razonSocial ?? "MARAN S.A.",
      cuit: config.cuit ?? "33-68110008-9",
      iibb: config.iibb ?? "",
      telefono: config.telefono ?? "",
      logoUrl: config.logoUrl ?? "",
      domicilioComercial: config.domicilioComercial ?? "",
      localidad: config.localidad ?? "",
      provincia: config.provincia ?? "",
      cp: config.cp ?? "",
      condicionIva: config.condicionIva ?? "Responsable Inscripto",
      inicioActividades: config.inicioActividades ?? "",
      puntoVenta: config.puntoVenta ?? 1,
      puntoVentaHomolog: config.puntoVentaHomolog ?? 99,
      arcaAmbiente: config.arcaAmbiente ?? "ficticio",
      arcaCuit: config.arcaCuit ?? "",
      arcaCert: "",
      arcaKey: "",
    });
  }, [config]);

  const mutation = useMutation({
    mutationFn: (body: any) => apiRequest("PATCH", "/api/billing/config", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/billing/config"] });
      toast({ title: "Configuración guardada" });
    },
    onError: (e: any) => toast({ title: "Error", description: parseApiError(e), variant: "destructive" }),
  });

  function readFile(file: File): Promise<string> {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = e => res(e.target?.result as string);
      r.onerror = rej;
      r.readAsText(file);
    });
  }

  async function handleCertFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await readFile(file);
    setForm(p => ({ ...p, arcaCert: content }));
    toast({ title: "Certificado cargado", description: file.name });
  }

  async function handleKeyFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await readFile(file);
    setForm(p => ({ ...p, arcaKey: content }));
    toast({ title: "Clave privada cargada", description: file.name });
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await fetch("/api/billing/test-arca", { credentials: "include" });
      const data = await resp.json();
      if (data.ok) {
        const pv = data.proximoFB != null ? ` | Próximo FB: #${data.proximoFB}` : "";
        const tipos = data.tiposComprobante?.length ? ` | ${data.tiposComprobante.length} tipos habilitados` : "";
        setTestResult({ ok: true, mensaje: `ARCA OK — WSAA ✓ · WSFE ✓${tipos}${pv}` });
      } else {
        setTestResult({ ok: false, mensaje: data.error ?? "Error de conexión con ARCA" });
      }
    } catch (e: any) {
      setTestResult({ ok: false, mensaje: parseApiError(e) });
    } finally {
      setTesting(false);
    }
  }

  function handleSave() {
    const body: any = { ...form };
    if (!body.arcaCert) delete body.arcaCert;
    if (!body.arcaKey) delete body.arcaKey;
    mutation.mutate(body);
  }

  const f = (field: keyof typeof form) => (e: any) => setForm(p => ({ ...p, [field]: e.target.value }));
  const needsArca = form.arcaAmbiente !== "ficticio";

  return (
    <div className="max-w-2xl space-y-6">

      {/* Emisor */}
      <Card>
        <CardHeader><CardTitle className="text-base">Datos del emisor</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label className="text-xs">Razón Social</Label><Input value={form.razonSocial} onChange={f("razonSocial")} data-testid="cfg-razon-social" /></div>
            <div className="space-y-1"><Label className="text-xs">CUIT</Label><Input value={form.cuit} onChange={f("cuit")} placeholder="XX-XXXXXXXX-X" /></div>
            <div className="space-y-1"><Label className="text-xs">Ingresos Brutos (IIBB)</Label><Input value={form.iibb} onChange={f("iibb")} placeholder="Igual al CUIT si no corresponde" /></div>
            <div className="space-y-1"><Label className="text-xs">Teléfono</Label><Input value={form.telefono} onChange={f("telefono")} placeholder="343-XXXXXXX" /></div>
            <div className="col-span-2 space-y-2">
              <Label className="text-xs">Logo en la factura</Label>
              <LogoUploadPanel />
            </div>
            <div className="col-span-2 space-y-1"><Label className="text-xs">Domicilio Comercial</Label><Input value={form.domicilioComercial} onChange={f("domicilioComercial")} /></div>
            <div className="space-y-1"><Label className="text-xs">Localidad</Label><Input value={form.localidad} onChange={f("localidad")} /></div>
            <div className="space-y-1"><Label className="text-xs">Provincia</Label><Input value={form.provincia} onChange={f("provincia")} /></div>
            <div className="space-y-1"><Label className="text-xs">CP</Label><Input value={form.cp} onChange={f("cp")} /></div>
            <div className="space-y-1"><Label className="text-xs">Inicio Actividades</Label><Input value={form.inicioActividades} onChange={f("inicioActividades")} placeholder="DD/MM/YYYY" /></div>
            <div className="space-y-1">
              <Label className="text-xs">Punto de Venta (producción)</Label>
              <Input type="number" min="1" value={form.puntoVenta} onChange={e => setForm(p => ({ ...p, puntoVenta: parseInt(e.target.value) || 1 }))} />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Modo de operación */}
      <Card>
        <CardHeader><CardTitle className="text-base">Modo de operación ARCA</CardTitle></CardHeader>
        <CardContent className="space-y-4">

          {/* Mode selector */}
          <div className="grid grid-cols-1 gap-2">

            {/* Ficticio */}
            <button
              type="button"
              onClick={() => setForm(p => ({ ...p, arcaAmbiente: "ficticio" }))}
              className={`flex items-start gap-3 rounded-lg border p-4 text-left transition-colors ${form.arcaAmbiente === "ficticio" ? "border-primary bg-primary/5" : "hover:bg-muted/30"}`}
              data-testid="modo-ficticio"
            >
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex-shrink-0 ${form.arcaAmbiente === "ficticio" ? "border-primary bg-primary" : "border-muted-foreground"}`} />
              <div>
                <div className="font-medium text-sm flex items-center gap-2">
                  Modo Ficticio
                  {form.arcaAmbiente === "ficticio" && <Badge variant="outline" className="text-xs text-yellow-700 border-yellow-400">Activo</Badge>}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">Sin conexión a ARCA. Genera CAE simulado — los PDFs son idénticos pero no son válidos fiscalmente.</div>
              </div>
            </button>

            {/* Homologación */}
            <button
              type="button"
              onClick={() => setForm(p => ({ ...p, arcaAmbiente: "homologacion" }))}
              className={`flex items-start gap-3 rounded-lg border p-4 text-left transition-colors ${form.arcaAmbiente === "homologacion" ? "border-blue-500 bg-blue-50/50 dark:bg-blue-950/20" : "hover:bg-muted/30"}`}
              data-testid="modo-homologacion"
            >
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex-shrink-0 ${form.arcaAmbiente === "homologacion" ? "border-blue-500 bg-blue-500" : "border-muted-foreground"}`} />
              <div>
                <div className="font-medium text-sm flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-blue-600" />
                  Homologación (pruebas ARCA)
                  {form.arcaAmbiente === "homologacion" && <Badge variant="outline" className="text-xs text-blue-700 border-blue-400">Activo</Badge>}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">Se conecta a los servidores de prueba de ARCA. Obtiene CAE real pero sin efecto fiscal — no interfiere con el sistema tributario real.</div>
              </div>
            </button>

            {/* Producción */}
            <button
              type="button"
              onClick={() => setForm(p => ({ ...p, arcaAmbiente: "produccion" }))}
              className={`flex items-start gap-3 rounded-lg border p-4 text-left transition-colors ${form.arcaAmbiente === "produccion" ? "border-red-500 bg-red-50/50 dark:bg-red-950/20" : "hover:bg-muted/30"}`}
              data-testid="modo-produccion"
            >
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex-shrink-0 ${form.arcaAmbiente === "produccion" ? "border-red-500 bg-red-500" : "border-muted-foreground"}`} />
              <div>
                <div className="font-medium text-sm flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-600" />
                  Producción ARCA
                  {form.arcaAmbiente === "produccion" && <Badge variant="outline" className="text-xs text-red-700 border-red-400">Activo</Badge>}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">Servidores reales de ARCA. Los comprobantes son válidos fiscalmente. Activar solo cuando todo esté validado.</div>
              </div>
            </button>
          </div>

          {/* ARCA credentials (shown for homolog + producción) */}
          {needsArca && (
            <div className="space-y-4 border rounded-lg p-4 bg-muted/10">
              <div className="flex items-center gap-2 text-sm font-medium text-blue-700 dark:text-blue-400">
                <ShieldCheck className="w-4 h-4" />
                Credenciales ARCA
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">CUIT del representante autorizado</Label>
                  <Input value={form.arcaCuit} onChange={f("arcaCuit")} placeholder="XX-XXXXXXXX-X" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Punto de Venta (homologación)</Label>
                  <Input
                    type="number" min="1"
                    value={form.puntoVentaHomolog}
                    onChange={e => setForm(p => ({ ...p, puntoVentaHomolog: parseInt(e.target.value) || 99 }))}
                    disabled={form.arcaAmbiente === "produccion"}
                    title={form.arcaAmbiente === "produccion" ? "En producción se usa el Punto de Venta principal" : "PV separado para pruebas — evita mezclar numeración"}
                  />
                  {form.arcaAmbiente === "homologacion" && (
                    <p className="text-xs text-muted-foreground">PV exclusivo para pruebas. Evita mezclar numeración con el PV de producción.</p>
                  )}
                </div>
              </div>

              {/* Certificate upload */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Certificado X.509 (.crt / .pem)</Label>
                  <div className="flex gap-2 items-center">
                    <Button type="button" variant="outline" size="sm" className="text-xs h-8" onClick={() => certRef.current?.click()}>
                      <Upload className="w-3.5 h-3.5 mr-1" /> Cargar .crt
                    </Button>
                    {(form.arcaCert || config?.hasArcaCert) && (
                      <span className="text-xs text-green-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />{form.arcaCert ? "Nuevo cargado" : "Guardado"}</span>
                    )}
                  </div>
                  <input ref={certRef} type="file" accept=".crt,.pem,.cer" className="hidden" onChange={handleCertFile} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Clave privada (.key / .pem)</Label>
                  <div className="flex gap-2 items-center">
                    <Button type="button" variant="outline" size="sm" className="text-xs h-8" onClick={() => keyRef.current?.click()}>
                      <Upload className="w-3.5 h-3.5 mr-1" /> Cargar .key
                    </Button>
                    {(form.arcaKey || config?.hasArcaKey) && (
                      <span className="text-xs text-green-600 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />{form.arcaKey ? "Nueva cargada" : "Guardada"}</span>
                    )}
                  </div>
                  <input ref={keyRef} type="file" accept=".key,.pem" className="hidden" onChange={handleKeyFile} />
                </div>
              </div>

              {/* Test connection */}
              <div className="pt-1 flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestConnection}
                  disabled={testing || (!config?.hasArcaCert && !form.arcaCert)}
                  data-testid="btn-test-connection"
                >
                  <Wifi className="w-3.5 h-3.5 mr-1" />
                  {testing ? "Probando conexión..." : "Probar conexión con ARCA"}
                </Button>
                {testResult && (
                  <div className={`flex items-center gap-1.5 text-xs font-medium ${testResult.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
                    {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                    {testResult.mensaje}
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <ArcaCredentialDiagnosticPanel key={config?.updatedAt ?? "no-config"} />

      <Button onClick={handleSave} disabled={mutation.isPending} data-testid="btn-guardar-billing-config">
        {mutation.isPending ? "Guardando..." : "Guardar configuración"}
      </Button>

      <DeleteNonFiscalSection />
    </div>
  );
}

function DeleteNonFiscalSection() {
  return <Card><CardHeader><CardTitle className="text-base">Eliminar comprobantes no fiscales</CardTitle></CardHeader>
    <CardContent><p className="text-sm text-muted-foreground">Desde la pestaña Comprobantes, usá el botón Eliminar comprobante no fiscal de cada voucher. Se solicita un motivo obligatorio, se conserva el cobro y queda el registro en Caja. El permiso se administra por rol.</p></CardContent>
  </Card>;
}
