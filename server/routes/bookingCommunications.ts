import type { Express } from 'express';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, withDatabaseTransaction, withReadOnlyDatabaseTransaction } from '../db';
import { requireAuth, requirePermission } from '../auth';
import { storage } from '../db-storage';
import { withReservationFinancialLock } from '../nightlyPricingGuard';
import { withLodgingInventoryMutationLock } from '../inventoryMutationLock';
import { bookingCommunicationSettings } from '../bookingCommunications';
import { birthdayEmailReadiness } from '../email-service';
import { getArgentinaOperationalDate } from '../utils/argentinaDateTime';
import { audit } from '../audit';

const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
const settingsSchema = z.object({ hotelEmail: z.string().trim().email().max(254), notifyHotel: z.boolean(),
  notifyGuest: z.boolean(), cancellationMode: z.enum(['request', 'self']) }).strict();
const fail = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode });

async function linkedBooking(token: unknown, lock = false) {
  if (!tokenSchema.safeParse(token).success) throw fail('Enlace no disponible. Contactá a Reservas.', 404);
  const row = (await db.execute(sql`SELECT r.id,r.reservation_code,r.status,r.check_in_date,r.check_out_date,
      r.voucher_id,p.original_request,
      EXISTS(SELECT 1 FROM booking_engine_cancellation_requests q WHERE q.reservation_id=r.id AND q.status='pending') AS requested
    FROM booking_engine_guest_access a JOIN reservations r ON r.id=a.reservation_id
    JOIN booking_engine_receipts p ON p.reservation_id=r.id
    WHERE a.token=${token as string} AND a.expires_at>now() ${lock ? sql`FOR UPDATE OF r` : sql``}`)).rows[0] as any;
  if (!row) throw fail('Enlace no disponible. Contactá a Reservas.', 404);
  return row;
}

async function cancellationAction(row: any, mode: string) {
  if (!['pending', 'confirmed', 'tentative', 'web_checkin'].includes(row.status) || row.check_in_date < getArgentinaOperationalDate()) return null;
  if (row.requested || mode !== 'self') return 'request';
  if (row.voucher_id) return 'request';
  // Provider checkout creation can be in flight before a local payment exists.
  // When online collection is enabled, let staff review instead of racing it.
  const onlineTable = (await db.execute(sql`SELECT to_regclass('maran_online_payment_configs') AS name`)).rows[0] as any;
  if (onlineTable?.name && (await db.execute(sql`SELECT 1 FROM maran_online_payment_configs WHERE enabled LIMIT 1`)).rows.length) return 'request';
  const money = await db.execute(sql`SELECT 1 FROM payments WHERE reservation_id=${row.id} AND status IS DISTINCT FROM 'anulado'
    UNION ALL SELECT 1 FROM sales_invoices WHERE reserva_id=${row.id} AND estado<>'descartada'
    UNION ALL SELECT 1 FROM charges WHERE reservation_id=${row.id} AND status IS DISTINCT FROM 'anulado'
    UNION ALL SELECT 1 FROM account_movements WHERE reservation_id=${row.id} AND voided IS DISTINCT FROM true
    UNION ALL SELECT 1 FROM group_reservation_links WHERE reservation_id=${row.id} LIMIT 1`);
  return money.rows.length ? 'request' : 'cancel';
}

export function registerBookingCommunicationRoutes(app: Express) {
  const guards = [requireAuth, requirePermission('sidebar:/admin/booking-engine')];
  app.get('/api/admin/booking-engine/communications', ...guards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const settings = await bookingCommunicationSettings();
      const readiness = await birthdayEmailReadiness();
      const messages = (await db.execute(sql`SELECT m.id,m.event,m.audience,m.status,m.recipient,m.last_error AS "lastError",
        m.created_at AS "createdAt",r.reservation_code AS "reservationCode"
        FROM booking_engine_messages m JOIN reservations r ON r.id=m.reservation_id ORDER BY m.created_at DESC,m.id DESC LIMIT 30`)).rows;
      res.json({ settings, readiness, messages });
    } catch { res.status(503).json({ error: 'No se pudo consultar el correo del motor' }); }
  });
  app.patch('/api/admin/booking-engine/communications', ...guards, async (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Revisá el correo de destino y las opciones' });
    try {
      const p = parsed.data;
      await db.execute(sql`UPDATE booking_engine_communications SET hotel_email=${p.hotelEmail},notify_hotel=${p.notifyHotel},
        notify_guest=${p.notifyGuest},cancellation_mode=${p.cancellationMode} WHERE singleton`);
      await audit(req, 'update', 'booking_engine', 'Configuración de correo y cancelaciones del motor', { details: { after: p } });
      res.json({ success: true });
    } catch { res.status(503).json({ error: 'No se pudo guardar la configuración' }); }
  });
  app.post('/api/admin/booking-engine/communications/:id/retry', ...guards, async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ error: 'Envío no válido' });
    try {
      const result = await db.execute(sql`UPDATE booking_engine_messages SET status='queued',last_error=NULL,updated_at=now()
        WHERE id=${req.params.id}::uuid AND status IN ('failed','skipped') RETURNING id`);
      if (!result.rows.length) return res.status(409).json({ error: 'Este envío no permite reintento. Los envíos inciertos requieren verificación.' });
      res.json({ success: true });
    } catch { res.status(503).json({ error: 'No se pudo preparar el reintento' }); }
  });
  const limit = rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false });
  const headers = (_req: any, res: any, next: any) => { res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }); next(); };
  app.get('/api/public/booking/manage/:token', limit, headers, async (req, res) => {
    try {
      const data = await withReadOnlyDatabaseTransaction(async () => {
        const row = await linkedBooking(req.params.token), cfg = await bookingCommunicationSettings();
        return { reservationCode: row.reservation_code, guestName: `${row.original_request.guest.firstName} ${row.original_request.guest.lastName}`,
          category: row.original_request.category.name, checkIn: row.check_in_date, checkOut: row.check_out_date, status: row.status,
          hotelEmail: cfg.hotelEmail, action: await cancellationAction(row, cfg.cancellationMode), requested: row.requested };
      });
      res.json(data);
    } catch (error: any) { res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : 'No se pudo consultar la reserva' }); }
  });
  // Explicit POST only. Opening a mail link (or a mail scanner) NEVER cancels a booking.
  app.post('/api/public/booking/manage/:token/cancel', limit, headers, async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3).max(1000), action: z.enum(['request', 'cancel']) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Indicá el motivo y confirmá la acción' });
    try {
      const candidate = await linkedBooking(req.params.token);
      const result = await withReservationFinancialLock(candidate.id, () => withLodgingInventoryMutationLock(() => withDatabaseTransaction(async () => {
        const row = await linkedBooking(req.params.token, true);
        if (row.status === 'cancelled') return { status: 'cancelled' };
        const cfg = await bookingCommunicationSettings(), action = await cancellationAction(row, cfg.cancellationMode);
        if (!action) throw fail('Esta reserva requiere atención de Reservas para gestionar su cancelación');
        if (action !== parsed.data.action) throw fail('La situación de la reserva cambió. Actualizá antes de continuar');
        if (action === 'cancel') {
          await storage.cancelReservationWithHistory(row.id, parsed.data.reason, { name: 'Huésped · enlace del motor', ip: req.ip });
          return { status: 'cancelled' };
        }
        const inserted = await db.execute(sql`INSERT INTO booking_engine_cancellation_requests(reservation_id,reason)
          VALUES(${row.id},${parsed.data.reason}) ON CONFLICT(reservation_id) WHERE status='pending' DO NOTHING RETURNING id`);
        if (inserted.rows.length) {
          const event = randomUUID();
          await db.execute(sql`INSERT INTO booking_engine_messages(event_key,reservation_id,event,audience)
            SELECT ${event}::uuid,${row.id},'cancellation_requested',audience FROM (VALUES('hotel'),('guest')) v(audience)`);
          await db.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion)
            VALUES(${row.id},'Huésped · enlace del motor','booking_engine',${`Solicitud de cancelación: ${parsed.data.reason}`})`);
        }
        return { status: 'requested' };
      })));
      res.json(result);
    } catch (error: any) { res.status(error.statusCode || 503).json({ error: error.statusCode ? error.message : 'No se pudo gestionar la cancelación' }); }
  });
}
