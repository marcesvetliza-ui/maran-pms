import { sql } from "drizzle-orm";
import { db } from "./db";
import { auditLogs, type InsertCharge } from "@shared/schema";

const fail = (message: string) => Object.assign(new Error(message), { statusCode: 409, response: { error: message } });
export function lateCheckoutCents(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const text = String(value);
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) throw fail("El importe total del late debe ser válido y no negativo.");
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
const money = (cents: number) => (cents / 100).toFixed(2);
type ExistingCharge = { id: string; description: string; amount: string; status?: string | null; extension?: boolean };
export type LateCheckoutPlan = {
  reservationId: string; previous: number; baseline: number; total: number; additional: number;
  extension: boolean; time: string | null; actor: string; charges: ExistingCharge[];
};

/** Called under the reservation row and financial locks, inside its update
 * transaction. Reservation metadata is the agreed price; waived/voided old
 * charges are never resurrected by extending that agreement. */
export async function planLateCheckoutExtension(existing: Record<string, any>, patch: Record<string, any>): Promise<LateCheckoutPlan | null> {
  if (patch.lateCheckOut !== undefined && typeof patch.lateCheckOut !== "boolean") throw fail("Indicá si la reserva tiene late check-out.");
  // Operational flags/hours (including group notices) never initialize money.
  if (patch.lateCheckOutCharge === undefined) return null;
  const enabled = patch.lateCheckOut ?? existing.lateCheckOut;
  const previous = existing.lateCheckOut ? lateCheckoutCents(existing.lateCheckOutCharge) : 0;
  const requested = patch.lateCheckOutCharge !== undefined ? lateCheckoutCents(patch.lateCheckOutCharge) : previous;
  if (!enabled) {
    if (existing.lateCheckOut && patch.lateCheckOutCharge !== undefined && requested < previous)
      throw fail("Para quitar o reducir un late ya registrado, corregí su cargo desde el Folio. La ampliación conserva los cargos anteriores.");
    return null;
  }
  if (requested === previous && existing.lateCheckOut) return null; // Time-only changes and identical retries.
  if (["checked_out", "cancelled", "no_show"].includes(patch.status ?? existing.status))
    throw fail("La reserva está cerrada. Registrá el adicional por el circuito de cargos posteriores al check-out.");
  const found = await db.execute(sql`SELECT c.id,c.description,c.amount::text,c.status,
    EXISTS(SELECT 1 FROM folio_movements fm WHERE fm.source_id=c.id AND fm.source_type='late_checkout_extension' AND fm.type='charge') AS extension
    FROM charges c WHERE c.reservation_id=${existing.id}
      AND (c.description ~ '^Late Check-out( [0-9]{2}:[0-9]{2}( hs)?)?$'
        OR EXISTS(SELECT 1 FROM folio_movements fm WHERE fm.source_id=c.id
          AND fm.source_type IN ('late_checkout','late_checkout_extension') AND fm.type='charge'))
    ORDER BY c.id FOR UPDATE OF c`);
  const history = found.rows as ExistingCharge[];
  const charges = history.filter(charge => !charge.status || charge.status === "active");
  const activeTotal = charges.reduce((sum, charge) => sum + lateCheckoutCents(charge.amount), 0);
  // When the original fee is traceable, active charges are authoritative,
  // including any previous void. In incomplete legacy history, preserve the
  // saved agreement rather than manufacture its old fee a second time.
  const baseline = history.some(charge => !charge.extension) ? activeTotal : Math.max(previous, activeTotal);
  if (requested < baseline) throw fail("El total solicitado es menor que los cargos de late registrados. Revisá esos cargos en el Folio antes de reducirlos.");
  const folio = await db.execute(sql`SELECT status FROM folios WHERE entity_type='reservation' AND entity_id=${existing.id}`);
  if ((folio.rows[0] as any)?.status === "closed" && requested > baseline) throw fail("El folio está cerrado. Usá el circuito de cargos posteriores al check-out para registrar el adicional.");
  patch.lateCheckOutCharge = money(requested);
  return { reservationId: existing.id, previous, baseline, total: requested, additional: requested - baseline,
    extension: baseline > 0, time: patch.lateCheckOutTime !== undefined ? patch.lateCheckOutTime : existing.lateCheckOutTime ?? null,
    actor: patch.lastModifiedBy || "Sistema", charges };
}

type Writer = {
  createCharge: (charge: InsertCharge) => Promise<{ id: string }>;
  addFolioCharge: (amount: number, description: string, sourceType: string, sourceId: string, actor: string) => Promise<unknown>;
};
export async function recordLateCheckoutExtension(plan: LateCheckoutPlan, date: string, writer: Writer) {
  // Reuse old movements exactly as stored. Only a missing projection of an
  // already existing charge is added; invoices, payments and old charges stay intact.
  const usedLegacy = new Set<string>();
  for (const charge of plan.charges) {
    const movement = await db.execute(sql`SELECT id FROM folio_movements WHERE source_id=${charge.id} LIMIT 1`);
    if (movement.rows.length) continue;
    // A no-cost hour change may have changed the legacy movement's label at
    // check-in while the original charge/invoice retained its old label.
    const legacy = await db.execute(sql`SELECT id FROM folio_movements WHERE type='charge' AND source_type='room'
      AND source_id=${plan.reservationId} AND amount=${charge.amount}::numeric
      AND description ~ '^Late Check-out( [0-9]{2}:[0-9]{2}( hs)?)?$' ORDER BY id FOR UPDATE`);
    const match = (legacy.rows as {id:string}[]).find(row => !usedLegacy.has(row.id));
    if (match) { usedLegacy.add(match.id); continue; }
    await writer.addFolioCharge(Number(charge.amount), charge.description, "late_checkout", charge.id, plan.actor);
  }
  if (!plan.additional) return;
  const description = `${plan.extension ? "Extensión Late Check-out" : "Late Check-out"}${plan.time ? " " + plan.time : ""}`;
  const charge = await writer.createCharge({ reservationId: plan.reservationId, description,
    amount: money(plan.additional), date, category: "otros", createdBy: plan.actor });
  await writer.addFolioCharge(plan.additional / 100, description, plan.extension ? "late_checkout_extension" : "late_checkout", charge.id, plan.actor);
  await db.insert(auditLogs).values({ userName: plan.actor, action: "update", module: "reservations",
    entityType: "reservation", entityId: plan.reservationId,
    description: "Late check-out: adicional registrado sin modificar los cargos anteriores",
    details: JSON.stringify({ previousTotal: money(plan.previous), pricedBaseline: money(plan.baseline), agreedTotal: money(plan.total), additional: money(plan.additional), chargeId: charge.id, time: plan.time }), timestamp: new Date() });
}
