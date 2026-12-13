import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from './db';
import { auditLogs, reservationChangelog, type InsertCharge } from '@shared/schema';
import { invoiceSourceConflictFromRows } from './billing/chargeFiscalHistory';

const fail = (error: string): never => { throw Object.assign(new Error(error), { statusCode: 409, response: { error } }); };
function cents(value: unknown): number {
  if (value == null || value === '') return 0;
  const text = String(value);
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) fail('El importe del early debe ser válido y no negativo.');
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
const money = (value: number) => (value / 100).toFixed(2);
type EarlyPlan = { reservationId: string; chargeId: string; amount: string; description: string; create: boolean; actor: string };

/** Only an explicit priced agreement (or the check-in transition) materializes
 * money. Flags and hours from web check-in/group notices do not create charges.
 * Runs under the reservation financial/row locks in its storage transaction. */
export async function planEarlyCheckinCharge(existing: Record<string, any>, patch: Record<string, any>): Promise<EarlyPlan | null> {
  if (patch.earlyCheckIn !== undefined && typeof patch.earlyCheckIn !== 'boolean') fail('Indicá si la reserva tiene early check-in.');
  if (patch.earlyCheckInCharge === undefined) return null;
  const requested = cents(patch.earlyCheckInCharge);
  const previous = existing.earlyCheckIn ? cents(existing.earlyCheckInCharge) : 0;
  const enabled = patch.earlyCheckIn ?? existing.earlyCheckIn;
  if (!enabled) {
    if (previous > requested) fail('Para quitar un early con importe, revisá su cargo desde el Folio.');
    return null;
  }
  const history = (await db.execute(sql`SELECT c.* FROM charges c WHERE c.reservation_id=${existing.id}
    AND (c.description ~ '^Early Check-in( [0-9]{2}:[0-9]{2}( hs)?)?$'
      OR EXISTS(SELECT 1 FROM folio_movements fm WHERE fm.source_id=c.id AND fm.source_type='early_checkin' AND fm.type='charge'))
    ORDER BY c.id FOR UPDATE OF c`)).rows as any[];
  const active = history.filter(row => row.status === 'active');
  if (active.length > 1) fail('Hay más de un cargo de early. Revisalos en el Folio antes de guardar su importe.');
  if (!active.length && history.length) {
    // A void is intentional. Saving the same agreement must never restore it.
    if (requested === previous) return null;
    fail('El early tiene cargos anulados. Revisá su historial desde el Folio antes de volver a cobrarlo.');
  }
  const charge = active[0];
  if (charge && cents(charge.amount) !== requested) fail('El early ya tiene un cargo registrado. Para cambiar su importe usá el lápiz de ese cargo en el Folio.');
  if (!requested) { patch.earlyCheckInCharge = '0.00'; return null; }
  if (['checked_out', 'cancelled', 'no_show'].includes(patch.status ?? existing.status)) fail('La reserva está cerrada. Revisá el early por el circuito de cargos posteriores al check-out.');
  const folio = (await db.execute(sql`SELECT id,status,closed_at FROM folios WHERE entity_type='reservation' AND entity_id=${existing.id} FOR UPDATE`)).rows[0] as any;
  if (folio && (folio.status !== 'open' || folio.closed_at)) fail('El folio está cerrado y no admite registrar el early desde Editar reserva.');
  const legacy = (await db.execute(sql`SELECT * FROM folio_movements WHERE folio_id=${folio?.id ?? ''} AND type='charge'
    AND source_type='room' AND source_id=${existing.id} AND description ~ '^Early Check-in( [0-9]{2}:[0-9]{2}( hs)?)?$' FOR UPDATE`)).rows as any[];
  if (charge) {
    if (charge.category !== 'otros' || charge.is_recurring || !Array.isArray(charge.billing_transfers) || charge.billing_transfers.length
      || (await db.execute(sql`SELECT id FROM charges WHERE id<>${charge.id} AND description LIKE ${'%[xfer:' + charge.id + ']%'} LIMIT 1`)).rows.length) fail('El early tiene otro origen o transferencias. Revisalo desde el Folio.');
    const movements = (await db.execute(sql`SELECT fm.*,f.entity_id,f.entity_type FROM folio_movements fm JOIN folios f ON f.id=fm.folio_id WHERE fm.source_id=${charge.id} FOR UPDATE OF fm`)).rows as any[];
    if (movements.length) {
      const movement = movements[0];
      if (movements.length !== 1 || legacy.length || movement.type !== 'charge' || !['charge','early_checkin'].includes(movement.source_type)
        || movement.entity_type !== 'reservation' || movement.entity_id !== existing.id
        || cents(movement.amount) !== requested || movement.description !== charge.description) fail('El cargo de early y su folio no coinciden. Requieren revisión.');
      if ((await db.execute(sql`SELECT id FROM folio_movements WHERE voided_movement_id=${movement.id} LIMIT 1`)).rows.length) fail('El early tiene ajustes vinculados. Revisalos desde el Folio.');
      patch.earlyCheckInCharge = money(requested);
      return null;
    }
    if (legacy.length) {
      if (legacy.length !== 1 || cents(legacy[0].amount) !== requested) fail('El early tiene movimientos históricos que requieren revisión.');
      if ((await db.execute(sql`SELECT id FROM folio_movements WHERE voided_movement_id=${legacy[0].id} LIMIT 1`)).rows.length) fail('El early tiene una anulación histórica. Revisala desde el Folio.');
      return null; // Keep an existing legacy projection; do not double the ledger.
    }
  } else if (legacy.length || (await db.execute(sql`SELECT fm.id FROM folio_movements fm WHERE fm.folio_id=${folio?.id ?? ''}
    AND (fm.source_type='early_checkin' OR (fm.type='charge' AND fm.description ~ '^Early Check-in( [0-9]{2}:[0-9]{2}( hs)?)?$')) LIMIT 1`)).rows.length) {
    fail('El folio ya tiene un movimiento de early sin un cargo único vinculado. Revisalo antes de agregar otro.');
  }
  const chargeId = charge?.id ?? randomUUID();
  const invoices = (await db.execute(sql`WITH RECURSIVE history(id) AS (
    SELECT si.id FROM sales_invoices si WHERE si.reserva_id=${existing.id}
      OR si.folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=${existing.id})
      OR si.group_id IN(SELECT group_id FROM group_reservation_links WHERE reservation_id=${existing.id})
    UNION SELECT child.id FROM sales_invoices child JOIN history parent ON child.nota_credito_id=parent.id)
    SELECT si.*,to_jsonb(si)->>'monto_total' AS monto_total,to_jsonb(si)->>'monto_acreditado' AS monto_acreditado,
      to_jsonb(si)->>'reconciliation_status' AS reconciliation_status FROM sales_invoices si JOIN history h ON h.id=si.id`)).rows as any[];
  const conflict = invoiceSourceConflictFromRows(invoices, existing.id, chargeId);
  if (conflict) fail(`No se pudo registrar el early con seguridad: ${conflict}`);
  patch.earlyCheckInCharge = money(requested);
  const time = patch.earlyCheckInTime !== undefined ? patch.earlyCheckInTime : existing.earlyCheckInTime;
  return { reservationId: existing.id, chargeId, amount: money(requested), description: charge?.description ?? `Early Check-in${time ? ' ' + time : ''}`,
    create: !charge, actor: patch.lastModifiedBy || 'Sistema' };
}

export async function recordEarlyCheckinCharge(plan: EarlyPlan, date: string, writer: {
  createCharge: (charge: InsertCharge) => Promise<{ id: string }>;
  addFolioCharge: (amount: number, description: string, sourceType: string, sourceId: string, actor: string) => Promise<unknown>;
}) {
  const charge = plan.create ? await writer.createCharge({ reservationId: plan.reservationId, description: plan.description,
    amount: plan.amount, date, category: 'otros', createdBy: plan.actor }) : { id: plan.chargeId };
  await writer.addFolioCharge(Number(plan.amount), plan.description, 'early_checkin', charge.id, plan.actor);
  await db.insert(auditLogs).values({ userName: plan.actor, action: 'update', module: 'reservations', entityType: 'reservation', entityId: plan.reservationId,
    description: 'Early check-in: cargo y folio registrados juntos', details: JSON.stringify({ chargeId: charge.id, amount: plan.amount, created: plan.create }), timestamp: new Date() });
  await db.insert(reservationChangelog).values({ reservationId: plan.reservationId, operador: plan.actor, tipo: 'cargo', descripcion: `Early check-in: $${plan.amount} registrado en el Folio.` });
}
