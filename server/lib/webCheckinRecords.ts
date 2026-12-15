import { sql } from "drizzle-orm";
import type { WebCheckinInboxItem } from "@shared/webCheckin";
import { db } from "../db";
import { getArgentinaOperationalDate } from "../utils/argentinaDateTime";
import { webCheckinExpiry, WEB_CHECKIN_ELIGIBLE_STATUSES } from "./webCheckinAccess";

export async function completedWebCheckinSummaries(reservationIds: string[]) {
  if (!reservationIds.length) return new Map<string, { completedAt: string | null }>();
  const rows = (await db.execute<{ reservationId: string; completedAt: string | null }>(sql`
    SELECT DISTINCT ON (reservation_id) reservation_id AS "reservationId", to_char(completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "completedAt"
    FROM web_checkins WHERE status = 'completed'
      AND reservation_id IN (${sql.join(reservationIds.map(id => sql`${id}`), sql`, `)})
    ORDER BY reservation_id, completed_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
  `)).rows;
  return new Map(rows.map(({ reservationId, completedAt }) => [reservationId, { completedAt }]));
}

export async function webCheckinInbox(): Promise<WebCheckinInboxItem[]> {
  const eligible = sql.join(WEB_CHECKIN_ELIGIBLE_STATUSES.map(status => sql`${status}`), sql`, `);
  type Row = Omit<WebCheckinInboxItem, "status" | "canGenerate" | "completedAt"> & {
    formStatus: string | null;
    reservationStatus: string;
    completedAt: string | null;
  };
  const today = getArgentinaOperationalDate();
  const result = await db.execute<Row>(sql`
    SELECT r.id AS "reservationId", w.id AS "formId", r.reservation_code AS code,
      coalesce(w.confirmed_first_name, g.first_name, '') AS "firstName",
      coalesce(w.confirmed_last_name, g.last_name, '') AS "lastName",
      rm.room_number AS "roomNumber", r.check_in_date AS "checkInDate", r.check_out_date AS "checkOutDate",
      w.status AS "formStatus", to_char(w.completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "completedAt", r.status AS "reservationStatus",
      CASE WHEN w.status = 'completed' THEN w.stay_snapshot->'guestDetails' END AS "guestDetails"
    FROM reservations r
    LEFT JOIN guests g ON g.id = r.guest_id
    LEFT JOIN rooms rm ON rm.id = r.room_id
    LEFT JOIN LATERAL (
      SELECT id, status, completed_at, stay_snapshot,
        CASE WHEN status = 'completed' THEN confirmed_first_name END AS confirmed_first_name,
        CASE WHEN status = 'completed' THEN confirmed_last_name END AS confirmed_last_name
      FROM (
        SELECT id, status, completed_at, confirmed_first_name, confirmed_last_name, stay_snapshot,
          row_number() OVER (ORDER BY CASE WHEN status = 'completed' THEN 0 ELSE 1 END,
            created_at DESC NULLS LAST, id DESC) AS position
        FROM web_checkins WHERE reservation_id = r.id
      ) ranked WHERE status = 'completed' OR position = 1
    ) w ON true
    WHERE w.status IS NOT NULL OR r.status IN (${eligible})
    ORDER BY CASE WHEN r.check_in_date >= ${today} THEN 0 ELSE 1 END,
      CASE WHEN r.check_in_date >= ${today} THEN r.check_in_date END ASC,
      r.check_in_date DESC, r.reservation_code, w.completed_at DESC NULLS LAST, w.id
  `);
  const now = Date.now();
  return result.rows.map(({ formStatus, reservationStatus, completedAt, ...row }) => {
    const canGenerate = formStatus !== "completed" && WEB_CHECKIN_ELIGIBLE_STATUSES.includes(reservationStatus) &&
      webCheckinExpiry(row.checkInDate).getTime() > now;
    const status = formStatus === "completed" ? "completed" :
      !formStatus ? "not_generated" : canGenerate ? "pending" : "expired";
    return { ...row, status, canGenerate, completedAt };
  });
}
