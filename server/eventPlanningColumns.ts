import { getTableColumns, sql } from "drizzle-orm";
import { events, eventRooms } from "../shared/schema";
import { db } from "./db";

// Event-module extensions are installed by its incremental migration. Keep
// them outside the immutable shared-core installation model, like the other
// optional runtime schemas. All writes share their caller's transaction.
export const eventPlanningColumns = () => ({ ...getTableColumns(events), eventRoomIds: sql<string[] | null>`event_room_ids` });
export const eventRoomPlanningColumns = () => ({ ...getTableColumns(eventRooms), componentRoomIds: sql<string[] | null>`component_room_ids` });
export async function saveEventRoomIds(id: string, ids: string[] | null | undefined) {
  if (ids !== undefined) await db.execute(sql`UPDATE events SET event_room_ids=${sql.param(ids)}::text[] WHERE id=${id}`);
}
export async function saveEventRoomComponents(id: string, ids: string[] | null | undefined) {
  if (ids !== undefined) await db.execute(sql`UPDATE event_rooms SET component_room_ids=${sql.param(ids)}::text[] WHERE id=${id}`);
}
