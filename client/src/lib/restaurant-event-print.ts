import { apiRequest } from "./queryClient";
import { formatHotelDateTime } from "./hotelTime";

type Amount = string | number;
export type EventPrintBooking = {
  reservation_id: string;
  guestName: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  includes?: string | null;
  status: string;
  adults: number;
  children: number;
  tables: { id: string; number: string | number }[];
  contracted_total: Amount;
  advances: Amount;
  orderId?: string | null;
  orderStatus?: string | null;
  orderTotal?: Amount | null;
  serviceTotal?: Amount | null;
  advanceApplied?: Amount | null;
};
export type EventPrintDetail = {
  event: {
    id: string;
    name: string;
    date: string;
    time: string;
    endDate?: string;
    endTime?: string;
    areaName: string;
    includes?: string;
  };
  bookings: EventPrintBooking[];
};
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (cents: number) => new Intl.NumberFormat("es-AR", {
  style: "currency", currency: "ARS", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(cents / 100);
const natural = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const dateLabel = (date: string) => date.split("-").reverse().join("/");
function cents(value: Amount) {
  const n = (typeof value !== "string" && typeof value !== "number") ||
    (typeof value === "string" && !value.trim()) ? NaN : Number(value);
  const result = Math.round(n * 100);
  if (!Number.isFinite(n) || n < 0 || !Number.isSafeInteger(result))
    throw Error("Hay importes incompletos en el evento. Actualizá sus datos antes de imprimir.");
  return result;
}
const states: Record<string, string> = {
  pending: "Pendiente", confirmed: "Confirmada", check_in: "En servicio",
  seated: "En servicio", completed: "Finalizada", historical: "Histórica",
};

/** One row per reservation: a booking spanning several tables is never multiplied. */
export function eventReservationPrintModel(detail: EventPrintDetail) {
  if (!detail.event?.id || !Array.isArray(detail.bookings))
    throw Error("No se pudo recuperar la planilla completa del evento.");
  const ids = new Set<string>();
  const rows = detail.bookings.filter(b => !["cancelled", "no_show"].includes(b.status)).map(b => {
    if (!b.reservation_id || ids.has(b.reservation_id) || !Array.isArray(b.tables) ||
      !Number.isSafeInteger(b.adults) || b.adults < 0 || !Number.isSafeInteger(b.children) || b.children < 0)
      throw Error("Hay reservas incompletas o repetidas. Actualizá el evento antes de imprimir.");
    ids.add(b.reservation_id);
    const tables = [...new Map(b.tables.map(t => [t.id, t])).values()]
      .sort((a, z) => natural.compare(String(a.number), String(z.number)));
    const contracted = cents(b.contracted_total), advances = cents(b.advances);
    const closed = b.orderStatus === "closed";
    const orderTotal = b.orderTotal == null ? null : cents(b.orderTotal);
    // Match the reservation card: closed orders store the settlement net of
    // applied advances. Preserve any advance left in the customer's favor.
    const total = closed
      ? b.serviceTotal != null ? cents(b.serviceTotal) : (orderTotal ?? 0) + cents(b.advanceApplied ?? b.advances)
      : orderTotal ?? contracted;
    const balance = total - advances - (closed ? orderTotal ?? 0 : 0);
    return { ...b, tables, contracted, advances, balance,
      tableLabel: tables.length ? tables.map(t => String(t.number)).join(" + ") : "Sin mesa asignada",
      assignmentKey: JSON.stringify(tables.map(t => t.id).sort()),
      stateLabel: b.orderStatus === "closed" ? "Cuenta cerrada" : states[b.status] || b.status,
      persons: b.adults + b.children };
  }).sort((a, b) => Number(!a.tables.length) - Number(!b.tables.length) ||
    natural.compare(a.tableLabel, b.tableLabel) || natural.compare(a.guestName, b.guestName) ||
    natural.compare(a.reservation_id, b.reservation_id));
  const assignments = new Map<string, { label: string; reservations: number; adults: number; children: number; persons: number }>();
  const totals = { reservations: rows.length, adults: 0, children: 0, persons: 0,
    contracted: 0, advances: 0, pending: 0, credit: 0, unassigned: 0 };
  for (const row of rows) {
    totals.adults += row.adults; totals.children += row.children; totals.persons += row.persons;
    totals.contracted += row.contracted; totals.advances += row.advances;
    totals.pending += Math.max(0, row.balance); totals.credit += Math.max(0, -row.balance);
    if (!row.tables.length) totals.unassigned += row.persons;
    const assignment = assignments.get(row.assignmentKey) || {
      label: row.tableLabel, reservations: 0, adults: 0, children: 0, persons: 0,
    };
    assignment.reservations++; assignment.adults += row.adults;
    assignment.children += row.children; assignment.persons += row.persons;
    assignments.set(row.assignmentKey, assignment);
  }
  return { rows, totals, assignments: [...assignments.values()], excluded: detail.bookings.length - rows.length };
}

export function eventReservationsPrintHtml(detail: EventPrintDetail, generatedAt = new Date()) {
  const model = eventReservationPrintModel(detail), { event } = detail, { totals } = model;
  const note = (value: unknown) => escape(value).replace(/\r?\n/g, "<br>");
  const rows = model.rows.map(b => `<tr>
    <td>${escape(b.tableLabel)}</td>
    <td><strong>${escape(b.guestName)}</strong>${b.phone ? `<br>${escape(b.phone)}` : ""}${b.email ? `<br>${escape(b.email)}` : ""}</td>
    <td class="count"><strong>${b.persons}</strong><br><small>${b.adults} adultos · ${b.children} niños</small></td>
    <td class="amount">${escape(money(b.contracted))}</td><td class="amount">${escape(money(b.advances))}</td>
    <td class="amount">${b.balance < 0 ? `A favor<br>${escape(money(-b.balance))}` : escape(money(b.balance))}</td>
    <td>${escape(b.stateLabel)}</td>
    <td class="notes">${note(b.notes || "—")}${b.includes && b.includes !== event.includes ? `<br><strong>Incluye:</strong> ${note(b.includes)}` : ""}</td>
  </tr>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Reservas — ${escape(event.name)} — ${escape(dateLabel(event.date))}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; } body { font: 11px Arial,sans-serif; color:#111; margin:0; }
    main { padding:16px; } h1 { font-size:20px; margin:0 0 6px; } h2 { font-size:14px; margin:20px 0 8px; }
    p { margin:5px 0; } .muted, small { color:#444; } .summary { display:flex; flex-wrap:wrap; gap:8px 20px; padding:10px 0; margin:10px 0; border-block:1px solid #777; }
    table { width:100%; border-collapse:collapse; table-layout:fixed; } th,td { border:1px solid #aaa; padding:6px; vertical-align:top; overflow-wrap:anywhere; }
    th { background:#eee; text-align:left; } thead { display:table-header-group; } tr { break-inside:avoid; }
    .amount { text-align:right; } .count { text-align:center; } small { font-size:10px; } .notes { white-space:normal; }
    .assignments { max-width:650px; } .toolbar { padding:12px 16px; background:#eee; } button { padding:8px 14px; cursor:pointer; }
    footer { margin-top:14px; border-top:1px solid #aaa; padding-top:8px; } .empty { padding:16px; border:1px solid #aaa; }
    @media print { .toolbar { display:none; } main { padding:0; } }
  </style></head><body><div class="toolbar"><button onclick="window.print()">Imprimir / Guardar PDF</button></div><main>
  <p class="muted">Restaurant · Planilla de reservas de evento</p><h1>${escape(event.name)}</h1>
  <p>${escape(dateLabel(event.date))} · ${escape(event.time)}${event.endTime ? ` a ${escape(event.endTime)}` : ""}${event.endDate && event.endDate !== event.date ? ` (finaliza ${escape(dateLabel(event.endDate))})` : ""} · ${escape(event.areaName)}</p>
  ${event.includes ? `<p><strong>Incluye:</strong> ${note(event.includes)}</p>` : ""}
  <p class="muted">Actualizado al ${escape(formatHotelDateTime(generatedAt))}</p>
  <div class="summary"><span><strong>${totals.reservations}</strong> reservas</span><span><strong>${totals.adults}</strong> adultos</span><span><strong>${totals.children}</strong> niños</span><span><strong>${totals.persons}</strong> comensales</span><span><strong>${totals.unassigned}</strong> sin mesa asignada</span></div>
  ${model.rows.length ? `<table><colgroup><col style="width:9%"><col style="width:18%"><col style="width:10%"><col style="width:10%"><col style="width:10%"><col style="width:10%"><col style="width:9%"><col style="width:24%"></colgroup><thead><tr><th>Mesa(s)</th><th>Titular / contacto</th><th>Comensales</th><th>Menú contratado</th><th>Anticipos</th><th>Saldo actual</th><th>Estado</th><th>Observaciones</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="empty">No hay reservas vigentes para este evento.</p>`}
  <div class="summary"><span>Menú contratado: <strong>${escape(money(totals.contracted))}</strong></span><span>Anticipos: <strong>${escape(money(totals.advances))}</strong></span><span>Saldo pendiente: <strong>${escape(money(totals.pending))}</strong></span>${totals.credit ? `<span>A favor: <strong>${escape(money(totals.credit))}</strong></span>` : ""}</div>
  ${model.assignments.length ? `<h2>Comensales por mesa o conjunto de mesas</h2><table class="assignments"><thead><tr><th>Mesa(s)</th><th>Reservas</th><th>Adultos</th><th>Niños</th><th>Comensales</th></tr></thead><tbody>${model.assignments.map(a => `<tr><td>${escape(a.label)}</td><td>${a.reservations}</td><td>${a.adults}</td><td>${a.children}</td><td><strong>${a.persons}</strong></td></tr>`).join("")}</tbody></table>` : ""}
  <footer><p>Los comensales de una reserva con varias mesas se cuentan una sola vez, sin distribuirlos automáticamente entre ellas.</p>
  <p>Menú contratado no incluye consumos adicionales. El saldo considera el total actual menos anticipos y el importe liquidado al cierre. Las deudas derivadas a cuenta corriente se consultan en dicha cuenta.</p>
  <p>Reservas canceladas o no show excluidas: ${model.excluded}. Planilla informativa; no es un comprobante de cobro.</p></footer>
  </main><script>window.onload=function(){window.focus();window.print();};<\/script></body></html>`;
}

/** Only reads the existing detail endpoint; printing never collects, invoices or assigns tables. */
export async function printRestaurantEventReservations(eventId: string) {
  const target = window.open("", "_blank");
  if (!target) throw Error("Habilitá las ventanas emergentes para imprimir la planilla.");
  try {
    target.opener = null;
    target.document.title = "Preparando planilla de reservas";
    target.document.body.textContent = "Actualizando reservas, mesas y saldos…";
    const response = await apiRequest("GET", `/api/restaurant/events/${encodeURIComponent(eventId)}`);
    const detail: EventPrintDetail = await response.json();
    if (detail.event?.id !== eventId) throw Error("El detalle recibido no corresponde al evento elegido.");
    const html = eventReservationsPrintHtml(detail);
    if (target.closed) return;
    target.document.open(); target.document.write(html); target.document.close();
  } catch (error) {
    target.close();
    throw error;
  }
}
