import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import {
  PurchaseRemitoEditor,
  type RemitoDraft,
} from "./purchase-remito-editor";

export type PurchaseStockDecision = {
  valid: boolean;
  body?: Record<string, unknown>;
};
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

export function PurchaseInvoiceStockCorrection({
  invoiceId,
  expectedVersion,
  mode,
  items = [],
  warehouses = [],
  onChange,
}: {
  invoiceId: number;
  expectedVersion?: string | null;
  mode: "edit" | "annul";
  items?: any[];
  warehouses?: any[];
  onChange: (value: PurchaseStockDecision) => void;
}) {
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<RemitoDraft | null>(null);
  const query = useQuery<any>({
    queryKey: ["/api/purchase-invoices", invoiceId, "stock-correction", mode],
    queryFn: async () =>
      (await apiRequest("GET", `/api/purchase-invoices/${invoiceId}`)).json(),
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 0,
    retry: false,
  });
  const snapshot = query.data;
  const matches =
    Number(snapshot?.id) === invoiceId &&
    typeof snapshot?.metadata_version === "string";
  const stale =
    !!expectedVersion && snapshot?.metadata_version !== expectedVersion;
  const paid =
    mode === "annul" &&
    (!!snapshot?.ordenesPago?.length ||
      ["pagado", "parcial"].includes(snapshot?.estado));
  const valid =
    matches &&
    !query.isFetching &&
    !query.error &&
    !stale &&
    !paid &&
    reason.trim().length >= 5 &&
    (mode === "annul"
      ? !snapshot.stockImpact?.active || !!action
      : !!action && !!draft?.valid && !!draft.stockItems);
  useEffect(() => {
    onChange({
      valid,
      body: valid
        ? {
            stockAction: action || "keep",
            reason: reason.trim(),
            expectedPurchaseVersion: snapshot.metadata_version,
            ...(mode === "edit" ? { stockItems: draft?.stockItems } : {}),
          }
        : undefined,
    });
  }, [valid, action, reason, snapshot, draft, mode, onChange]);
  if (query.isFetching)
    return <p role="status">Cargando artículos y movimientos de la compra…</p>;
  if (query.error || !matches || stale)
    return (
      <p role="alert" className="text-sm text-destructive">
        {query.error
          ? parseApiError(query.error)
          : "El comprobante cambió. Cerrá y volvé a abrirlo antes de confirmar."}
      </p>
    );
  return (
    <section
      className="space-y-3 rounded-xl border p-3"
      aria-label="Decisión sobre stock de la compra"
    >
      {paid && (
        <p role="alert" className="text-sm text-destructive">
          Hay pagos o compensaciones vinculados. Revisá primero su aplicación
          antes de anular. Podés editar la factura conservando los pagos.
        </p>
      )}
      {(mode === "edit" || snapshot.stockImpact?.active) && (
        <>
          <Label className="block space-y-1">
            Qué hacer con el stock
            <select
              aria-label="Qué hacer con el stock"
              className={selectClass}
              value={action}
              onChange={(e) => setAction(e.target.value)}
            >
              <option value="">Elegí una opción</option>
              <option value="keep">Conservar el stock actual</option>
              <option value={mode === "edit" ? "adjust" : "reverse"}>
                {mode === "edit"
                  ? "Actualizar stock por la diferencia"
                  : "Revertir el ingreso de stock de esta compra"}
              </option>
            </select>
          </Label>
          {mode === "annul" && (
            <>
              <p className="text-sm">
                Se conservarán la factura anulada y los movimientos originales.
                Si revertís el ingreso, se registrará la referencia de esta
                factura; si las existencias no alcanzan, no se guardará la
                anulación.
              </p>
              <ul className="max-h-40 overflow-y-auto text-sm">
                {snapshot.articleLines?.map((line: any) => (
                  <li key={line.id}>
                    {line.item_name}: {line.quantity}{" "}
                    {line.input_unit || line.stock_unit} ·{" "}
                    {line.warehouse_name || "Depósito no identificado"}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {mode === "annul" && action === "keep" && (
        <p className="text-sm text-muted-foreground">
          La mercadería seguirá disponible. Si volvés a cargar la compra, evitá
          ingresar nuevamente esa misma mercadería al stock.
        </p>
      )}
      {mode === "edit" && (
        <PurchaseRemitoEditor
          key={invoiceId}
          snapshot={snapshot}
          items={items}
          warehouses={warehouses}
          onChange={setDraft}
          documentKind="factura"
          adjustStock={action === "adjust"}
        />
      )}
      {mode === "edit" && (
        <p className="text-sm text-muted-foreground">
          Revisá también los importes e impuestos del comprobante antes de
          guardar.
        </p>
      )}
      <Label className="block space-y-1">
        Motivo de la corrección o anulación
        <Textarea
          aria-label="Motivo de la corrección o anulación"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={1000}
        />
      </Label>
    </section>
  );
}
