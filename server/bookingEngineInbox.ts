import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, withReadOnlyDatabaseTransaction } from './db';
import { requireAuth, requirePermission } from './auth';
import type { BookingOriginalRequest, BookingInboxRow, BookingInboxPage, BookingInboxDetail } from '@shared/bookingEngineInbox';

export const bookingInboxQuerySchema = z.object({
  view: z.enum(['all', 'pending', 'assigned', 'cancelled']).default('all'),
  search: z.string().trim().max(120).default(''),
  dateType: z.enum(['received', 'stay']).default('received'),
  from: z.string().date().optional(), to: z.string().date().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
}).strict().refine(value => !value.from || !value.to || value.from <= value.to);
export const bookingInboxKeySchema = z.string().max(220).regex(/^(receipt|reservation):[a-zA-Z0-9_-]+$/);

export async function saveBookingOriginalRequest(reservation: { id: string; reservationCode: string; createdAt: Date }, original: BookingOriginalRequest) {
  // Uses the caller's confirmation transaction. Never acknowledge a web booking
  // without its receipt, and never replace the original request on later edits.
  await db.execute(sql`INSERT INTO booking_engine_receipts(id,reservation_id,reservation_code,received_at,original_request)
    VALUES(${randomUUID()}::uuid,${reservation.id},${reservation.reservationCode},${reservation.createdAt},${JSON.stringify(original)}::jsonb)`);
}

const rows = sql`WITH native AS MATERIALIZED (
 SELECT r.* FROM reservations r WHERE r.source='web'
 UNION ALL SELECT r.* FROM booking_engine_receipts p JOIN reservations r ON r.id=p.reservation_id WHERE r.source IS DISTINCT FROM 'web'
), received AS (
 SELECT CASE WHEN p.id IS NOT NULL THEN 'receipt:'||p.id::text ELSE 'reservation:'||r.id END AS key,
 r.id AS "reservationId",p.id::text AS "receiptId",COALESCE(p.reservation_code,r.reservation_code) AS "reservationCode",
 COALESCE(p.received_at,r.created_at AT TIME ZONE 'UTC') AS "receivedAt",
 COALESCE(r.status,'unlinked') AS status,
 CASE WHEN r.id IS NULL THEN 'unlinked' WHEN r.status='pending' THEN 'pending'
  WHEN r.status='cancelled' THEN 'cancelled' ELSE 'assigned' END AS classification,
 COALESCE(p.original_request#>>'{guest,firstName}',g.first_name,'') AS "firstName",
 COALESCE(p.original_request#>>'{guest,lastName}',g.last_name,'') AS "lastName",
 COALESCE(p.original_request#>>'{guest,email}',g.email) AS email,
 CASE WHEN p.id IS NOT NULL THEN p.original_request#>>'{guest,phone}' ELSE g.phone END AS phone,
 COALESCE(r.check_in_date::text,p.original_request#>>'{stay,checkIn}') AS "checkIn",
 COALESCE(r.check_out_date::text,p.original_request#>>'{stay,checkOut}') AS "checkOut",
 COALESCE(r.nights,(p.original_request#>>'{stay,nights}')::int) AS nights,
 COALESCE(r.number_of_guests,(p.original_request#>>'{stay,adults}')::int+(p.original_request#>>'{stay,children}')::int) AS "numberOfGuests",
 r.room_id AS "roomId",rm.room_number AS "roomNumber",r.room_type_id AS "roomTypeId",rt.name AS "categoryName",
 p.original_request#>>'{category,name}' AS "requestedCategoryName",
 COALESCE(r.total_room_amount::text,p.original_request->>'totalAmount') AS "totalAmount",
 p.original_request->>'totalAmount' AS "receivedAmount",COALESCE(p.original_request->>'currency','ARS') AS currency,
 (p.id IS NOT NULL) AS "hasOriginal",p.original_request AS original,
 CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('guestName',concat_ws(' ',g.first_name,g.last_name),
   'email',g.email,'phone',g.phone,'notes',r.notes,'bedPreference',r.bed_type_notes) END AS current
 FROM native r FULL JOIN booking_engine_receipts p ON p.reservation_id=r.id
 LEFT JOIN guests g ON g.id=r.guest_id LEFT JOIN rooms rm ON rm.id=r.room_id LEFT JOIN room_types rt ON rt.id=r.room_type_id
 WHERE r.source='web' OR p.id IS NOT NULL
)`;
const summary = sql`key,"reservationId","receiptId","reservationCode","receivedAt",status,classification,
 "firstName","lastName",email,phone,"checkIn","checkOut",nights,"numberOfGuests","roomId","roomNumber","roomTypeId",
 "categoryName","requestedCategoryName","totalAmount","receivedAmount",currency,"hasOriginal"`;

export async function listBookingEngineInbox(input: unknown): Promise<BookingInboxPage> {
  const filters = bookingInboxQuerySchema.parse(input);
  return withReadOnlyDatabaseTransaction(async () => {
    const result = await db.execute(sql`${rows}, filtered AS (SELECT * FROM received WHERE
      (${!filters.search} OR strpos(lower(concat_ws(' ',"reservationCode","firstName","lastName",email)),lower(${filters.search}))>0)
      AND (${filters.from ? filters.dateType === 'received'
        ? sql`("receivedAt" AT TIME ZONE 'America/Argentina/Buenos_Aires')::date>=${filters.from}::date`
        : sql`"checkOut"::date>${filters.from}::date` : sql`TRUE`})
      AND (${filters.to ? filters.dateType === 'received'
        ? sql`("receivedAt" AT TIME ZONE 'America/Argentina/Buenos_Aires')::date<=${filters.to}::date`
        : sql`"checkIn"::date<=${filters.to}::date` : sql`TRUE`})
    ), counts AS (SELECT count(*)::int AS all,count(*) FILTER(WHERE classification='pending')::int AS pending,
      count(*) FILTER(WHERE classification='assigned')::int AS assigned,count(*) FILTER(WHERE classification='cancelled')::int AS cancelled FROM filtered
    ), selected AS (SELECT * FROM filtered WHERE ${filters.view === 'all'} OR classification=${filters.view}),
    page AS (SELECT ${summary} FROM selected ORDER BY "receivedAt" DESC,key LIMIT 25 OFFSET ${(filters.page - 1) * 25})
    SELECT (SELECT row_to_json(counts) FROM counts) AS counts,(SELECT count(*)::int FROM selected) AS total,
      COALESCE((SELECT jsonb_agg(page ORDER BY page."receivedAt" DESC,page.key) FROM page),'[]'::jsonb) AS items`);
    return { ...(result.rows[0] as unknown as Omit<BookingInboxPage, 'page' | 'pageSize'>), page: filters.page, pageSize: 25 };
  });
}

export async function bookingEngineInboxDetail(key: string): Promise<BookingInboxDetail | null> {
  bookingInboxKeySchema.parse(key);
  return withReadOnlyDatabaseTransaction(async () => {
    const data = (await db.execute(sql`${rows} SELECT ${summary},original,current FROM received WHERE key=${key}`)).rows[0] as any;
    if (!data) return null;
    const { original, current, ...reservation } = data;
    const history = data.reservationId ? (await db.execute(sql`SELECT c.id,c.fecha AT TIME ZONE 'UTC' AS "occurredAt",
      COALESCE(u.full_name,c.operador,'Sistema') AS actor,c.tipo AS type,c.descripcion AS description
      FROM reservation_changelog c LEFT JOIN system_users u ON u.id=c.operador
      WHERE c.reservation_id=${data.reservationId} ORDER BY c.fecha DESC,c.id DESC LIMIT 100`)).rows : [];
    return { reservation: reservation as BookingInboxRow, original, current, history: history as BookingInboxDetail['history'] };
  });
}

export function registerBookingEngineInboxRoutes(app: Express) {
  const guards = [requireAuth, requirePermission('sidebar:/admin/booking-engine')];
  app.get('/api/admin/booking-engine/inbox', ...guards, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const parsed = bookingInboxQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Revisá los filtros, las fechas y la página de la bandeja.' });
    try { res.json(await listBookingEngineInbox(parsed.data)); }
    catch { res.status(503).json({ error: 'No se pudo consultar la bandeja del motor. Volvé a intentar.' }); }
  });
  app.get('/api/admin/booking-engine/inbox/:key', ...guards, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const parsed = bookingInboxKeySchema.safeParse(req.params.key);
    if (!parsed.success) return res.status(400).json({ error: 'Referencia de reserva inválida.' });
    try {
      const detail = await bookingEngineInboxDetail(parsed.data);
      if (!detail) return res.status(404).json({ error: 'Reserva del motor no encontrada.' });
      res.json(detail);
    } catch { res.status(503).json({ error: 'No se pudo consultar el detalle de esta reserva.' }); }
  });
}
