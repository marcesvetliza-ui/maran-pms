import { useAuth } from '@/App';
import { isXeniaPmsQa,useXeniaInstallation } from './xenia-pms-context';
import { qaOperationId,confirmQaOperation } from '@/lib/xenia-qa-operation';
import { AccountMovementReference } from "@/components/account-movement-reference";
import type { AccountMovementWithReservation } from "@shared/account-movement-reference";
import { formatDisplayDate } from "@shared/date-display";
import { useEffect, useRef, useState } from "react";
import { fmtMoney, getArgentinaToday } from "@/lib/utils";
import { moneyInputValue, moneyPayload, parseMoneyInput } from "@/lib/money-input";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { AccountEntityType } from "@shared/schema";

const RETENTION_CONCEPTS = ["IIBB", "Ganancias", "IVA", "SUSS", "TISHPYS", "Otras"];

// Mismos valores que usan los turnos reales de Caja (server/cashArea.ts) —
// el recibo cobra plata ahora mismo y por eso necesita un área/turno real,
// igual que cualquier otro cobro del sistema.
const CASH_AREAS = [
  { value: "recepcion", label: "Recepción" },
  { value: "restaurant", label: "Restaurant" },
  { value: "spa", label: "Spa" },
  { value: "events", label: "Eventos" },
];

const PAYMENT_METHODS = [
  { value: "transferencia", label: "Transferencia" },
  { value: "echeq",         label: "eCheq" },
  { value: "cheque",        label: "Cheque" },
  { value: "efectivo",      label: "Efectivo" },
  { value: "compensacion",  label: "Compensación" },
  { value: "tarjeta",       label: "Tarjeta de crédito" },
  { value: "otro",          label: "Otro" },
];

type PendingCharge = AccountMovementWithReservation & { saldoPendiente: number };

interface RetentionRow {
  concepto: string;
  monto: string;
}

interface PaymentRow {
  id: string;
  method: string;
  methodOther: string;
  amount: string;
}

interface CCPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityType: AccountEntityType;
  entityId: string | undefined;
  entityLabel: string;
  balance: number;
  onSuccess: () => void;
}

const entityPathSegment: Record<AccountEntityType, string> = {
  company: "companies",
  agency: "agencies",
  guest: "guests",
};

let rowCounter = 0;
const newRowId = () => `row-${++rowCounter}`;

export function CCPaymentDialog({ open, onOpenChange, entityType, entityId, entityLabel, balance, onSuccess }: CCPaymentDialogProps) {
  const {user}=useAuth();
  const {data:installation}=useXeniaInstallation();
  const operationScope=`cc-receipt:${installation?.propertyId??'standalone'}:${user?.id??'session'}:${entityType}:${entityId}`;
  const cashAreas=isXeniaPmsQa?CASH_AREAS.filter(area=>area.value==='recepcion'):CASH_AREAS;
  const paymentMethods=isXeniaPmsQa?PAYMENT_METHODS.filter(method=>['efectivo','transferencia'].includes(method.value)):PAYMENT_METHODS;
  const [paymentDate, setPaymentDate] = useState(getArgentinaToday());
  const [paymentDescription, setPaymentDescription] = useState("Pago recibido");
  const [paymentReference, setPaymentReference] = useState("");
  const [cashArea, setCashArea] = useState("");
  const [paymentRows, setPaymentRows] = useState<PaymentRow[]>([
    { id: newRowId(), method: "transferencia", methodOther: "", amount: "" },
  ]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [retentions, setRetentions] = useState<RetentionRow[]>([]);

  const pathSegment = entityPathSegment[entityType];

  const { data: pendingCharges = [] } = useQuery<PendingCharge[]>({
    queryKey: [`/api/${pathSegment}`, entityId, "account", "pending-charges"],
    queryFn: async () => {
      const res = await fetch(`/api/${pathSegment}/${entityId}/account/pending-charges`);
      if (!res.ok) throw new Error("Error al obtener cargos pendientes");
      return res.json();
    },
    enabled: open && !!entityId,
  });

  // Reset on open
  useEffect(() => {
    if (open) {
      setPaymentDate(getArgentinaToday());
      setPaymentDescription("Pago recibido");
      setPaymentReference("");
      setCashArea("");
      setPaymentRows([{ id: newRowId(), method: "transferencia", methodOther: "", amount: "" }]);
      setSelected({});
      setRetentions([]);
    }
  }, [open]);

  const allocationsTotal = Object.values(selected).reduce((sum, value) => sum + parseMoneyInput(value), 0);
  const retentionsTotal = retentions.reduce((sum, row) => sum + parseMoneyInput(row.monto), 0);
  const totalPaymentMethods = paymentRows.reduce((sum, row) => sum + parseMoneyInput(row.amount), 0);
  const totalApplied = totalPaymentMethods + retentionsTotal;
  const previousSuggestedCashRef = useRef<number | null>(null);
  const previousAllocationsTotalRef = useRef(0);

  // Selecting a charge suggests its full balance. This remains editable; a
  // retention reduces only the cash portion while preserving total applied.
  useEffect(() => {
    const suggestedCash = Math.max(0, allocationsTotal - retentionsTotal);
    // Capture the prior values before queuing a React state updater. It may
    // execute after the refs below have advanced to the new selection.
    const allocationChanged = allocationsTotal !== previousAllocationsTotalRef.current;
    const previousSuggestion = previousSuggestedCashRef.current;
    setPaymentRows((previousRows) => {
      if (allocationsTotal <= 0 || previousRows.length === 0) return previousRows;
      const currentAmount = parseMoneyInput(previousRows[0].amount);
      const canApplySuggestion = allocationChanged
        || currentAmount === 0
        || currentAmount === previousSuggestion;
      if (!canApplySuggestion) return previousRows;
      return previousRows.map((row, index) =>
        index === 0 ? { ...row, amount: moneyInputValue(suggestedCash) } : row
      );
    });
    previousAllocationsTotalRef.current = allocationsTotal;
    previousSuggestedCashRef.current = suggestedCash;
  }, [allocationsTotal, retentionsTotal]);

  const hasSelectedCharges = Object.keys(selected).length > 0;
  const selectedChargeErrors = pendingCharges
    .filter((charge) => charge.id in selected)
    .map((charge) => {
      const amount = parseMoneyInput(selected[charge.id]);
      if (amount <= 0) return `Ingresá un importe para “${charge.description}”.`;
      if (amount > charge.saldoPendiente + 0.009) return `El importe de “${charge.description}” supera su saldo pendiente.`;
      return null;
    })
    .filter((message): message is string => Boolean(message));
  // El total aplicado puede superar lo asignado a comprobantes: el excedente
  // queda como saldo a favor. Lo que no puede pasar es que falte plata para
  // cubrir lo seleccionado.
  const allocationCoveredByPayment = !hasSelectedCharges || totalApplied - allocationsTotal > -0.01;
  const unallocatedSurplus = hasSelectedCharges ? Math.max(0, totalApplied - allocationsTotal) : 0;

  // Payment row helpers
  const addPaymentRow = () => {
    setPaymentRows(prev => [...prev, { id: newRowId(), method: "transferencia", methodOther: "", amount: "" }]);
  };
  const removePaymentRow = (idx: number) => {
    setPaymentRows(prev => prev.filter((_, i) => i !== idx));
  };
  const updatePaymentRow = (idx: number, field: keyof PaymentRow, value: string) => {
    setPaymentRows(prev => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  };

  // Allocation helpers
  const toggleCharge = (charge: PendingCharge, checked: boolean) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (checked) {
        next[charge.id] = moneyInputValue(charge.saldoPendiente);
      } else {
        delete next[charge.id];
      }
      return next;
    });
  };
  const updateChargeAmount = (chargeId: string, value: string) => {
    setSelected((prev) => ({ ...prev, [chargeId]: value }));
  };

  // Retention helpers
  const addRetention = () => {
    setRetentions((prev) => [...prev, { concepto: RETENTION_CONCEPTS[0], monto: "" }]);
  };
  const updateRetention = (index: number, field: keyof RetentionRow, value: string) => {
    setRetentions((prev) => prev.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  };
  const removeRetention = (index: number) => {
    setRetentions((prev) => prev.filter((_, i) => i !== index));
  };

  const { toast } = useToast();

  const registerPaymentMutation = useMutation({
    mutationFn: async () => {
      if (selectedChargeErrors.length > 0) throw new Error(selectedChargeErrors[0]);
      if (hasSelectedCharges && !allocationCoveredByPayment) {
        throw new Error("El total aplicado no alcanza para cubrir los comprobantes seleccionados.");
      }
      if (!cashArea) throw new Error("Elegí el área de Caja donde se registra este cobro.");

      const allocations = Object.entries(selected)
        .filter(([, amount]) => parseMoneyInput(amount) > 0)
        .map(([cargoId, amount]) => ({ cargoId, amount: moneyPayload(amount) }));

      const validRetentions = retentions
        .filter((row) => row.concepto && parseMoneyInput(row.monto) > 0)
        .map((row) => ({ concepto: row.concepto, monto: parseMoneyInput(row.monto) }));

      const activeRows = paymentRows.filter((row) => parseMoneyInput(row.amount) > 0);
      if (activeRows.length === 0) throw new Error("Ingresá al menos un monto");

      const paymentLines = activeRows.map((row) => ({
        amount: moneyPayload(row.amount),
        method: row.method === "otro" ? (row.methodOther.trim() || "Otro") : row.method,
      }));
      const resolvedMethods = paymentLines.map((line) =>
        PAYMENT_METHODS.find((method) => method.value === line.method)?.label || line.method
      );
      const payload = {
        // All payment methods are sent together so the server can persist one
        // accounting movement atomically with its allocations.
        amount: totalPaymentMethods.toFixed(2),
        payments: paymentLines,
        description: paymentDescription,
        reference: paymentReference || null,
        paymentMethod: resolvedMethods.length > 1 ? "varios" : paymentLines[0].method,
        date: paymentDate,
        allocations,
        retentions: validRetentions.length > 0 ? validRetentions : null,
        // Estaba en cuenta corriente porque no se había cobrado — este recibo
        // es el momento del cobro, así que necesita un área/turno de Caja real.
        area: cashArea,
      };
      const res=await apiRequest("POST", `/api/${pathSegment}/${entityId}/account/payment`, {...payload,paymentRequestId:qaOperationId(sessionStorage,operationScope,payload)});

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Error del servidor (${res.status})`);
      }
      const data = await res.json();
      return data?.id ?? null;
    },
    onSuccess: (firstMovementId) => {
      confirmQaOperation(sessionStorage,operationScope);
      queryClient.invalidateQueries({ queryKey: [`/api/${pathSegment}`, entityId, "account"] });
      queryClient.invalidateQueries({ queryKey: [`/api/${pathSegment}`, entityId, "account", "pending-charges"] });
      queryClient.invalidateQueries({ queryKey: ["/api/account-summary"] });
      queryClient.invalidateQueries({ queryKey: ["/api/account-movements/receipts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/cash/movements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/cash/shifts/current"] });
      onSuccess();
      onOpenChange(false);
      if (firstMovementId) {
        window.open(`/api/account-movements/${firstMovementId}/receipt-pdf`, "_blank");
      }
    },
    onError: (err: any) => {
      toast({
        title: "Error al registrar el pago",
        description: err?.message || "Intentá de nuevo o consultá con soporte.",
        variant: "destructive",
      });
    },
  });

  const canSubmit = totalPaymentMethods > 0
    && !!cashArea
    && selectedChargeErrors.length === 0
    && allocationCoveredByPayment
    && !registerPaymentMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] grid-cols-1 sm:max-w-2xl lg:max-w-4xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Registrar pago recibido</DialogTitle>
          <DialogDescription>
            {entityLabel} — Saldo actual: ${fmtMoney(Math.abs(balance))}
            {balance < 0 ? " a favor" : ""}
          </DialogDescription>
        </DialogHeader>

        {/* En pantallas anchas, comprobantes a la izquierda y cobro a la
            derecha aprovechan el ancho disponible en vez de apilar todo en
            una sola columna angosta con mucho scroll vertical. */}
        <div className="grid grid-cols-1 gap-4 py-2 lg:grid-cols-2 lg:items-start">
          {/* Comprobantes a cancelar */}
          {pendingCharges.length > 0 && (
            <div>
              <Label>Comprobantes con saldo pendiente</Label>
              <p className="text-xs text-muted-foreground mt-1">Los comprobantes ya pagados no aparecen para abonarlos nuevamente.</p>
              <div className="border rounded-md mt-1 divide-y max-h-56 lg:max-h-[26rem] overflow-y-auto">
                {pendingCharges.map((charge) => {
                  const isChecked = charge.id in selected;
                  return (
                    <div key={charge.id} className="flex items-center gap-3 p-2" data-testid={`row-pending-charge-${charge.id}`}>
                      <Checkbox
                        checked={isChecked}
                        onCheckedChange={(checked) => toggleCharge(charge, !!checked)}
                        data-testid={`checkbox-charge-${charge.id}`}
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm truncate" title={charge.description}>{charge.description}</p>
                        <AccountMovementReference movement={charge} />
                        <p className="text-xs text-muted-foreground">{formatDisplayDate(charge.date)} · Pendiente: ${fmtMoney(charge.saldoPendiente)}</p>
                      </div>
                      <Input
                         type="text"
                         inputMode="decimal"
                        className="w-28 shrink-0"
                        disabled={!isChecked}
                        value={selected[charge.id] ?? ""}
                        onChange={(e) => updateChargeAmount(charge.id, e.target.value)}
                        data-testid={`input-charge-amount-${charge.id}`}
                      />
                    </div>
                  );
                })}
              </div>
               {!hasSelectedCharges && (
                <p className="text-xs text-muted-foreground mt-1">Sin comprobantes seleccionados, el pago se aplicará como pago a cuenta general.</p>
              )}
               {selectedChargeErrors.map((message) => (
                 <p key={message} className="text-xs text-destructive mt-1">{message}</p>
               ))}
               {hasSelectedCharges && selectedChargeErrors.length === 0 && !allocationCoveredByPayment && (
                 <p className="text-xs text-destructive mt-1">
                   Total de comprobantes: ${fmtMoney(allocationsTotal)} · Total aplicado: ${fmtMoney(totalApplied)}
                 </p>
               )}
               {hasSelectedCharges && selectedChargeErrors.length === 0 && unallocatedSurplus > 0.009 && (
                 <p className="text-xs text-muted-foreground mt-1">
                   El excedente de ${fmtMoney(unallocatedSurplus)} quedará como saldo a favor.
                 </p>
               )}
            </div>
          )}

          <div className="space-y-4">
            {/* Formas de pago — múltiples rows */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <Label>Formas de pago</Label>
                <Button type="button" variant="ghost" size="sm" onClick={addPaymentRow} data-testid="button-add-payment-row">
                  <Plus className="h-3.5 w-3.5 mr-1" /> Agregar método
                </Button>
              </div>
              <div className="space-y-2">
                {paymentRows.map((row, idx) => (
                  <div key={row.id} className="flex flex-wrap items-end gap-2" data-testid={`row-payment-${idx}`}>
                    <div className="w-32 shrink-0">
                      <Label className="text-xs text-muted-foreground mb-1 block">Monto</Label>
                      <Input
                         type="text"
                         inputMode="decimal"
                         placeholder="0,00"
                        value={row.amount}
                        onChange={(e) => updatePaymentRow(idx, "amount", e.target.value)}
                        data-testid={`input-payment-amount-${idx}`}
                      />
                    </div>
                    <div className="flex-1 min-w-[140px]">
                      <Label className="text-xs text-muted-foreground mb-1 block">Método</Label>
                      <Select value={row.method} onValueChange={(v) => updatePaymentRow(idx, "method", v)}>
                        <SelectTrigger data-testid={`select-payment-method-${idx}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {paymentMethods.map((m) => (
                            <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {row.method === "otro" && (
                      <div className="flex-1 min-w-[140px]">
                        <Label className="text-xs text-muted-foreground mb-1 block">Especificar</Label>
                        <Input
                          placeholder="Ej: débito, criptos..."
                          value={row.methodOther}
                          onChange={(e) => updatePaymentRow(idx, "methodOther", e.target.value)}
                          data-testid={`input-payment-method-other-${idx}`}
                        />
                      </div>
                    )}
                    {paymentRows.length > 1 && (
                      <Button type="button" variant="ghost" size="icon" onClick={() => removePaymentRow(idx)} data-testid={`button-remove-payment-${idx}`}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Retenciones */}
            <div>
              <div className="flex items-center justify-between">
                <Label>Retenciones (opcional)</Label>
                <Button type="button" variant="ghost" size="sm" onClick={addRetention} data-testid="button-add-retention">
                  <Plus className="h-3.5 w-3.5 mr-1" /> Agregar
                </Button>
              </div>
              {retentions.length > 0 && (
                <div className="space-y-2 mt-1">
                  {retentions.map((r, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`row-retention-${i}`}>
                      <Select value={r.concepto} onValueChange={(v) => updateRetention(i, "concepto", v)}>
                        <SelectTrigger className="w-40" data-testid={`select-retention-concepto-${i}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RETENTION_CONCEPTS.map((c) => (
                            <SelectItem key={c} value={c}>{c}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                         type="text"
                         inputMode="decimal"
                        className="flex-1 min-w-[100px]"
                        placeholder="Monto"
                        value={r.monto}
                        onChange={(e) => updateRetention(i, "monto", e.target.value)}
                        data-testid={`input-retention-monto-${i}`}
                      />
                      <Button type="button" variant="ghost" size="icon" onClick={() => removeRetention(i)} data-testid={`button-remove-retention-${i}`}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Resumen de totales */}
             {(totalPaymentMethods > 0 || retentionsTotal > 0) && (
              <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
                 {paymentRows.filter((row) => parseMoneyInput(row.amount) > 0).map((row) => (
                  <div key={row.id} className="flex justify-between">
                    <span className="text-muted-foreground">
                      {PAYMENT_METHODS.find(m => m.value === row.method)?.label || row.methodOther || row.method}
                    </span>
                     <span className="tabular-nums">${fmtMoney(parseMoneyInput(row.amount))}</span>
                  </div>
                ))}
                 {(paymentRows.filter((row) => parseMoneyInput(row.amount) > 0).length > 1 || retentionsTotal > 0) && (
                  <div className="flex justify-between border-t pt-1">
                     <span className="text-muted-foreground font-medium">Medios de pago</span>
                     <span className="font-semibold tabular-nums">${fmtMoney(totalPaymentMethods)}</span>
                  </div>
                )}
                {retentionsTotal > 0 && (
                  <>
                    <div className="flex justify-between border-t pt-1">
                      <span className="text-muted-foreground">Retenciones</span>
                       <span className="tabular-nums">+${fmtMoney(retentionsTotal)}</span>
                    </div>
                    <div className="flex justify-between border-t pt-1">
                       <span className="text-muted-foreground font-medium">Total aplicado a la deuda</span>
                       <span className="font-semibold tabular-nums">${fmtMoney(totalApplied)}</span>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Fecha, área de Caja, referencia, descripción — franja completa,
            en 4 columnas cuando hay ancho para no apilarlas. */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-2">
          <div>
            <Label>Fecha</Label>
            <Input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              data-testid="input-cc-payment-date"
            />
          </div>
          <div>
            <Label>Área de Caja *</Label>
            <Select value={cashArea} onValueChange={setCashArea}>
              <SelectTrigger data-testid="select-cc-payment-area">
                <SelectValue placeholder="Elegir área..." />
              </SelectTrigger>
              <SelectContent>
                {cashAreas.map((a) => (
                  <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">Dónde se registra este cobro en Caja.</p>
          </div>
          <div className="col-span-2">
            <Label>Referencia (opcional)</Label>
            <Input
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="Nro. transferencia, cheque, etc."
              data-testid="input-cc-payment-reference"
            />
          </div>
          <div className="col-span-2 sm:col-span-4">
            <Label>Descripción</Label>
            <Input
              value={paymentDescription}
              onChange={(e) => setPaymentDescription(e.target.value)}
              placeholder="Ej: Pago por transferencia"
              data-testid="input-cc-payment-description"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            onClick={() => registerPaymentMutation.mutate()}
            disabled={!canSubmit}
            data-testid="button-confirm-cc-payment"
          >
            {registerPaymentMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {registerPaymentMutation.isPending ? "Guardando..." : "Confirmar pago"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
