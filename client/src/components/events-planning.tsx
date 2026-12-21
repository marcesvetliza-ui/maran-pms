import { useMemo, useState } from "react";
import { addDays, addWeeks, format, isBefore, isSameDay, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, Users } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { activeEventRoom, eventHours, eventOccupiesDay, eventRoomNames, type PlanningRoom, type ScheduledEvent } from "@shared/eventPlanning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type PlanningEvent = ScheduledEvent & { id: string; name: string; contactName: string; attendees?: number | null; eventType: string; status: string; ncId?: number | null };
export type EventsPlanningData = { events: Record<string, PlanningEvent>; cellEvents: Record<string, Record<string, string[]>>; rooms?: PlanningRoom[] };
const statuses: Record<string, string> = { tentative: "Tentativo", confirmed: "Confirmado", in_progress: "En curso", completed: "Realizado", invoiced: "Facturado", cancelled: "Cancelado" };
const accents: Record<string, string> = { corporate: "border-l-blue-500", social: "border-l-fuchsia-500", wedding: "border-l-rose-500", conference: "border-l-indigo-500", meeting: "border-l-cyan-500", table_event: "border-l-orange-500" };
const normalized = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function EventsPlanning({ rooms, data, loading, error, onRetry, weekStart, onDateChange, onOpenEvent, onCreate, onNew }: {
  rooms: (PlanningRoom & { capacity?: number })[]; data?: EventsPlanningData; loading?: boolean; error?: boolean; onRetry?: () => void; weekStart: Date;
  onDateChange: (date: Date) => void; onOpenEvent: (id: string) => void; onCreate: (room: string, day: Date) => void; onNew: () => void;
}) {
  const mobile = useIsMobile();
  const [chosenView, setView] = useState<"week" | "agenda" | null>(null), [roomId, setRoom] = useState("all"), [status, setStatus] = useState("all"), [search, setSearch] = useState("");
  const view = chosenView || (mobile ? "agenda" : "week");
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const visibleRooms = rooms.filter(r => activeEventRoom(r) && (roomId === "all" || r.id === roomId));
  const matches = (event: PlanningEvent) => (status === "all" || event.status === status) && normalized(`${event.name} ${event.contactName}`).includes(normalized(search.trim()));
  const visibleEvents = Object.values(data?.events || {}).filter(event => matches(event) && (roomId === "all" || Object.values(data?.cellEvents[roomId] || {}).some(ids => ids.includes(event.id))));
  const sorted = (list: PlanningEvent[]) => [...list].sort((a, b) => `${a.startDate} ${a.startTime || "00:00"}`.localeCompare(`${b.startDate} ${b.startTime || "00:00"}`) || a.name.localeCompare(b.name));
  const card = (event: PlanningEvent, showRoom = false) => <button type="button" key={event.id} data-testid={`event-${event.id}`} onClick={() => onOpenEvent(event.id)}
    className={`w-full min-w-0 rounded-lg border border-l-4 bg-background p-2.5 text-left shadow-sm transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${accents[event.eventType] || "border-l-slate-500"}`}>
    <div className="flex items-start justify-between gap-2"><span className="break-words text-sm font-semibold leading-snug">{event.name}</span>{event.ncId && <span className="text-[10px] rounded bg-purple-100 text-purple-800 px-1">NC</span>}</div>
    <div className="flex items-center gap-1 mt-1.5 text-xs font-medium"><Clock3 className="h-3 w-3 shrink-0" />{eventHours(event)}</div>
    <p className="mt-1 text-xs text-muted-foreground">{eventRoomNames(event, rooms)}</p>
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]"><span className={`rounded-full px-2 py-0.5 ${event.status === "tentative" ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-muted text-foreground"}`}>{statuses[event.status] || event.status}</span>
      <span className="inline-flex items-center gap-1 text-muted-foreground"><Users className="h-3 w-3" />{event.attendees ?? "—"}</span></div>
  </button>;
  return <section aria-label="Planning de eventos" className="min-w-0 rounded-xl border bg-card shadow-sm overflow-hidden">
    <div className="p-4 sm:p-5 border-b space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="font-semibold text-xl flex items-center gap-2"><CalendarDays className="h-5 w-5 text-primary" />Planning de eventos</h1><p className="mt-1 text-sm text-muted-foreground">{visibleEvents.length} {visibleEvents.length === 1 ? "evento" : "eventos"} · {format(weekStart, "d MMM", { locale: es })} al {format(addDays(weekStart, 6), "d MMM yyyy", { locale: es })}</p></div><Button onClick={onNew} data-testid="button-new-event"><Plus className="h-4 w-4 mr-1" />Nuevo evento</Button></div>
      <div className="flex flex-wrap gap-2 items-center"><div className="flex items-center gap-1"><Button size="icon" variant="outline" aria-label="Semana anterior" onClick={() => onDateChange(addWeeks(weekStart, -1))}><ChevronLeft className="h-4 w-4" /></Button><Button variant="outline" onClick={() => onDateChange(startOfDay(new Date()))}>Hoy</Button><Button size="icon" variant="outline" aria-label="Semana siguiente" onClick={() => onDateChange(addWeeks(weekStart, 1))}><ChevronRight className="h-4 w-4" /></Button></div>
        <Input type="date" aria-label="Ir a fecha" value={format(weekStart, "yyyy-MM-dd")} className="w-auto" onChange={e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) onDateChange(new Date(e.target.value + "T12:00:00")); }} />
        <div className="flex rounded-lg border p-1 ml-auto"><Button size="sm" variant={view === "week" ? "secondary" : "ghost"} aria-pressed={view === "week"} onClick={() => setView("week")}>Semana</Button><Button size="sm" variant={view === "agenda" ? "secondary" : "ghost"} aria-pressed={view === "agenda"} onClick={() => setView("agenda")}>Agenda</Button></div></div>
      <div className="grid gap-2 sm:grid-cols-[minmax(180px,1fr)_200px_180px]"><Input aria-label="Buscar evento o contacto" placeholder="Buscar evento o contacto" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Filtrar por salón" className="h-10 rounded-md border bg-background px-3 text-sm min-w-0" value={roomId} onChange={e => setRoom(e.target.value)}><option value="all">Todos los salones</option>{rooms.filter(activeEventRoom).map(r => <option value={r.id} key={r.id}>{r.name}</option>)}</select>
        <select aria-label="Filtrar por estado" className="h-10 rounded-md border bg-background px-3 text-sm" value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todos los estados</option>{Object.entries(statuses).filter(([key]) => key !== "cancelled").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
    </div>
    {error ? <div role="alert" className="p-6 text-center"><p>No se pudo cargar el planning. La disponibilidad no está confirmada.</p><Button variant="outline" className="mt-3" onClick={onRetry}>Volver a intentar</Button></div> : loading ? <p role="status" className="p-8 text-center text-muted-foreground">Cargando eventos…</p> : view === "agenda" ? <div className="p-3 sm:p-5 space-y-5" data-testid="events-agenda">
      {days.map(day => { const list = sorted(visibleEvents.filter(event => eventOccupiesDay(event, format(day, "yyyy-MM-dd"))));return <section key={day.toISOString()}><h2 className={`mb-2 text-sm font-semibold first-letter:uppercase ${isSameDay(day, new Date()) ? "text-primary" : ""}`}>{format(day, "EEEE d 'de' MMMM", { locale: es })}{isSameDay(day, new Date()) ? " · Hoy" : ""}</h2><div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{list.length ? list.map(event => card(event, true)) : <p className="text-sm text-muted-foreground py-2">Sin eventos</p>}</div></section>; })}
    </div> : <div className="overflow-x-auto" data-testid="events-week"><table className="w-full border-collapse min-w-[1080px]"><thead><tr className="bg-muted/50"><th className="text-left p-3 w-40 sticky left-0 bg-card z-10 border-b">Salón</th>{days.map(day => <th key={day.toISOString()} className={`border-b border-l p-3 min-w-[134px] text-center ${isSameDay(day, new Date()) ? "bg-primary/5 text-primary" : ""}`}><span className="block text-xs uppercase font-medium">{format(day, "EEE", { locale: es })}</span><span className="text-lg font-semibold">{format(day, "d")}</span></th>)}</tr></thead>
      <tbody>{visibleRooms.map(room => <tr key={room.id}><th scope="row" className="sticky left-0 z-10 bg-card border-b p-3 text-left align-top"><span className="text-sm font-medium">{room.name}</span><span className="block text-xs text-muted-foreground mt-1">{room.status === "maintenance" ? "En mantenimiento" : room.capacity ? `Hasta ${room.capacity} personas` : ""}</span></th>{days.map(day => { const date = format(day, "yyyy-MM-dd"), ids = data?.cellEvents[room.id]?.[date] || [], list = sorted(ids.map(id => data?.events[id]).filter((e): e is PlanningEvent => Boolean(e && matches(e))));return <td key={date} className={`align-top border-b border-l p-1.5 ${isSameDay(day, new Date()) ? "bg-primary/[0.03]" : ""}`}><div className="space-y-1.5">{list.map(event => card(event))}<Button type="button" variant="ghost" className="w-full h-9 text-xs text-muted-foreground" aria-label={`Nuevo evento en ${room.name} el ${format(day, "d/M")}`} disabled={isBefore(startOfDay(day), startOfDay(new Date())) || room.status === "maintenance"} onClick={() => onCreate(room.id, day)}><Plus className="h-3 w-3 mr-1" />Agregar</Button></div></td>; })}</tr>)}</tbody></table>{!visibleRooms.length && <p className="p-6 text-muted-foreground">No hay salones para ese filtro.</p>}</div>}
    <p className="border-t px-4 py-3 text-xs text-muted-foreground">Un mismo evento puede aparecer en varios salones. Los horarios se verifican al guardar.</p>
  </section>;
}
