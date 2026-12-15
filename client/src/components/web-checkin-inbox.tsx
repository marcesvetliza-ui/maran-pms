import { useState } from "react";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import type { WebCheckinInboxItem } from "@shared/webCheckin";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const states = {
  not_generated: "Sin generar",
  pending: "Pendiente",
  completed: "Completado",
  expired: "Vencido",
};

const empty = { name: "", code: "", room: "", from: "", to: "", status: "" };
const normalize = (value: string) => value.trim().toLocaleLowerCase("es-AR").normalize("NFD").replace(/\p{Diacritic}/gu, "");

export type WebCheckinFichaSelection = { reservationId: string; formId?: string | null };

function fichaUrl(selection: WebCheckinFichaSelection, download = false) {
  const params = new URLSearchParams();
  if (selection.formId) params.set("form", selection.formId);
  if (download) params.set("download", "1");
  const query = params.toString();
  return "/api/web-checkin/" + encodeURIComponent(selection.reservationId) + "/ficha.pdf" + (query ? "?" + query : "");
}

export function WebCheckinFicha({ selection, close }: { selection: WebCheckinFichaSelection | null; close: () => void }) {
  return <Dialog open={!!selection} onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-w-4xl">
      <DialogHeader>
        <DialogTitle>Ficha de Preingreso / Web Check-in</DialogTitle>
        <DialogDescription>Formulario declarado por el huésped. La verificación del ingreso se realiza en Recepción.</DialogDescription>
      </DialogHeader>
      {selection && <>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm"><a href={fichaUrl(selection, true)}>Descargar PDF</a></Button>
          <Button asChild size="sm" variant="outline"><a href={fichaUrl(selection)} target="_blank" rel="noreferrer">Abrir en otra pestaña</a></Button>
        </div>
        <iframe className="h-[55dvh] w-full rounded-md border" src={fichaUrl(selection)} title="Ficha de preingreso" />
      </>}
    </DialogContent>
  </Dialog>;
}

export function WebCheckinInbox({ items, loading, error, generate, view, busy }: {
  items: WebCheckinInboxItem[]; loading: boolean; error: boolean; generate: (row: WebCheckinInboxItem) => void;
  view?: (selection: WebCheckinFichaSelection) => void; busy: boolean;
}) {
  const [filters, setFilters] = useState(empty);
  const [visibleCount, setVisibleCount] = useState(40);
  const update = (key: keyof typeof filters, value: string) => {
    setFilters(current => ({ ...current, [key]: value }));
    setVisibleCount(40);
  };
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const search = normalize(filters.name).split(/\s+/).filter(Boolean);
  const filtered = invalidRange ? [] : items.filter(row => {
    const name = normalize(row.firstName + " " + row.lastName);
    return search.every(word => name.includes(word)) &&
      normalize(row.code).includes(normalize(filters.code)) &&
      normalize(row.roomNumber ?? "").includes(normalize(filters.room)) &&
      (!filters.from || row.checkInDate >= filters.from) &&
      (!filters.to || row.checkInDate <= filters.to) &&
      (!filters.status || row.status === filters.status);
  });
  const fields = [["name", "Nombre y apellido", "search"], ["code", "Código de reserva", "search"], ["room", "Habitación", "search"],
    ["from", "Llegada desde", "date"], ["to", "Llegada hasta", "date"]] as const;
  return <Card>
    <CardHeader><CardTitle className="text-lg">Bandeja de web check-in</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([key, label, type]) => <div key={key} className="min-w-0 space-y-1">
          <Label htmlFor={"wc-" + key}>{label}</Label>
          <Input id={"wc-" + key} type={type} value={filters[key]} onChange={event => update(key, event.currentTarget.value)} />
        </div>)}
        <div className="space-y-1">
          <Label htmlFor="wc-status">Estado</Label>
          <select id="wc-status" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={filters.status}
            onChange={event => update("status", event.currentTarget.value)}>
            <option value="">Todos</option>
            {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => { setFilters(empty); setVisibleCount(40); }}>Limpiar filtros</Button>
        {!loading && !error && <span role="status" className="text-sm text-muted-foreground">{filtered.length} {filtered.length === 1 ? "resultado" : "resultados"}</span>}
      </div>
      {invalidRange && <p role="alert" className="text-destructive">La fecha hasta debe ser igual o posterior a la fecha desde.</p>}
      {loading && <p role="status">Cargando web check-ins…</p>}
      {error && <p role="alert">No se pudo cargar la bandeja de web check-in.</p>}
      {!invalidRange && !loading && !error && !filtered.length && <p>No hay coincidencias para estos filtros.</p>}
      {!error && <ul className="space-y-2">
        {filtered.slice(0, visibleCount).map(row => <li key={row.formId ?? row.reservationId} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
          <div className="min-w-0 space-y-1 break-words">
            <p className="font-medium">{row.firstName} {row.lastName}</p>
            <p className="text-sm text-muted-foreground">{row.code} · {formatDisplayDate(row.checkInDate)} · {row.roomNumber ? "Hab. " + row.roomNumber : "Sin habitación asignada"}</p>
            {row.guestDetails?.dateOfBirth && <p className="text-sm">Nacimiento / cumpleaños: {formatDisplayDate(row.guestDetails.dateOfBirth)}</p>}
            {row.guestDetails?.vehicle && <p className="text-sm">Vehículo: {[row.guestDetails.vehicle.plate, row.guestDetails.vehicle.brand, row.guestDetails.vehicle.model, row.guestDetails.vehicle.color].filter(Boolean).join(" · ")}</p>}
            <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{states[row.status]}</Badge>
              {row.status === "completed" && row.completedAt && <span className="text-xs">{formatDisplayDateTime(row.completedAt)} (Argentina)</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {row.status === "completed" && view && <>
              <Button size="sm" variant="outline" onClick={() => view({ reservationId: row.reservationId, formId: row.formId })}>Ver ficha</Button>
              <Button size="sm" variant="outline" asChild><a href={fichaUrl(row, true)}>Descargar PDF</a></Button>
            </>}
            {row.canGenerate && <Button size="sm" variant="outline" disabled={busy} onClick={() => generate(row)}
              data-testid={"button-generate-link-" + row.reservationId}>
              {row.status === "pending" ? "Obtener enlace" : "Generar enlace"}
            </Button>}
          </div>
        </li>)}
      </ul>}
      {!error && filtered.length > visibleCount && <Button variant="outline" onClick={() => setVisibleCount(count => count + 40)}>Mostrar más resultados</Button>}
    </CardContent>
  </Card>;
}
