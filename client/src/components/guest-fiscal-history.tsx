import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDisplayDate } from "@shared/date-display";
import { fmtMoney } from "@/lib/utils";
import type { GuestHistoryDocument } from "@shared/guestHistory";

const names: Record<string, string> = { FA: "Factura A", FB: "Factura B", FC: "Factura C", FT: "Factura T", FM: "Factura MiPyme A", FMB: "Factura MiPyme B", cierre_habitacion: "Cierre de habitación", NCA: "Nota de crédito A", NCB: "Nota de crédito B", NCC: "Nota de crédito C", NCT: "Nota de crédito T", NCM: "Nota de crédito MiPyme A", NCMB: "Nota de crédito MiPyme B", NDA: "Nota de débito A", NDB: "Nota de débito B", NDC: "Nota de débito C", NDT: "Nota de débito T" };
function documentLabel(doc: GuestHistoryDocument) {
  return `${names[doc.type] || doc.type} ${String(doc.pointOfSale).padStart(4, "0")}-${String(doc.number).padStart(8, "0")}`;
}
export function GuestFiscalHistory({ documents }: { documents: GuestHistoryDocument[] }) {
  return <section className="space-y-2 border-t pt-3" aria-label="Comprobantes de la estadía">
    <h5 className="font-semibold text-sm">Comprobantes de la estadía</h5>
    <p className="text-xs text-muted-foreground">Las facturas y notas de crédito conservan su historial, aunque cambie el destinatario o no quede deuda pendiente.</p>
    {documents.length === 0 ? <p className="text-sm text-muted-foreground">No hay comprobantes vinculados a esta estadía.</p> : documents.map(doc => {
      const original = documents.find(candidate => candidate.id === doc.originalInvoiceId && candidate.reservationId === doc.reservationId);
      return <div key={doc.id} className="rounded border p-3 space-y-1 text-xs" data-testid={`guest-history-invoice-${doc.id}`}>
        <div className="flex flex-wrap justify-between gap-2">
          <strong>{documentLabel(doc)}</strong>
          <Badge variant="outline">{({ emitida: "Emitida", anulada: "Anulada", parcial: "Parcial", autorizacion_pendiente: "Autorización pendiente", descartada: "Descartada" } as Record<string, string>)[doc.status] || doc.status}</Badge>
        </div>
        <p>{formatDisplayDate(doc.date)} · {doc.recipient}</p>
        <p>Importe: {doc.type.startsWith("NC") ? "−" : ""}${fmtMoney(doc.amount)}</p>
        {original && <p>{doc.type.startsWith("NC") || doc.type.startsWith("ND") ? "Sobre" : "Reemplaza a"}: {documentLabel(original)}</p>}
        <Button size="sm" variant="outline" asChild><a href={`/api/billing/invoices/${doc.id}/pdf`} target="_blank" rel="noreferrer">Ver {documentLabel(doc)}</a></Button>
      </div>;
    })}
  </section>;
}
