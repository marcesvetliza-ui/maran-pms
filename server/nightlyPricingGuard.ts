import { isAccommodationSource } from '@shared/accommodationNights';
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { withInvoiceAdvisoryLock } from "./billing/invoiceAdvisoryLock";
import { initialNightlyPricing, nightlyTotal, amountString, pricingError, isStayExtension, moneyCents, calendarNights, type PricedNight } from "@shared/nightlyPricing";

const financialScope = new AsyncLocalStorage<Set<string>>();
/** Recovery must not wait on an owner lock already held by its own request. */
export const hasFinancialScopeLock = (key: string) => financialScope.getStore()?.has(key) === true;
const nightlyWriter = new AsyncLocalStorage<{ revision:number; dates?:string[]; extension?:boolean }>();
// Trusted server-only initialization; raw request nightlyPricing is still deleted.
const initialQuote = new AsyncLocalStorage<PricedNight[]>();
export const withInitialNightlyQuote = <T>(lines: PricedNight[], action: () => Promise<T>) =>
  initialQuote.run(lines.map(line => ({ ...line })), action);
export const withNightlyWriter = <T>(revision: number, action: () => Promise<T>, dates?:string[]) => nightlyWriter.run({revision,dates}, action);
/** Only the validated stay route can request the exception for new nights. */
export const withStayExtensionWriter = <T>(revision:number,action:()=>Promise<T>)=>nightlyWriter.run({revision,extension:true},action);
export function withFinancialScopeLock<T>(key: string, action: () => Promise<T>): Promise<T> {
  const held = financialScope.getStore();
  if (held?.has(key)) return action();
  return withInvoiceAdvisoryLock(pool, key, () =>
    financialScope.run(new Set([...(held || []), key]), action));
}
export async function withReservationFinancialLocks<T>(ids: string[], action: () => Promise<T>): Promise<T> {
  const keys = [...new Set(ids.map(id => `folio-invoice:${id}`))].sort();
  const c = await pool.connect();
  const acquired: string[] = [];
  try {
    for (const key of keys) { await c.query("SELECT pg_advisory_lock(hashtext($1))", [key]); acquired.push(key); }
    return await financialScope.run(new Set([...(financialScope.getStore() || []), ...keys]), action);
  } finally {
    for (const key of acquired.reverse()) await c.query("SELECT pg_advisory_unlock(hashtext($1))", [key]).catch(() => undefined);
    c.release();
  }
}
export async function withReservationFinancialLock<T>(id: string, action: () => Promise<T>): Promise<T> {
  const links = await db.execute(sql`SELECT group_id FROM group_reservation_links WHERE reservation_id=${id}`);
  const groupId = (links.rows[0] as any)?.group_id;
  const run = () => withFinancialScopeLock(`folio-invoice:${id}`, action);
  return groupId ? withFinancialScopeLock(`group-invoice:${groupId}`, run) : run();
}
const nightlyFields = ["baseRatePerNight", "finalRatePerNight", "totalRoomAmount", "discountType", "discountValue", "nights", "checkInDate", "checkOutDate", "voucherId", "voucherAppliedAmount"];
const financialFields = [...nightlyFields, "earlyCheckInCharge", "lateCheckOutCharge"];
export const mayChangePricing = (patch: Record<string, any>) => patch.status === 'checked_in' || [...financialFields,"earlyCheckIn","earlyCheckInTime","lateCheckOut","lateCheckOutTime"].some(key => patch[key] !== undefined);
const parseMap = (value: any): Record<string, any> | null => {
  try { const parsed = typeof value === "string" ? JSON.parse(value) : value; return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null; }
  catch { return null; }
};
/** Conservative fiscal policy: no attribution to nights; ambiguous fiscal history fails closed. */
export async function accommodationFiscalStatus(id: string, totalCents = 0, editableDates?: string[], executor: Pick<typeof db, "execute"> = db) {
  let coveredCents = 0, ambiguous = false, authorizing = false;
  const result = await executor.execute(sql`
    SELECT id, estado, source_charge_amounts, source_charge_ids, monto_total, monto_acreditado,
      credit_reapplication_intent
    FROM sales_invoices
    WHERE reserva_id=${id} AND tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB','cierre_habitacion')
      AND (estado IN ('emitida','parcial','autorizacion_pendiente')
        OR (estado='anulada' AND credit_reapplication_intent->'checkoutDiscount' IS NOT NULL))
  `);
  for (const invoice of result.rows as any[]) {
    const amounts = parseMap(invoice.source_charge_amounts);
    // No fiscal mapping is not proof of no lodging coverage.
    if (!amounts || Object.keys(amounts).length === 0 || Number(invoice.monto_acreditado || 0) > 0) ambiguous = true;
    const amount = Object.entries(amounts || {}).filter(([key])=>isAccommodationSource(key) && (!editableDates || key==='accommodation' || editableDates.some(date=>key===`accommodation:${date}`))).reduce((sum,[,value])=>sum+Number(value||0),0);
    if (!Number.isFinite(amount) || amount < 0) ambiguous = true;
    else if (amount > 0) {
      if (invoice.estado === "autorizacion_pendiente") authorizing = true;
      else coveredCents += Math.round(amount * 100);
    }
  }
  const group = await executor.execute(sql`
    SELECT si.id FROM sales_invoices si
    JOIN group_reservation_links gl ON gl.group_id=si.group_id
    WHERE gl.reservation_id=${id}
      AND si.estado IN ('emitida','parcial','autorizacion_pendiente')
      AND si.tipo_comprobante IN ('FA','FB','FC','FT','FM','FMB')
    LIMIT 1
  `);
  const blocked = group.rows.length
    ? "La reserva pertenece a un grupo con facturación. Resolvé el ajuste en el Folio Maestro antes de modificar alojamiento."
    : ambiguous || authorizing || coveredCents > 0
      ? "El alojamiento tiene cobertura fiscal o una autorización pendiente. Resolvé primero el ajuste por el circuito fiscal existente; no se modificarán pagos ni Caja." : null;
  const state = group.rows.length ? "grupal" : ambiguous ? "revisar" : authorizing ? "en_curso" : coveredCents >= totalCents && coveredCents > 0 ? "facturado" : coveredCents > 0 ? "parcial" : "pendiente";
  const extensionBlocked=group.rows.length || ambiguous || authorizing || coveredCents>totalCents ? blocked : null;
  return { blocked, state, coveredCents: ambiguous || group.rows.length ? null : coveredCents,
    pendingCents: ambiguous || group.rows.length ? null : Math.max(0, totalCents - coveredCents),extensionBlocked };
}
export async function accommodationFiscalBlock(id: string): Promise<string | null> {
  return (await accommodationFiscalStatus(id)).blocked;
}
export async function initializeNightlyPricing(data: Record<string, any>) {
  // Never accept a client-supplied pricing identity or reconstruct an existing reservation.
  delete data.nightlyPricing; delete data.pricingScheme; delete data.pricingRevision;
  const lines = initialQuote.getStore() ?? initialNightlyPricing(data);
  if (initialQuote.getStore()) {
    const dates = calendarNights(data.checkInDate, data.checkOutDate);
    if (JSON.stringify(lines.map(n => n.date)) !== JSON.stringify(dates) ||
        nightlyTotal(lines) !== moneyCents(data.totalRoomAmount))
      pricingError("La cotización no coincide con las noches o el total de la reserva.");
  }
  data.pricingScheme = "nightly_v1";
  data.nightlyPricing = lines;
  data.pricingRevision = 0;
  data.nights = lines.length;
  data.totalRoomAmount = amountString(nightlyTotal(lines));
  data.finalRatePerNight = amountString(Math.round(nightlyTotal(lines) / lines.length));
}
export async function guardPricingUpdate(existing: Record<string, any>, patch: Record<string, any>, lateCheckoutHandled = false, earlyCheckinHandled = false) {
  const writer = nightlyWriter.getStore();
  const revision = writer?.revision;
  if (revision === undefined) {
    delete patch.pricingScheme; delete patch.nightlyPricing; delete patch.pricingRevision;
  }
  const changed = financialFields.filter(key => patch[key] !== undefined &&
    String(patch[key] ?? "") !== String(existing[key] ?? "") &&
    !(Number.isFinite(Number(patch[key])) && Number(patch[key]) === Number(existing[key])));
  if (revision !== undefined) {
    if (existing.pricingRevision !== revision) pricingError("Otra persona modificó los precios. Actualizá el folio y revisá nuevamente.", 409);
    if (["checked_out", "cancelled", "no_show"].includes(existing.status)) pricingError("La reserva está cerrada y no admite cambios de alojamiento.", 409);
  }
  if (!changed.length && revision === undefined) return;
  if (existing.pricingScheme === "nightly_v1" && revision === undefined && changed.some(key => nightlyFields.includes(key))) {
    pricingError("Esta reserva usa precios por noche. Usá Editar tarifas o Modificar estadía desde el Folio.", 409);
  }
  if (writer?.dates) {
    if (['checkInDate','checkOutDate','nights','earlyCheckInCharge','lateCheckOutCharge','voucherId','voucherAppliedAmount'].some(key=>changed.includes(key))) pricingError('La edición individual no puede cambiar la estadía ni otros cargos.',409);
    const before = existing.nightlyPricing;
    const after = patch.nightlyPricing;
    if (existing.pricingScheme === 'nightly_v1' && (!Array.isArray(before) || !Array.isArray(after) || before.length!==after.length || before.some((n:any,i:number)=>n.date!==after[i].date || (!writer.dates!.includes(n.date) && JSON.stringify(n)!==JSON.stringify(after[i]))))) pricingError('Sólo se puede cambiar la noche seleccionada.',409);
  }
  // Only the storage writer can grant this after preparing the corresponding
  // additional charge in the same transaction. Lodging changes retain their guard.
  if (!writer && changed.every(key => (lateCheckoutHandled && key === 'lateCheckOutCharge') || (earlyCheckinHandled && key === 'earlyCheckInCharge'))) return;
  const fiscal=await accommodationFiscalStatus(existing.id,Number.isFinite(Number(existing.totalRoomAmount))?Math.round(Number(existing.totalRoomAmount)*100):0,writer?.dates);
  if(writer?.extension){
    if(existing.pricingScheme!=='nightly_v1' || !isStayExtension(existing as any,patch as any) ||
      ['earlyCheckInCharge','lateCheckOutCharge','voucherId','voucherAppliedAmount'].some(key=>changed.includes(key)))
      pricingError('La extensión debe conservar el ingreso, las noches anteriores y sus cargos.',409);
    const nights=patch.nightlyPricing;
    const total=nightlyTotal(nights);
    if(moneyCents(existing.totalRoomAmount)!==nightlyTotal(existing.nightlyPricing) ||
      patch.nights!==nights.length || patch.pricingRevision!==revision!+1 ||
      moneyCents(patch.totalRoomAmount)!==total ||
      moneyCents(patch.finalRatePerNight)!==Math.round(total/nights.length) ||
      moneyCents(patch.baseRatePerNight)!==Math.round(nights.reduce((sum:number,n:any)=>sum+n.rateCents,0)/nights.length) ||
      patch.discountType!=='none' || Number(patch.discountValue)!==0)
      pricingError('El total de la extensión no coincide con el detalle de noches.',409);
    if(fiscal.extensionBlocked)pricingError(fiscal.extensionBlocked,409);
  }else if(fiscal.blocked)pricingError(fiscal.blocked,409);
}
