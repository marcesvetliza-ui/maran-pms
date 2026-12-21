import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { applyTenderRectificationInput, tenderMethodLabels as labels } from "@shared/partialCashRectification";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const money = (n: number) => n.toLocaleString("es-AR", { style: "currency", currency: "ARS" });
async function post(url: string, body: unknown) { return (await apiRequest("POST", url, body)).json(); }
function ExpectedChange({ before, after }: { before: Record<string, number>; after: Record<string, number> }) {
  return <div className="space-y-1">{Object.keys(labels).filter(m => before[m] !== after[m]).map(m => <p key={m}>{labels[m]} esperado: {money(before[m] / 100)} → {money(after[m] / 100)}</p>)}</div>;
}
export function CashTenderRectification({ invoiceId, method, onSaved }: { invoiceId: number; method: string; onSaved: () => void }) {
  const key = `cash-tender-rectification:${invoiceId}`;
  const [pending, setPending] = useState<any>(() => {
    try { const raw = JSON.parse(sessionStorage.getItem(key) || "null"); return raw ? applyTenderRectificationInput.safeParse(raw).success ? raw : { damaged: true } : null; }
    catch { return { damaged: true }; }
  });
  const [open, setOpen] = useState(Boolean(pending)), [reason, setReason] = useState(""), [evidenceRef, setEvidence] = useState("");
  const [preview, setPreview] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [undo, setUndo] = useState<any>(null), [undoReason, setUndoReason] = useState("");
  const inFlight = useRef(false);
  const history = useQuery<any[]>({ queryKey: ["/api/billing/invoices", invoiceId, "tender-rectifications"], enabled: open,
    queryFn: async () => (await apiRequest("GET", `/api/billing/invoices/${invoiceId}/tender-rectifications`)).json() });
  async function review() {
    setBusy(true); setError("");
    try { setPreview(await post(`/api/billing/invoices/${invoiceId}/tender-rectification/preview`, { method, reason: reason.trim(), evidenceRef: evidenceRef.trim() })); }
    catch (e) { setError(parseApiError(e)); setPreview(null); } finally { setBusy(false); }
  }
  async function confirm() {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setError("");
    try {
      const body = pending || { operationId: crypto.randomUUID(), previewHash: preview.previewHash, method: preview.newMethod, reason: preview.reason, evidenceRef: preview.evidenceRef };
      sessionStorage.setItem(key, JSON.stringify(body)); setPending(body);
      const result = await post(`/api/billing/invoices/${invoiceId}/tender-rectification`, body);
      sessionStorage.removeItem(key); setPending(null); setPreview(null);
      if (result.reversed) { setError("La operación ya fue aplicada y deshecha. Revisá su historial."); await history.refetch(); return; }
      onSaved();
    } catch (e) {
      const message = parseApiError(e); setError(message);
      if (message.includes("Volvé a revisar") || message.includes("ya tiene una rectificación")) { sessionStorage.removeItem(key); setPending(null); setPreview(null); }
    } finally { setBusy(false); inFlight.current = false; }
  }
  async function reviewUndo(operationId: string) {
    setBusy(true); setError("");
    try { setUndo({ ...await post(`/api/billing/tender-rectifications/${operationId}/undo/preview`, {}), id: operationId }); }
    catch (e) { setError(parseApiError(e)); } finally { setBusy(false); }
  }
  async function confirmUndo() {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setError("");
    // The same UUID stays attached to the preview after a lost response.
    const attempt = undo.operationId || crypto.randomUUID(); setUndo({ ...undo, operationId: attempt });
    try { await post(`/api/billing/tender-rectifications/${undo.id}/undo`, { operationId: attempt, previewHash: undo.previewHash, reason: undoReason.trim() }); setUndo(null); onSaved(); }
    catch (e) { setError(parseApiError(e)); } finally { setBusy(false); inFlight.current = false; }
  }
  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>Rectificar medio en un turno cerrado</Button>;
  return <div className="space-y-3 rounded border p-3">
    <h3 className="font-medium">Rectificación administrativa, total o parcial</h3>
    <p className="text-xs text-muted-foreground">Separa el importe de esta factura del cobro original. Conserva el total cobrado, la fecha, el turno y el cierre original. El resto mantiene su medio. No genera factura, devolución ni cobro nuevo.</p>
    <p className="text-xs text-muted-foreground">El efectivo contado original y las rendiciones no se modifican. La rectificación muestra el esperado corregido; no inventa un nuevo conteo físico.</p>
    {pending?.damaged ? <p role="alert">La operación guardada requiere revisión antes de volver a rectificar.</p> : <>
      <fieldset disabled={busy || Boolean(pending)} className="space-y-2">
        <label className="block text-sm">Motivo de la corrección parcial<Input aria-label="Motivo de la corrección parcial" value={reason} maxLength={1000} onChange={e => { setReason(e.target.value); setPreview(null); }} /></label>
        <label className="block text-sm">Referencia de comprobación<Input aria-label="Referencia de la corrección parcial" placeholder="Confirmación de recepción, control del recibo…" value={evidenceRef} maxLength={500} onChange={e => { setEvidence(e.target.value); setPreview(null); }} /></label>
      </fieldset>
      {!pending && <Button variant="outline" disabled={busy || reason.trim().length < 5 || evidenceRef.trim().length < 3} onClick={() => void review()}>Revisar corrección parcial</Button>}
      {preview && !pending && <div className="space-y-2 text-sm">
        <p>Turno #{preview.shiftNumber} · revisión {preview.revision}</p>
        <p>Cobro original: {money(preview.receiptTotal)}. Importe de esta factura: <strong>{money(preview.amount)}</strong>.</p>
        <p>{labels[preview.oldMethod]} → {labels[preview.newMethod]}. Resto conservado: {money(preview.remainingAmount)}.</p>
        <ExpectedChange before={preview.before} after={preview.after} />
        <Button disabled={busy || method !== preview.newMethod} onClick={() => void confirm()}>Confirmar rectificación parcial</Button>
      </div>}
      {pending && <><p className="text-sm">Operación pendiente: {labels[pending.method]}. Motivo: {pending.reason}</p><Button disabled={busy} onClick={() => void confirm()}>Reintentar la misma rectificación parcial</Button></>}
    </>}
    {history.isError && <p role="alert">No se pudo consultar el historial de rectificaciones.</p>}
    {history.data?.map(row => <div key={row.operation_id} className="rounded border p-2 text-sm">
      <p>{row.kind === "undo" ? "Reversión" : "Rectificación"}: {money(Number(row.amount))} · {labels[row.old_method]} → {labels[row.new_method]}</p><p>{row.reason}</p>
      {row.kind === "apply" && !row.reversed_at && <Button variant="outline" disabled={busy || Boolean(pending)} onClick={() => void reviewUndo(row.operation_id)}>Revisar cómo deshacer</Button>}
    </div>)}
    {undo && <div className="space-y-2 text-sm"><p>Al deshacer se conserva el total y se restaura la clasificación previa.</p><ExpectedChange before={undo.before} after={undo.after} />
      <label>Motivo para deshacer<Input aria-label="Motivo para deshacer la rectificación" disabled={busy || Boolean(undo.operationId)} value={undoReason} onChange={e => setUndoReason(e.target.value)} /></label>
      <Button disabled={busy || undoReason.trim().length < 5} onClick={() => void confirmUndo()}>{undo.operationId ? "Reintentar la misma reversión" : "Confirmar deshacer rectificación"}</Button></div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
export function CashTenderRectificationHistory({ shiftId, enabled = true }: { shiftId: string; enabled?: boolean }) {
  const { data, error } = useQuery<any[]>({ queryKey: ["/api/cash/shifts", shiftId, "tender-rectifications"], enabled, queryFn: async () => (await apiRequest("GET", `/api/cash/shifts/${shiftId}/tender-rectifications`)).json() });
  if (!enabled) return null;
  if (error) return <p role="alert">No se pudieron consultar las rectificaciones de medios de este cierre.</p>;
  if (!data?.length) return null;
  return <section className="rounded border border-amber-500 p-3 space-y-2"><h3 className="font-semibold">Rectificaciones de medios — cierre original conservado</h3>
    <p className="text-sm">Los movimientos muestran la clasificación rectificada. El conteo original no se modifica ni se suma nuevamente este ajuste.</p>
    {data.map(row => <div key={row.operation_id} className="text-sm"><p>Revisión {row.revision} · {row.operator} · {row.kind === "undo" ? "Reversión" : "Corrección"}</p>
      <p>{money(Number(row.amount))}: {labels[row.old_method]} → {labels[row.new_method]}. Resto: {money(Number(row.remaining_amount))}.</p><p>{row.reason} · {row.evidence_ref}</p>
      <ExpectedChange before={row.expected_before} after={row.expected_after} />
    </div>)}
  </section>;
}
