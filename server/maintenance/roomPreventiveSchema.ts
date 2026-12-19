import {db} from "../db";
import {sql} from "drizzle-orm";
import {ROOM_PREVENTIVE_SQL} from "./schema-ddl";

export async function ensureRoomPreventiveSchema(){
 for(const statement of ROOM_PREVENTIVE_SQL)await db.execute(sql.raw(statement));
}

export function calendarMonth(date: string) {
  return `${date.slice(0, 7)}-01`;
}

export function calendarMonthEnd(date: string, next = false) {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month + (next ? 1 : 0), 0)).toISOString().slice(0, 10);
}

export const roomIntervals = [1, 2, 3, 6, 12] as const;

export function calendarPeriod(date: string, months = 1, next = false) {
  const [year, month] = date.split("-").map(Number);
  const startMonth = Math.floor((month - 1) / months) * months + (next ? months : 0);
  return {
    start: new Date(Date.UTC(year, startMonth, 1)).toISOString().slice(0, 10),
    end: new Date(Date.UTC(year, startMonth + months, 0)).toISOString().slice(0, 10),
  };
}

// EXISTS counts each room once even after changing to a longer interval.
export function completedInPeriod(taskId: any, roomId: any, today: string, months: any) {
  return sql`EXISTS (SELECT 1 FROM preventive_room_completions c
    WHERE c.task_id = ${taskId} AND c.room_id = ${roomId}
    AND c.performed_at >= make_date(extract(year from ${today}::date)::int,
      (floor((extract(month from ${today}::date)::int - 1) / ${months}::numeric) * ${months} + 1)::int, 1)
    AND c.performed_at <= ${today}::date)`;
}
