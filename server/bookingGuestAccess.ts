import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from './db';
import { publicHotelBaseUrl } from './lib/webCheckinAccess';

/** Opaque bearer link; never put a reservation ID, document or email in its URL. */
export async function bookingManagementUrl(reservationId: string): Promise<string> {
  await db.execute(sql`INSERT INTO booking_engine_guest_access(reservation_id,token,expires_at)
    SELECT r.id,${randomBytes(32).toString('hex')},(r.check_out_date::date+1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires'
    FROM reservations r WHERE r.id=${reservationId}
      AND EXISTS(SELECT 1 FROM booking_engine_receipts p WHERE p.reservation_id=r.id)
    ON CONFLICT(reservation_id) DO NOTHING`);
  const row = (await db.execute(sql`SELECT token FROM booking_engine_guest_access WHERE reservation_id=${reservationId}`)).rows[0] as any;
  if (!row) throw new Error('No se pudo preparar el enlace de la reserva web');
  return `${publicHotelBaseUrl()}/reservar/gestionar/${row.token}`;
}
