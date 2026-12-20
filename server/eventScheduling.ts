import { z } from "zod";
import { eventInterval, eventRoomResources, eventRoomSelection, eventsOverlap, selectedEventRoomIds, type PlanningRoom, type ScheduledEvent } from "../shared/eventPlanning";

const invalid = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export function prepareEventSchedule(input: any, current?: any) {
  try {
    const ids = eventRoomSelection.parse(input.eventRoomIds !== undefined ? input.eventRoomIds : input.eventRoomId !== undefined ? [input.eventRoomId] : current ? selectedEventRoomIds(current) : []);
    if (input.eventRoomIds && input.eventRoomId && ids[0] !== input.eventRoomId) throw new Error("El salón principal debe ser el primero de la selección.");
    const event = { ...current, ...input, eventRoomId: ids[0], eventRoomIds: ids };
    eventInterval(event);
    if (event.status !== undefined) z.enum(["tentative", "confirmed", "in_progress", "completed", "cancelled", "invoiced"]).parse(event.status);
    return event;
  } catch (e: any) { throw invalid(e instanceof z.ZodError ? e.issues[0].message : e.message); }
}
export function assertEventScheduleAvailable(event: ScheduledEvent, rooms: PlanningRoom[], existing: (ScheduledEvent & { name?: string })[]) {
  try { eventRoomResources(selectedEventRoomIds(event), rooms, true); } catch (e: any) { throw invalid(e.message); }
  const conflict = existing.find(other => other.id !== event.id && eventsOverlap(event, other, rooms));
  if (conflict) throw invalid(`Uno de los salones ya está ocupado por «${conflict.name || "otro evento"}» en ese horario. Revisá la fecha o los salones.`, 409);
}
