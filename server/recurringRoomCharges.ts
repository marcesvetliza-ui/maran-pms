import { sql } from "drizzle-orm";
import { db } from "./db";
import { invoiceSourceConflictFromRows } from "./billing/chargeFiscalHistory";
import { groupMoneyCents } from "@shared/groupAccount";
const fail = (message: string): never => {
  throw Object.assign(new Error(message), { statusCode: 409 });
};
const money = (cents: number) => (cents / 100).toFixed(2);
export const recurringDescription = (description: string, nights: number) =>
  description.replace(/\s*\(x\d+\)\s*$/, "").trim() + ` (x${nights})`;
export type RecurringChargeChange = {
  id: string;
  description: string;
  previousAmount: string;
  newAmount: string;
  unitAmount: string;
  nights: number;
  movementId: string;
  folioId: string;
  hospitalityUnits: number | null;
};

/** Reads authoritative recurring metadata, never a description or catalogue label
 * to decide whether a charge follows the stay. Runs in the caller's transaction. */
export async function planRecurringRoomCharges(
  reservationId: string,
  nights: number,
  lock = false,
): Promise<RecurringChargeChange[]> {
  const charges = (
    await db.execute(
      sql`SELECT * FROM charges WHERE reservation_id=${reservationId} AND is_recurring=true AND status='active' ORDER BY id ${lock ? sql`FOR UPDATE` : sql``}`,
    )
  ).rows as any[];
  if (!charges.length) return [];
  if (!Number.isInteger(nights) || nights < 1 || nights > 730)
    fail("La estadía debe tener entre 1 y 730 noches para recalcular los cargos por noche.");
  const invoices = (
    await db.execute(sql`WITH RECURSIVE history(id) AS (
  SELECT si.id FROM sales_invoices si WHERE si.reserva_id=${reservationId}
   OR si.folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=${reservationId})
   OR si.group_id IN(SELECT group_id FROM group_reservation_links WHERE reservation_id=${reservationId})
  UNION SELECT child.id FROM sales_invoices child JOIN history parent ON child.nota_credito_id=parent.id)
  SELECT si.*,to_jsonb(si)->>'monto_total' AS monto_total,to_jsonb(si)->>'monto_acreditado' AS monto_acreditado,
   to_jsonb(si)->>'reconciliation_status' AS reconciliation_status FROM sales_invoices si JOIN history h ON h.id=si.id`)
  ).rows as any[];
  const changes: RecurringChargeChange[] = [];
  for (const charge of charges) {
    const label = `El cargo por noche "${charge.description}"`;
    let price: number, total: number;
    try {
      price = groupMoneyCents(charge.unit_amount);
      total = groupMoneyCents(charge.amount);
    } catch {
      fail(
        `${label} no conserva un precio por noche válido. Revisalo antes de modificar la estadía.`,
      );
    }
    if (price! <= 0) fail(`${label} no conserva un precio por noche válido.`);
    const next = price! * nights;
    if (!Number.isSafeInteger(next) || next > 9999999999)
      fail(`${label} supera el importe permitido.`);
    const description = recurringDescription(charge.description, nights);
    if (
      next === total! &&
      description === charge.description &&
      (charge.hospitality_units == null || charge.hospitality_units === nights)
    )
      continue;
    const conflict = invoiceSourceConflictFromRows(
      invoices,
      reservationId,
      charge.id,
    );
    if (conflict) fail(`${label}: ${conflict}`);
    if (
      !Array.isArray(charge.billing_transfers) ||
      charge.billing_transfers.length
    )
      fail(
        `${label} tiene una transferencia de facturación o un origen que requiere revisión.`,
      );
    const otherTransfers = await db.execute(
      sql`SELECT id FROM charges WHERE id<>${charge.id} AND description LIKE ${"%[xfer:" + charge.id + "]%"} LIMIT 1`,
    );
    if (otherTransfers.rows.length)
      fail(
        `${label} fue transferido a otra cuenta. Revisá ese traslado antes de cambiar sus noches.`,
      );
    const mirrors = (
      await db.execute(
        sql`SELECT fm.*,f.entity_type,f.entity_id,f.status AS folio_status,f.closed_at FROM folio_movements fm JOIN folios f ON f.id=fm.folio_id WHERE fm.source_id=${charge.id} ${lock ? sql`FOR UPDATE OF fm,f` : sql``}`,
      )
    ).rows as any[];
    const mirror = mirrors[0];
    if (
      mirrors.length !== 1 ||
      !mirror ||
      mirror.source_type !== "charge" ||
      mirror.type !== "charge" ||
      mirror.entity_type !== "reservation" ||
      mirror.entity_id !== reservationId ||
      mirror.folio_status !== "open" ||
      mirror.closed_at ||
      groupMoneyCents(mirror.amount) !== total! ||
      mirror.description !== charge.description
    )
      fail(
        `${label} no coincide con un movimiento único de su folio abierto. Requiere revisión antes de cambiar la estadía.`,
      );
    const adjustments = await db.execute(
      sql`SELECT id FROM folio_movements WHERE voided_movement_id=${mirror.id} LIMIT 1`,
    );
    if (adjustments.rows.length)
      fail(`${label} tiene ajustes vinculados que requieren revisión.`);
    changes.push({
      id: charge.id,
      description,
      previousAmount: money(total!),
      newAmount: money(next),
      unitAmount: money(price!),
      nights,
      movementId: mirror.id,
      folioId: mirror.folio_id,
      hospitalityUnits: charge.hospitality_units,
    });
  }
  return changes;
}

export async function applyRecurringRoomCharges(
  reservationId: string,
  nights: number,
  actor: { id: string; name: string },
) {
  const changes = await planRecurringRoomCharges(reservationId, nights, true);
  if (!changes.length) return changes;
  await db.execute(
    sql`SELECT set_config('hospitality.actor_id',${actor.id},true),set_config('hospitality.actor_name',${actor.name},true)`,
  );
  for (const change of changes) {
    await db.execute(
      sql`UPDATE charges SET amount=${change.newAmount},description=${change.description},hospitality_units=CASE WHEN hospitality_units IS NULL THEN NULL ELSE ${nights}::integer END WHERE id=${change.id}`,
    );
    await db.execute(
      sql`UPDATE folio_movements SET amount=${change.newAmount},description=${change.description} WHERE id=${change.movementId}`,
    );
    await db.execute(
      sql`UPDATE folios SET total_charges=total_charges+(${change.newAmount}::numeric-${change.previousAmount}::numeric),balance=balance+(${change.newAmount}::numeric-${change.previousAmount}::numeric) WHERE id=${change.folioId}`,
    );
    await db.execute(
      sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${actor.id},${actor.name},'update','charges','reservation_recurring_charge',${change.id},'Cargo por noche recalculado por cambio de estadía',${JSON.stringify(change)},now())`,
    );
  }
  return changes;
}
