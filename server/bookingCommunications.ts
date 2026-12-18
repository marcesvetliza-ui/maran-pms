import { sql } from 'drizzle-orm';
import { db, withDatabaseTransaction } from './db';
import { bookingManagementUrl } from './bookingGuestAccess';
import { birthdayEmailReadiness, sendBookingEngineEmail } from './email-service';
import { formatArgentinaDate } from './utils/argentinaDateTime';

export async function bookingCommunicationSettings() {
  return (await db.execute(sql`SELECT hotel_email AS "hotelEmail",notify_hotel AS "notifyHotel",notify_guest AS "notifyGuest",
    cancellation_mode AS "cancellationMode" FROM booking_engine_communications WHERE singleton`)).rows[0] as any;
}

export const bookingEventTitles: Record<string, string> = {
  received: 'Solicitud de reserva recibida', confirmed: 'Reserva confirmada',
  cancelled: 'Reserva cancelada', cancellation_requested: 'Solicitud de cancelación recibida',
};

/** Each delivery has one durable claim. An uncertain SMTP result is NEVER retried automatically. */
export async function deliverNextBookingMessage(): Promise<boolean> {
  const message = await withDatabaseTransaction(async () => {
    await db.execute(sql`UPDATE booking_engine_messages SET status='unknown',last_error='Envío interrumpido: verificar antes de reenviar',updated_at=now()
      WHERE status='processing' AND updated_at<now()-interval '10 minutes'`);
    return (await db.execute(sql`UPDATE booking_engine_messages SET status='processing',attempts=attempts+1,updated_at=now()
      WHERE id=(SELECT id FROM booking_engine_messages WHERE status='queued' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`)).rows[0] as any;
  });
  if (!message) return false;
  let status = 'failed', error: string | null = null, providerId: string | null = null;
  let startedSending = false;
  try {
    const cfg = await bookingCommunicationSettings();
    const booking = (await db.execute(sql`SELECT r.status,r.reservation_code,r.check_in_date,r.check_out_date,
      p.original_request,
      (SELECT q.reason FROM booking_engine_cancellation_requests q WHERE q.reservation_id=r.id AND q.status='pending') AS cancellation_reason
      FROM reservations r JOIN booking_engine_receipts p ON p.reservation_id=r.id
      WHERE r.id=${message.reservation_id}`)).rows[0] as any;
    if (!booking) { status = 'skipped'; error = 'Reserva web no disponible'; }
    else if ((['received', 'confirmed'].includes(message.event) && ['cancelled', 'checked_out', 'no_show'].includes(booking.status)) ||
      (message.event === 'confirmed' && !['confirmed','web_checkin','checked_in'].includes(booking.status)) ||
      (message.event === 'cancelled' && booking.status !== 'cancelled') ||
      (message.event === 'cancellation_requested' && (!booking.cancellation_reason || !['pending','confirmed','tentative','web_checkin'].includes(booking.status)))) {
      status = 'skipped'; error = 'El estado de la reserva cambió antes del envío';
    } else if (!(message.audience === 'hotel' ? cfg.notifyHotel : cfg.notifyGuest)) {
      status = 'skipped'; error = 'Notificación desactivada en el motor';
    } else {
      const ready = await birthdayEmailReadiness();
      if (!ready.ok) throw new Error(ready.reason || 'Revisá la configuración general de correo');
      const original = booking.original_request;
      const recipient = message.recipient || (message.audience === 'hotel' ? cfg.hotelEmail : original.guest.email);
      // Freeze the recipient before any network call; retries cannot silently change it.
      await db.execute(sql`UPDATE booking_engine_messages SET recipient=${recipient} WHERE id=${message.id}::uuid`);
      const manageUrl = await bookingManagementUrl(message.reservation_id);
      const state = message.event === 'received' ? (['pending','tentative'].includes(booking.status)
        ? 'La solicitud quedó registrada, pendiente de confirmación de Recepción.' : 'La solicitud quedó registrada y Recepción ya confirmó la reserva.')
        : message.event === 'cancellation_requested' ? 'La reserva sigue vigente hasta que Reservas confirme su cancelación.'
        : message.event === 'cancelled' ? 'La reserva quedó cancelada.' : 'Recepción confirmó la reserva.';
      const body = [bookingEventTitles[message.event], `Reserva: ${booking.reservation_code}`,
        `Huésped: ${original.guest.firstName} ${original.guest.lastName}`,
        `Categoría solicitada: ${original.category.name}`,
        `Ingreso: ${formatArgentinaDate(booking.check_in_date)} · Salida: ${formatArgentinaDate(booking.check_out_date)}`,
        `Importe de la solicitud: ${original.currency} ${original.totalAmount}`, state,
        message.audience === 'guest' ? `Consultá el estado y gestioná la cancelación: ${manageUrl}`
          : `Contacto del huésped: ${original.guest.email} ${original.guest.phone || ''}`,
        message.audience === 'hotel' && booking.cancellation_reason ? `Motivo del pedido de cancelación: ${booking.cancellation_reason}` : '',
        `Consultas: ${cfg.hotelEmail}`, 'Maran Suites & Towers'].join('\n\n');
      startedSending = true;
      const result = await sendBookingEngineEmail({ to: recipient, subject: `${bookingEventTitles[message.event]} · ${booking.reservation_code}`,
        body, idempotencyKey: `booking-message:${message.id}` });
      status = result.status; error = result.error || null; providerId = result.providerId || null;
    }
  } catch {
    status = startedSending ? 'unknown' : 'failed';
    error = startedSending ? 'Resultado del envío incierto: verificar antes de reenviar' : 'No se pudo preparar el envío. Revisá el correo y la configuración del motor.';
  }
  await db.execute(sql`UPDATE booking_engine_messages SET status=${status},last_error=${error},provider_id=${providerId},updated_at=now()
    WHERE id=${message.id}::uuid AND status='processing'`);
  return true;
}

export function startBookingCommunicationWorker() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { for (let n = 0; n < 4 && await deliverNextBookingMessage(); n++); }
    catch { console.warn('[booking] No se pudo procesar la cola de correo'); }
    finally { busy = false; }
  };
  const timer = setInterval(tick, 30_000); timer.unref();
  void tick();
  return () => clearInterval(timer);
}
