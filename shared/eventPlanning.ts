import { z } from "zod";

export type PlanningRoom = { id: string; name: string; componentRoomIds?: string[] | null; isActive?: string | boolean | null; status?: string };
export type ScheduledEvent = { id?: string; eventRoomId: string; eventRoomIds?: string[] | null; startDate: string; endDate: string; startTime?: string | null; endTime?: string | null; status?: string };
export const eventRoomSelection = z.array(z.string().trim().min(1).max(200)).min(1, "Seleccioná al menos un salón").max(30).refine(ids => new Set(ids).size === ids.length, "Hay salones repetidos");
export const activeEventRoom = (r: PlanningRoom) => r.isActive === undefined || r.isActive === true || r.isActive === "true";
const roomName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(salon|ala)\b/g, "").replace(/\s+/g, " ").trim();
export function parqueUrquizaParts(rooms: PlanningRoom[]) {
  const find = (name: string) => rooms.filter(r => activeEventRoom(r) && roomName(r.name) === name);
  const mitre = find("mitre"), rivadavia = find("rivadavia");
  return mitre.length === 1 && rivadavia.length === 1 ? [mitre[0].id, rivadavia[0].id] : [];
}
export const isParqueUrquiza = (room: PlanningRoom) => roomName(room.name) === "parque urquiza";
export const selectedEventRoomIds = (event: Pick<ScheduledEvent, "eventRoomId" | "eventRoomIds">) => event.eventRoomIds?.length ? event.eventRoomIds : [event.eventRoomId];
export function eventRoomResources(ids: string[], rooms: PlanningRoom[], strict = false) {
  const expand = (id: string, path: string[]): string[] => {
    const room = rooms.find(r => r.id === id);
    if (path.includes(id)) throw new Error("La configuración de salones combinados tiene un ciclo. Revisá el catálogo.");
    if (!room) { if (strict) throw new Error("Uno de los salones no está disponible para reservar."); return [id]; }
    if (strict && (!activeEventRoom(room) || room.status === "maintenance")) throw new Error("Uno de los salones está inactivo o en mantenimiento.");
    const components = room.componentRoomIds?.length ? room.componentRoomIds : isParqueUrquiza(room) ? parqueUrquizaParts(rooms) : [];
    if (isParqueUrquiza(room) && components.length !== 2) throw new Error("Parque Urquiza requiere identificar un único salón Mitre y un único salón Rivadavia en el catálogo.");
    if (components.length) {
      if (components.some(part => !rooms.some(r => r.id === part))) throw new Error("Falta un salón integrante del espacio combinado. Revisá el catálogo.");
      return components.flatMap(part => expand(part, [...path, id]));
    }
    return [id];
  };
  return [...new Set(ids.flatMap(id => expand(id, [])))];
}
export function eventRoomNames(event: { eventRoomId?: string; eventRoomIds?: string[] | null; eventRooms?: PlanningRoom[]; eventRoom?: PlanningRoom }, rooms?: PlanningRoom[]) {
  const catalog = rooms || event.eventRooms || (event.eventRoom ? [event.eventRoom] : []);
  const ids = event.eventRoomIds?.length ? event.eventRoomIds : event.eventRoomId ? [event.eventRoomId] : [];
  return ids.map(id => (() => { const room = catalog.find(r => r.id === id); if (!room) return event.eventRoom?.id === id ? event.eventRoom.name : "Salón no disponible"; const parts = room.componentRoomIds?.length ? room.componentRoomIds : isParqueUrquiza(room) ? parqueUrquizaParts(catalog) : []; return room.name + (parts.length ? ` (${parts.map(part => catalog.find(r => r.id === part)?.name || "Salón no disponible").join(" + ")})` : ""); })()).join(" · ") || "Sin salón";
}
export function calendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Ingresá fechas válidas para el evento.");
  const n = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== value) throw new Error("Ingresá fechas válidas para el evento.");
  return n;
}
const DAY = 86400000;
export function eventInterval(event: Pick<ScheduledEvent, "startDate" | "endDate" | "startTime" | "endTime">) {
  const first = calendarDay(event.startDate), last = calendarDay(event.endDate);
  if (last < first) throw new Error("La fecha de fin no puede ser anterior al inicio.");
  for (const time of [event.startTime, event.endTime]) if (time && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) throw new Error("Ingresá horarios válidos, con formato HH:mm.");
  if (!event.startTime || !event.endTime) return { start: first, end: last + DAY };
  const minutes = (s: string) => (Number(s.slice(0, 2)) * 3600 + Number(s.slice(3, 5)) * 60 + Number(s.slice(6, 8) || 0)) * 1000;
  const start = first + minutes(event.startTime), end = last + minutes(event.endTime);
  return { start, end: end <= start && first === last ? end + DAY : end };
}
export function eventsOverlap(a: ScheduledEvent, b: ScheduledEvent, rooms: PlanningRoom[]) {
  if (a.status === "cancelled" || b.status === "cancelled") return false;
  const aa = eventInterval(a), bb = eventInterval(b);
  return aa.start < bb.end && bb.start < aa.end && eventRoomResources(selectedEventRoomIds(a), rooms).some(id => eventRoomResources(selectedEventRoomIds(b), rooms).includes(id));
}
export function eventOccupiesDay(event: ScheduledEvent, day: string) {
  const interval = eventInterval(event), start = calendarDay(day);
  return interval.start < start + DAY && interval.end > start;
}
export const eventHours = (event: { startTime?: string | null; endTime?: string | null }) => event.startTime ? `${event.startTime.slice(0, 5)}${event.endTime ? `–${event.endTime.slice(0, 5)}` : ""}` : "Horario a definir";
