import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, reservationChangelog, rooms } from "@shared/schema";
import { getOperationalReservationCharges } from "@shared/reservationFolio";
import type { OperationalCheckoutReview } from "@shared/operationalCheckout";
import { db, withDatabaseTransaction } from "./db";
import { storage, getArgentinaToday } from "./db-storage";
import { withLodgingInventoryMutationLock } from "./inventoryMutationLock";
import {
  withFinancialScopeLock,
  withReservationFinancialLock,
} from "./nightlyPricingGuard";

const fail = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
const requestSchema = z
  .object({
    operationId: z.string().uuid(),
    expectedBalance: z.string().regex(/^-?\d{1,10}\.\d{2}$/),
    expectedScheduledDeparture: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    acknowledgeBalance: z.literal(true),
    acknowledgeEarlyDeparture: z.boolean(),
  })
  .strict();

/** Departure is operational. Its contract, money, fiscal work and open folio remain intact. */
export async function operationalCheckoutReview(
  id: string,
): Promise<OperationalCheckoutReview> {
  const reservation = await storage.getReservation(id);
  if (!reservation) throw fail("Reserva no encontrada.", 404);
  const [charges, paid, fiscal] = await Promise.all([
    storage.getCharges(id),
    storage.getPaymentsTotal(id),
    db.execute(sql`SELECT id FROM sales_invoices WHERE (reserva_id=${id}
      OR group_id IN(SELECT group_id FROM group_reservation_links WHERE reservation_id=${id}))
      AND (estado='autorizacion_pendiente' OR reconciliation_status IN ('pendiente','error','requiere_revision')) LIMIT 1`),
  ]);
  const saved = Number(reservation.totalRoomAmount || 0);
  const lodging =
    saved > 0
      ? saved
      : Number(reservation.finalRatePerNight || 0) *
        Number(reservation.nights || 0);
  const cents =
    Math.round(lodging * 100) +
    getOperationalReservationCharges(charges).reduce(
      (sum, charge) => sum + Math.round(Number(charge.amount) * 100),
      0,
    ) -
    Math.round(paid * 100);
  if (!Number.isSafeInteger(cents))
    throw fail(
      "No se pudo verificar el saldo de la estadía. Actualizá el folio.",
    );
  const departureDate = getArgentinaToday();
  return {
    reservationId: id,
    status: reservation.status,
    scheduledDeparture: reservation.checkOutDate,
    departureDate,
    earlyDeparture: reservation.checkOutDate > departureDate,
    balance: (cents / 100).toFixed(2),
    pendingFiscal: fiscal.rows.length > 0,
    groupId: (reservation as any).groupId || null,
  };
}

export async function completeOperationalCheckout(
  id: string,
  input: unknown,
  actor: { id?: string; username?: string },
) {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success)
    throw fail(
      "Revisá y confirmá el aviso de saldo y salida antes de cerrar la habitación.",
      400,
    );
  const request = parsed.data;
  // Follow the existing financial -> reservation -> inventory lock order.
  return withReservationFinancialLock(id, () =>
    withFinancialScopeLock(`reservation-finance:${id}`, () =>
      withLodgingInventoryMutationLock(() =>
        withDatabaseTransaction(async () => {
          await db.execute(
            sql`SELECT id FROM reservations WHERE id=${id} FOR UPDATE`,
          );
          const reservation = await storage.getReservation(id);
          if (!reservation) throw fail("Reserva no encontrada.", 404);
          const previous = (
            await db.execute(sql`SELECT details FROM audit_logs WHERE entity_type='reservation'
        AND entity_id=${id} AND action='update' AND details::jsonb->>'operationalCheckoutId'=${request.operationId} LIMIT 1`)
          ).rows[0] as any;
          if (previous) {
            const details =
              typeof previous.details === "string"
                ? JSON.parse(previous.details)
                : previous.details;
            if (details.request !== JSON.stringify(request))
              throw fail(
                "La confirmación anterior tenía otros datos. Volvé a revisar el cierre.",
              );
            if (reservation.status !== "checked_out")
              throw fail(
                "Este cierre ya se realizó y la estadía fue reabierta. Volvé a revisar antes de cerrar nuevamente.",
              );
            return {
              success: true,
              alreadyClosed: true,
              roomId: reservation.roomId,
              balance: details.balance,
            };
          }
          if (reservation.status === "checked_out")
            return {
              success: true,
              alreadyClosed: true,
              roomId: reservation.roomId,
            };
          if (
            !["checked_in", "confirmed", "pending"].includes(reservation.status)
          )
            throw fail("La reserva no está activa para registrar su salida.");
          const review = await operationalCheckoutReview(id);
          if (
            reservation.status !== "checked_in" &&
            reservation.checkInDate > review.departureDate
          )
            throw fail(
              "La estadía todavía no comenzó. Revisá la reserva antes de registrar su salida.",
            );
          if (
            request.expectedBalance !== review.balance ||
            request.expectedScheduledDeparture !== review.scheduledDeparture
          )
            throw fail(
              "La cuenta o las fechas cambiaron. Revisá el aviso actualizado antes de confirmar el check-out.",
            );
          if (review.earlyDeparture && !request.acknowledgeEarlyDeparture)
            throw fail(
              "Confirmá el aviso de salida anticipada para continuar.",
            );
          const checkedOutAt = new Date();
          await storage.updateReservation(id, {
            status: "checked_out",
            checkedOutAt,
            lastModifiedBy: actor.id,
          });
          const otherOccupant =
            (
              await db.execute(sql`SELECT id FROM reservations WHERE room_id=${reservation.roomId}
        AND id<>${id} AND status='checked_in' LIMIT 1`)
            ).rows.length > 0;
          if (!otherOccupant)
            await db
              .update(rooms)
              .set({ status: "dirty" })
              .where(eq(rooms.id, reservation.roomId));
          const description = `Check-out${review.earlyDeparture ? " anticipado" : ""} confirmado. Salida programada: ${review.scheduledDeparture}. Saldo conservado en el folio: $${review.balance}.${review.pendingFiscal ? " Pendientes fiscales conservados para su gestión." : ""} Se conserva el alojamiento contratado y los movimientos existentes.`;
          await db.insert(reservationChangelog).values({
            reservationId: id,
            operador: actor.username,
            tipo: "checkout",
            descripcion: description,
          });
          await db.insert(auditLogs).values({
            userId: actor.id || null,
            userName: actor.username || null,
            action: "update",
            module: "reservations",
            entityType: "reservation",
            entityId: id,
            description,
            timestamp: checkedOutAt,
            details: JSON.stringify({
              operationalCheckoutId: request.operationId,
              request: JSON.stringify(request),
              balance: review.balance,
              earlyDeparture: review.earlyDeparture,
              pendingFiscal: review.pendingFiscal,
              scheduledDeparture: review.scheduledDeparture,
              checkedOutAt: checkedOutAt.toISOString(),
            }),
          });
          return {
            success: true,
            alreadyClosed: false,
            roomId: reservation.roomId,
            balance: review.balance,
            cleanRoom: !otherOccupant,
          };
        }),
      ),
    ),
  );
}
