import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "./db";
import { storage, getArgentinaToday } from "./db-storage";
import {
  groupReservationLinks,
  groupRoomBlocks,
  reservations,
  reservationChangelog,
  cancelledReservationLogs,
  auditLogs,
  groups,
} from "@shared/schema";
import {
  compatibleGroupBlocks,
  summarizeGroupBlocks,
} from "@shared/groupBlockAssignments";
import {
  calendarNights,
  nightlyTotal,
  moneyCents,
} from "@shared/nightlyPricing";
import {
  isRoomAvailableForInterval,
  isOperationalInventoryRoom,
} from "@shared/room-availability";
import { roomAssignments } from "@shared/roomAssignments";
import { evaluateGroupInventory } from "@shared/group-inventory";
import { payloadHash } from "./billing/operationJournal";
import {
  withFinancialScopeLock,
  withReservationFinancialLocks,
  hasFinancialScopeLock,
} from "./nightlyPricingGuard";
import { withLodgingInventoryMutationLock } from "./inventoryMutationLock";
import { withReviewedGroupRestore } from "./groupReservationRestoreGuard";
import type {
  GroupRestoreChoice,
  GroupRestorePreview,
  GroupBlockDeletePreview,
  GroupSlotReleasePreview,
} from "@shared/groupBlockLifecycle";

const fail = (message: string, code = "GROUP_BLOCK_REVIEW_REQUIRED") =>
  Object.assign(new Error(message), {
    statusCode: 409,
    response: { error: message, code },
  });
type Actor = { id?: string; name: string };
async function getGroup(id: string) {
  const group = await storage.getGroup(id);
  if (!group)
    throw Object.assign(new Error("Grupo no encontrado."), { statusCode: 404 });
  return group;
}
/** Existing finance and inventory writers use this same lock order. */
async function locked<T>(groupId: string, action: () => Promise<T>) {
  return withFinancialScopeLock(`group-invoice:${groupId}`, async () => {
    const links = await db
      .select()
      .from(groupReservationLinks)
      .where(eq(groupReservationLinks.groupId, groupId));
    const ids = [...new Set(links.map((l) => l.reservationId))].sort();
    return withReservationFinancialLocks(
      ids.filter((id) => !hasFinancialScopeLock(`folio-invoice:${id}`)),
      () =>
        withLodgingInventoryMutationLock(() =>
          withDatabaseTransaction(async () => {
            await db.execute(sql`SET LOCAL lock_timeout='5s'`);
            await db.execute(
              sql`SELECT id FROM groups WHERE id=${groupId} FOR UPDATE`,
            );
            for (const id of ids) {
              await db.execute(
                sql`SELECT pg_advisory_xact_lock(hashtextextended(${"funding-scope:reservation:" + id},0))`,
              );
              await db.execute(
                sql`SELECT id FROM reservations WHERE id=${id} FOR UPDATE`,
              );
            }
            return action();
          }),
        ),
    );
  });
}
async function financialFacts(groupId: string, ids: string[]) {
  const values = ids.length
    ? sql.join(
        ids.map((id) => sql`${id}`),
        sql`,`,
      )
    : sql`NULL`;
  const groupMoney = (
    await db.execute(sql`SELECT 'payment' AS kind,id::text FROM group_payments WHERE group_id=${groupId}
    UNION ALL SELECT 'charge',id::text FROM group_charges WHERE group_id=${groupId}
    UNION ALL SELECT 'folio',m.id::text FROM folio_movements m JOIN folios f ON f.id=m.folio_id WHERE f.entity_type='group' AND f.entity_id=${groupId}
    UNION ALL SELECT 'invoice',id::text FROM sales_invoices WHERE group_id=${groupId}
    UNION ALL SELECT 'legacy_invoice',id::text FROM group_invoices WHERE group_id=${groupId}
    UNION ALL SELECT 'operation',operation_id FROM billing_operations WHERE owner_type='group' AND owner_id=${groupId} AND stage<>'corrected' ORDER BY kind,id`)
  ).rows;
  const roomMoney = (
    await db.execute(sql`SELECT 'payment' AS kind,id::text FROM payments WHERE reservation_id IN (${values})
    UNION ALL SELECT 'charge',id::text FROM charges WHERE reservation_id IN (${values})
    UNION ALL SELECT 'invoice',id::text FROM sales_invoices WHERE reserva_id IN (${values})
    UNION ALL SELECT 'account',id::text FROM account_movements WHERE reservation_id IN (${values})
    UNION ALL SELECT 'folio',m.id::text FROM folio_movements m JOIN folios f ON f.id=m.folio_id WHERE f.entity_type='reservation' AND f.entity_id IN (${values})
    UNION ALL SELECT 'operation',operation_id FROM billing_operations WHERE owner_type='reservation' AND owner_id IN (${values}) AND stage<>'corrected' ORDER BY kind,id`)
  ).rows;
  const installed = (
    await db.execute(
      sql`SELECT to_regclass('payment_funding.scopes') IS NOT NULL AS present`,
    )
  ).rows[0]?.present;
  const funding = installed
    ? (
        await db.execute(
          sql`SELECT id FROM payment_funding.scopes WHERE kind='reservation' AND id IN (${values}) ORDER BY id`,
        )
      ).rows
    : [];
  return { groupMoney, roomMoney, funding };
}
const moneyBlocked = (facts: Awaited<ReturnType<typeof financialFacts>>) =>
  facts.groupMoney.length || facts.roomMoney.length || facts.funding.length;
const specialStay = (r: any) =>
  r.voucherId ||
  r.voucherCode ||
  Number(r.voucherAppliedAmount || 0) ||
  r.roomHistory?.length ||
  r.checkedOutAt ||
  Number(r.earlyCheckInCharge || 0) ||
  Number(r.lateCheckOutCharge || 0) ||
  r.externalReservationId ||
  r.otaChannelId;

async function deletionState(blockId: string) {
  const [block] = await db
    .select()
    .from(groupRoomBlocks)
    .where(eq(groupRoomBlocks.id, blockId));
  if (!block)
    throw Object.assign(new Error("Bloque no encontrado."), {
      statusCode: 404,
    });
  const group = await getGroup(block.groupId);
  const summary = summarizeGroupBlocks(group);
  const allocation = summary.byBlock[block.id];
  allocation.reservations.sort((a, b) => a.id.localeCompare(b.id));
  allocation.reviewReservationIds.sort();
  const linked = group.reservations
    .filter((r) => allocation.reservations.some((a) => a.id === r.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  const blockers: string[] = [];
  if (["cancelled", "finished"].includes(group.status))
    blockers.push("El grupo está cerrado o cancelado. Conservá su historial.");
  if (allocation.reviewReservationIds.length || summary.unresolved.length)
    blockers.push(
      "Identificá las asignaciones sin bloque o ambiguas del grupo antes de eliminarlo.",
    );
  if (
    linked.some(
      (r) =>
        !["confirmed", "pending", "tentative"].includes(r.status) ||
        r.guest?.codigo !== `GROUP-${group.id}`,
    )
  )
    blockers.push(
      "El bloque tiene pasajeros asignados o estadías iniciadas. No se cancelarán sus reservas.",
    );
  if (linked.some(specialStay))
    blockers.push(
      "Un cupo tiene servicios, voucher o historial que requiere revisión individual.",
    );
  const facts = await financialFacts(
    group.id,
    linked.map((r) => r.id),
  );
  if (moneyBlocked(facts))
    blockers.push(
      "El grupo o sus cupos tienen actividad financiera. Revisá sus cuentas antes de eliminar el bloque.",
    );
  const preview: GroupBlockDeletePreview = {
    fingerprint: payloadHash({
      block,
      group: {
        id: group.id,
        status: group.status,
        checkIn: group.checkInDate,
        checkOut: group.checkOutDate,
      },
      linked,
      facts,
      allocation,
    }),
    canDelete: !blockers.length,
    blockers,
    category:
      group.blocks.find((b) => b.id === blockId)?.roomType?.name || "Categoría",
    quantity: block.quantity,
    reservations: linked.map((r) => ({
      id: r.id,
      code: r.reservationCode,
      roomNumber: r.room?.roomNumber || "Sin habitación",
      checkIn: r.checkInDate,
      checkOut: r.checkOutDate,
    })),
  };
  return { block, group, linked, preview };
}
export const previewGroupBlockDeletion = (id: string) =>
  withReadOnlyDatabaseTransaction(
    async () => (await deletionState(id)).preview,
  );
export async function deleteReviewedGroupBlock(
  id: string,
  body: { fingerprint?: string; confirmed?: boolean; reason?: string },
  actor: Actor,
) {
  const [initial] = await db
    .select()
    .from(groupRoomBlocks)
    .where(eq(groupRoomBlocks.id, id));
  if (!initial)
    throw Object.assign(new Error("Bloque no encontrado."), {
      statusCode: 404,
    });
  return locked(initial.groupId, async () => {
    const state = await deletionState(id);
    if (!state.preview.canDelete) throw fail(state.preview.blockers[0]);
    if (
      state.linked.length &&
      (!body.confirmed || !body.reason?.trim() || !body.fingerprint)
    )
      throw fail(
        `Este bloque contiene ${state.linked.length} reserva(s), incluidas habitaciones asignadas. Revisá y confirmá qué cupos se cancelarán. No se modificó ninguna reserva.`,
        "GROUP_BLOCK_DELETE_REVIEW_REQUIRED",
      );
    if (body.fingerprint && body.fingerprint !== state.preview.fingerprint)
      throw fail(
        "El bloque o sus reservas cambiaron. Volvé a revisar la eliminación.",
        "GROUP_BLOCK_PREVIEW_STALE",
      );
    const reason = body.reason?.trim() || "Eliminación de bloque sin reservas";
    for (const r of state.linked) {
      await db
        .update(reservations)
        .set({
          status: "cancelled",
          lastModifiedBy: actor.id || r.lastModifiedBy,
        })
        .where(eq(reservations.id, r.id));
      await db.insert(cancelledReservationLogs).values({
        reservationId: r.id,
        reservationCode: r.reservationCode,
        guestName: "Cupo sin pasajero",
        roomNumber: r.room?.roomNumber || r.roomId || "Sin habitación",
        checkInDate: r.checkInDate,
        checkOutDate: r.checkOutDate,
        cancellationDate: new Date(),
        cancelledBy: actor.name,
        reason: `Bloque eliminado: ${reason}`,
        totalAmount: r.totalRoomAmount || "0",
      });
      await db.insert(reservationChangelog).values({
        reservationId: r.id,
        operador: actor.name,
        tipo: "anulacion",
        descripcion: `Cupo cancelado al eliminar el bloque. Motivo: ${reason}. Se conserva la reserva para su recuperación desde el grupo.`,
      });
      if (r.roomId)
        await db.execute(sql`UPDATE rooms SET status='available' WHERE id=${r.roomId} AND status='occupied'
        AND NOT EXISTS(SELECT 1 FROM reservations WHERE room_id=${r.roomId} AND status='checked_in')`);
    }
    await db
      .update(groupReservationLinks)
      .set({ blockId: null })
      .where(eq(groupReservationLinks.blockId, id));
    await db.delete(groupRoomBlocks).where(eq(groupRoomBlocks.id, id));
    await db.insert(auditLogs).values({
      userId: actor.id || null,
      userName: actor.name,
      action: "update",
      module: "groups",
      entityType: "group",
      entityId: state.group.id,
      description: "Bloque eliminado con revisión de los cupos afectados",
      details: JSON.stringify({
        block: state.block,
        reservations: state.linked.map((r) => ({
          id: r.id,
          status: r.status,
          roomId: r.roomId,
        })),
        reason,
      }),
      timestamp: new Date(),
    });
    return { cancelledReservationIds: state.linked.map((r) => r.id) };
  });
}

async function restorationState(groupId: string, input: GroupRestoreChoice) {
  const group = await getGroup(groupId),
    ids = [...new Set(input.reservationIds)].sort();
  if (ids.length !== input.reservationIds.length)
    throw fail("Seleccioná cada reserva una sola vez.");
  const links = group.reservations.length
    ? await db
        .select()
        .from(groupReservationLinks)
        .where(
          inArray(
            groupReservationLinks.reservationId,
            group.reservations.map((r) => r.id),
          ),
        )
        .orderBy(groupReservationLinks.id)
    : [];
  const selected = ids.map((id) => group.reservations.find((r) => r.id === id));
  if (selected.some((r) => !r))
    throw Object.assign(new Error("Una reserva no pertenece a este grupo."), {
      statusCode: 404,
    });
  const target = selected as typeof group.reservations;
  const blockers: string[] = [];
  if (["cancelled", "finished"].includes(group.status))
    blockers.push(
      "El grupo está cerrado o cancelado. Revisá su recuperación completa antes de restaurar cupos.",
    );
  if (target.some((r) => r.status !== "cancelled"))
    blockers.push(
      "Una reserva ya no está cancelada. Actualizá el grupo; no se duplicará su cupo.",
    );
  if (target.some((r) => r.checkInDate < getArgentinaToday()))
    blockers.push(
      "Una estadía ya comenzó o pertenece al pasado. No se reactivará su ocupación histórica.",
    );
  if (target.some(specialStay))
    blockers.push(
      "Un cupo tiene voucher, servicios o historial que debe revisarse desde su reserva.",
    );
  for (const r of target) {
    const dates = calendarNights(r.checkInDate, r.checkOutDate);
    if (
      r.nights !== dates.length ||
      (r.pricingScheme === "nightly_v1" &&
        (r.nightlyPricing?.map((n) => n.date).join() !== dates.join() ||
          nightlyTotal(r.nightlyPricing || []) !==
            moneyCents(r.totalRoomAmount || "0")))
    )
      blockers.push(
        `La reserva ${r.reservationCode} tiene fechas o precios inconsistentes. Revisala antes de recuperarla.`,
      );
  }
  const releases = (
    await db.execute(
      sql`SELECT reservation_id FROM group_assignment_releases WHERE group_id=${groupId} ORDER BY reservation_id`,
    )
  ).rows as any[];
  if (releases.some((r) => ids.includes(r.reservation_id)))
    blockers.push(
      "Una asignación fue liberada y ya tiene un cupo de reemplazo. Usá ese cupo; no se duplicará la reserva cancelada.",
    );
  if (
    Object.keys(input.roomReassignments || {}).some((id) => !ids.includes(id))
  )
    throw fail(
      "La selección de habitaciones incluye una reserva ajena a la recuperación.",
    );

  const allocation = summarizeGroupBlocks(group),
    plans = new Map<
      string,
      {
        id: string | null;
        members: Set<string>;
        data: Omit<typeof groupRoomBlocks.$inferInsert, "id">;
      }
    >();
  let recoveredActiveSlots = 0;
  if (
    group.reservations.some(
      (r) =>
        !["cancelled", "no_show", "checked_out"].includes(r.status) &&
        group.reservationBlockIds?.[r.id] &&
        !group.blocks.some((b) => b.id === group.reservationBlockIds?.[r.id]),
    )
  )
    blockers.push(
      "Una asignación activa apunta a un bloque inexistente. Identificá su bloque antes de reconstruir los cupos.",
    );
  const unplaced = group.reservations.filter(
    (r) =>
      !["cancelled", "no_show", "checked_out"].includes(r.status) &&
      !group.reservationBlockIds?.[r.id],
  );
  const attach = [...target, ...unplaced].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  for (const r of attach) {
    if (links.filter((l) => l.reservationId === r.id).length !== 1) {
      blockers.push(
        "Una reserva tiene vínculos ambiguos. Identificá su bloque antes de recuperarla.",
      );
      continue;
    }
    if (
      !ids.includes(r.id) &&
      (!["confirmed", "pending", "tentative"].includes(r.status) ||
        r.guest?.codigo !== `GROUP-${groupId}` ||
        specialStay(r))
    ) {
      blockers.push(
        "Una asignación activa sin bloque necesita revisión individual antes de reconstruir los cupos del grupo.",
      );
      continue;
    }
    const candidates = compatibleGroupBlocks(group, r);
    const explicit = links.find((l) => l.reservationId === r.id)?.blockId;
    const block = explicit
      ? candidates.find((b) => b.id === explicit)
      : candidates.length === 1
        ? candidates[0]
        : undefined;
    if (
      (explicit && group.blocks.some((b) => b.id === explicit) && !block) ||
      (!explicit && candidates.length > 1)
    ) {
      blockers.push(
        `Identificá el bloque de ${r.reservationCode} antes de restaurar; hay asignaciones incompatibles o ambiguas.`,
      );
      continue;
    }
    const data = {
      groupId,
      roomTypeId: r.roomTypeId,
      quantity: 0,
      ratePlanId: r.ratePlanId,
      agreedRate: r.finalRatePerNight,
      blockCheckInDate:
        r.checkInDate === group.checkInDate ? null : r.checkInDate,
      blockCheckOutDate:
        r.checkOutDate === group.checkOutDate ? null : r.checkOutDate,
    };
    const key = block?.id || payloadHash(data);
    if (!plans.has(key))
      plans.set(key, {
        id: block?.id || null,
        members: new Set(
          block
            ? allocation.byBlock[block.id].reservations.map((r) => r.id)
            : [],
        ),
        data: block
          ? {
              ...group.blocks.find((b) => b.id === block.id)!,
              quantity: block.quantity,
            }
          : data,
      });
    plans.get(key)!.members.add(r.id);
    if (!ids.includes(r.id)) recoveredActiveSlots++;
  }
  const affected = [...new Set(attach.map((r) => r.id))];
  const facts = await financialFacts(groupId, affected);
  if (moneyBlocked(facts))
    blockers.push(
      "El grupo o los cupos por reconstruir tienen actividad financiera. Revisá sus cuentas; no se modificarán cobros, comprobantes ni deudas.",
    );
  const roomTypes = await storage.getRoomTypes(),
    rooms = await storage.getRooms();
  const allReservations = await storage.getReservations(),
    maintenance = await storage.getMaintenanceBlocks();
  const normalizedMaintenance = maintenance.map((m) => ({
    ...m,
    blockTo: new Date(Date.parse(`${m.blockTo}T00:00:00Z`) + 86400000)
      .toISOString()
      .slice(0, 10),
  }));
  const rows: GroupRestorePreview["rows"] = target.map((r) => {
    const available = rooms.filter(
      (room) =>
        room.roomTypeId === r.roomTypeId &&
        isRoomAvailableForInterval({
          room,
          checkIn: r.checkInDate,
          checkOut: r.checkOutDate,
          reservations: allReservations,
          maintenanceBlocks: normalizedMaintenance,
          excludedReservationIds: new Set(ids),
        }) &&
        (!r.housekeepingPreparation || room.id === r.roomId),
    );
    const chosen =
      input.roomReassignments?.[r.id] ||
      (available.some((room) => room.id === r.roomId) ? r.roomId : null);
    if (!chosen || !available.some((room) => room.id === chosen))
      blockers.push(
        `Elegí una habitación disponible para ${r.reservationCode}; la anterior ya no está disponible.`,
      );
    return {
      id: r.id,
      code: r.reservationCode,
      category:
        roomTypes.find((t) => t.id === r.roomTypeId)?.name || r.roomTypeId,
      checkIn: r.checkInDate,
      checkOut: r.checkOutDate,
      total: r.totalRoomAmount || "0",
      roomId: chosen,
      originalRoomNumber: r.room?.roomNumber || "Sin habitación",
      rooms: available
        .map((room) => ({ id: room.id, number: room.roomNumber }))
        .sort((a, b) =>
          a.number.localeCompare(b.number, "es", { numeric: true }),
        ),
    };
  });
  for (const row of rows)
    if (
      rows.some(
        (other) =>
          other.id !== row.id &&
          other.roomId &&
          other.roomId === row.roomId &&
          other.checkIn < row.checkOut &&
          other.checkOut > row.checkIn,
      )
    )
      blockers.push(
        "Dos reservas no pueden restaurarse en la misma habitación para fechas superpuestas.",
      );
  const blocks = [...plans.values()].map((p) => ({
    id: p.id,
    category:
      roomTypes.find((t) => t.id === p.data.roomTypeId)?.name ||
      p.data.roomTypeId,
    beforeQuantity: p.id ? Number(p.data.quantity) : 0,
    quantity: Math.max(Number(p.data.quantity), p.members.size),
    checkIn: p.data.blockCheckInDate || group.checkInDate,
    checkOut: p.data.blockCheckOutDate || group.checkOutDate,
  }));
  // A physically free room can still be committed to another group's quota.
  // Forecast the complete restored structure without making preview writes.
  const [inventoryGroups, inventoryBlocks, inventoryLinks] = await Promise.all([
    db
      .select({
        id: groups.id,
        name: groups.name,
        status: groups.status,
        checkInDate: groups.checkInDate,
        checkOutDate: groups.checkOutDate,
      })
      .from(groups),
    db.select().from(groupRoomBlocks),
    db.select().from(groupReservationLinks),
  ]);
  const plannedIds = new Set(
    [...plans.values()].map((p) => p.id).filter(Boolean),
  );
  const forecastBlocks = [
    ...inventoryBlocks.filter((b) => !plannedIds.has(b.id)),
    ...[...plans.values()].map((p) => ({
      ...p.data,
      quantity: Math.max(Number(p.data.quantity), p.members.size),
    })),
  ];
  const groupByReservation = new Map(
    inventoryLinks.map((l) => [l.reservationId, l.groupId]),
  );
  const restoredRooms = new Map(rows.map((r) => [r.id, r.roomId]));
  const physicalTypes = new Map(
    rooms.map((room) => [room.id, room.roomTypeId]),
  );
  const forecastReservations = allReservations.flatMap((r) => {
    const candidate = restoredRooms.has(r.id)
      ? {
          ...r,
          status: "confirmed",
          roomId: restoredRooms.get(r.id) || r.roomId,
        }
      : r;
    return roomAssignments(candidate).map((span) => ({
      ...candidate,
      roomId: span.roomId,
      physicalRoomTypeId: physicalTypes.get(span.roomId) || span.roomTypeId,
      checkInDate: span.from,
      checkOutDate: span.to,
      groupId: groupByReservation.get(r.id) || null,
    }));
  });
  const inventoryConflicts = [...plans.values()]
    .map((p) => {
      const checkIn = p.data.blockCheckInDate || group.checkInDate;
      const checkOut = p.data.blockCheckOutDate || group.checkOutDate;
      const capacityRooms = rooms.filter(
        (room) =>
          room.roomTypeId === p.data.roomTypeId &&
          isOperationalInventoryRoom(room) &&
          !["maintenance", "oos"].includes(room.status),
      );
      const capacity = Object.fromEntries(
        calendarNights(checkIn, checkOut).map((date) => [
          date,
          capacityRooms.filter(
            (room) =>
              !normalizedMaintenance.some(
                (m) =>
                  m.roomId === room.id &&
                  m.blockFrom <= date &&
                  date < m.blockTo,
              ),
          ).length,
        ]),
      );
      return evaluateGroupInventory({
        roomTypeId: p.data.roomTypeId,
        checkIn,
        checkOut,
        operationalInventory: capacityRooms.length,
        operationalInventoryByDate: capacity,
        groups: inventoryGroups,
        blocks: forecastBlocks,
        reservations: forecastReservations,
        contextGroupId: groupId,
        candidateUnits: 0,
      });
    })
    .filter(Boolean);
  if (inventoryConflicts.length)
    blockers.push(
      "La recuperación supera el inventario o los cupos comprometidos con otros grupos. Revisá la disponibilidad antes de restaurar.",
    );
  const preview: GroupRestorePreview = {
    fingerprint: payloadHash({
      group: {
        id: group.id,
        status: group.status,
        checkIn: group.checkInDate,
        checkOut: group.checkOutDate,
      },
      blocks: [...group.blocks].sort((a, b) => a.id.localeCompare(b.id)),
      links,
      attach,
      facts,
      releases,
      rows,
      blocksPlan: blocks,
      inventoryConflicts,
    }),
    canRestore: !blockers.length,
    blockers: [...new Set(blockers)],
    rows,
    blocks,
    recoveredActiveSlots,
  };
  return { group, target, plans, preview };
}
export const previewGroupRestoration = (
  groupId: string,
  input: GroupRestoreChoice,
) =>
  withReadOnlyDatabaseTransaction(
    async () => (await restorationState(groupId, input)).preview,
  );
export async function restoreGroupReservations(
  groupId: string,
  input: GroupRestoreChoice & {
    fingerprint: string;
    reason: string;
    confirmed: true;
  },
  actor: Actor,
) {
  return locked(groupId, async () => {
    const state = await restorationState(groupId, input);
    if (!state.preview.canRestore) throw fail(state.preview.blockers[0]);
    if (input.fingerprint !== state.preview.fingerprint)
      throw fail(
        "El grupo, los cupos o la disponibilidad cambiaron. Revisá otra vez la restauración.",
        "GROUP_BLOCK_PREVIEW_STALE",
      );
    for (const p of state.plans.values()) {
      const quantity = Math.max(Number(p.data.quantity), p.members.size);
      let blockId = p.id;
      if (!blockId) {
        const [created] = await db
          .insert(groupRoomBlocks)
          .values({ ...p.data, quantity })
          .returning();
        blockId = created.id;
      } else if (quantity !== p.data.quantity)
        await db
          .update(groupRoomBlocks)
          .set({ quantity })
          .where(eq(groupRoomBlocks.id, blockId));
      await db
        .update(groupReservationLinks)
        .set({ blockId })
        .where(
          and(
            eq(groupReservationLinks.groupId, groupId),
            inArray(groupReservationLinks.reservationId, [...p.members]),
          ),
        );
    }
    await withReviewedGroupRestore(
      state.target.map((r) => r.id),
      async () => {
        for (const r of state.target) {
          const row = state.preview.rows.find((row) => row.id === r.id)!;
          await storage.updateReservation(r.id, {
            status: "confirmed",
            roomId: row.roomId!,
            lastModifiedBy: actor.id || r.lastModifiedBy,
            _inventoryContextGroupId: groupId,
          } as any);
          await db.insert(reservationChangelog).values({
            reservationId: r.id,
            operador: actor.name,
            tipo: "restauracion",
            descripcion: `Cupo de grupo restaurado a Confirmada, sin check-in. Habitación ${row.rooms.find((room) => room.id === row.roomId)?.number}. Se conservan código, fechas y precios. Motivo: ${input.reason}`,
          });
        }
      },
    );
    const conflict = await storage.validateGroupInventory(
      groupId,
      state.group.status,
    );
    if (conflict)
      throw fail(
        "La recuperación excede el inventario comprometido. Revisá los cupos y la disponibilidad del grupo.",
        conflict.code,
      );
    await db.insert(auditLogs).values({
      userId: actor.id || null,
      userName: actor.name,
      action: "update",
      module: "groups",
      entityType: "group",
      entityId: groupId,
      description: "Reservas de cupo restauradas conservando su contrato",
      details: JSON.stringify({
        reason: input.reason,
        preview: state.preview,
        reservationIds: state.target.map((r) => r.id),
      }),
      timestamp: new Date(),
    });
    return {
      reservationIds: state.target.map((r) => r.id),
      restoredCount: state.target.length,
      recoveredActiveSlots: state.preview.recoveredActiveSlots,
    };
  });
}

/** Release one contractual slot with no reservation. Existing room accounts,
 * allocations and fiscal documents are never edited or cancelled here. */
async function slotReleaseState(blockId: string) {
  const [block] = await db
    .select()
    .from(groupRoomBlocks)
    .where(eq(groupRoomBlocks.id, blockId));
  if (!block)
    throw Object.assign(new Error("Bloque no encontrado."), {
      statusCode: 404,
    });
  const group = await getGroup(block.groupId);
  const summary = summarizeGroupBlocks(group);
  const allocation = summary.byBlock[block.id];
  const linked = [...allocation.reservations].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const blockers: string[] = [];
  if (["cancelled", "finished"].includes(group.status))
    blockers.push("El grupo está cerrado o cancelado.");
  if (
    allocation.reviewReservationIds.length ||
    summary.unresolved.some(
      (row) => row.reservation.roomTypeId === block.roomTypeId,
    )
  )
    blockers.push(
      "Hay reservas de esta categoría por ubicar en un bloque. Revisá su asignación antes de liberar cupos.",
    );
  if (linked.length >= block.quantity)
    blockers.push(
      "No hay cupos sin reserva en este bloque. Una reserva pendiente debe revisarse individualmente.",
    );
  const dates = {
    checkIn: allocation.checkInDate,
    checkOut: allocation.checkOutDate,
  };
  const preview: GroupSlotReleasePreview = {
    fingerprint: payloadHash({
      block,
      group: {
        id: group.id,
        status: group.status,
        checkIn: group.checkInDate,
        checkOut: group.checkOutDate,
      },
      linked,
      review: allocation.reviewReservationIds,
    }),
    canRelease: !blockers.length,
    blockers,
    groupName: group.name,
    category:
      group.blocks.find((row) => row.id === blockId)?.roomType?.name ||
      "Categoría",
    beforeQuantity: block.quantity,
    afterQuantity: Math.max(0, block.quantity - 1),
    linkedReservations: linked.length,
    ...dates,
  };
  return { block, group, preview };
}
export const previewGroupSlotRelease = (id: string) =>
  withReadOnlyDatabaseTransaction(
    async () => (await slotReleaseState(id)).preview,
  );
export async function releaseReviewedGroupSlot(
  id: string,
  body: { fingerprint: string; reason: string; confirmed: true },
  actor: Actor,
) {
  const [initial] = await db
    .select()
    .from(groupRoomBlocks)
    .where(eq(groupRoomBlocks.id, id));
  if (!initial)
    throw Object.assign(new Error("Bloque no encontrado."), {
      statusCode: 404,
    });
  return locked(initial.groupId, async () => {
    const state = await slotReleaseState(id);
    if (body.fingerprint !== state.preview.fingerprint)
      throw fail(
        "El bloque o sus reservas cambiaron. Volvé a revisar el cupo.",
        "GROUP_BLOCK_PREVIEW_STALE",
      );
    if (!state.preview.canRelease) throw fail(state.preview.blockers[0]);
    if (!body.confirmed || body.reason.trim().length < 5)
      throw fail("Revisá el cupo e indicá el motivo de la liberación.");
    if (state.preview.afterQuantity === 0) {
      await db
        .update(groupReservationLinks)
        .set({ blockId: null })
        .where(eq(groupReservationLinks.blockId, id));
      await db.delete(groupRoomBlocks).where(eq(groupRoomBlocks.id, id));
    } else
      await db
        .update(groupRoomBlocks)
        .set({ quantity: state.preview.afterQuantity })
        .where(eq(groupRoomBlocks.id, id));
    await db
      .insert(auditLogs)
      .values({
        userId: actor.id || null,
        userName: actor.name,
        action: "update",
        module: "groups",
        entityType: "group",
        entityId: state.group.id,
        description: "Cupo sin reserva liberado del bloque",
        details: JSON.stringify({
          blockId: id,
          beforeQuantity: state.preview.beforeQuantity,
          afterQuantity: state.preview.afterQuantity,
          linkedReservations: state.preview.linkedReservations,
          reason: body.reason.trim(),
        }),
        timestamp: new Date(),
      });
    return { blockId: id, quantity: state.preview.afterQuantity };
  });
}
