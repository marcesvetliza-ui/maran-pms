import { sql } from 'drizzle-orm';
import { accommodationNights } from '@shared/accommodationNights';
import { tourismVatFromInvoice, type TourismVatBasis } from '@shared/tourismVat';
import { channelSourcePricing } from '../channex/sourcePricing';
import { rateUnits } from '../channex/settlement';

const unknown = (source?: string): TourismVatBasis => ({ origin: 'ota', status: 'unconfirmed', ...(source ? { source } : {}) });
export function otaTourismVatBasis(reservation: any, evidence: any): TourismVatBasis {
  const source = evidence ? `channex:${evidence.revision_id}:${evidence.remote_room_id}` : undefined;
  if (!evidence) return unknown();
  const pricing = channelSourcePricing(evidence.payload);
  const room = pricing?.rooms.find(room => room.key === evidence.remote_room_id);
  const rawRooms = evidence.payload?.attributes?.rooms;
  const rawRoom = Array.isArray(rawRooms) ? rawRooms.find((r: any) =>
    (r?.booking_room_id || r?.id || (rawRooms.length === 1 ? 'single' : null)) === evidence.remote_room_id) : null;
  if (!pricing || !room || room.status !== 'reported' || !Array.isArray(rawRoom?.taxes)) return unknown(source);
  if (pricing.rooms.reduce((total, r) => total + (r.totalCents || 0), 0) !== pricing.totalCents) return unknown(source);
  // An empty list is not a declaration of VAT exemption. Only an explicit VAT
  // entry establishes a commercial amount, including an explicitly reported 0.
  const vat = rawRoom.taxes.filter((t: any) => t.type === 'Value Added Tax (VAT)');
  if (!vat.length) return unknown(source);
  const sourceVat = vat.reduce((sum: number, t: any) => sum + Math.round(Number(t.total_price) * 100), 0);
  const sourceTotal = Math.round(Number(evidence.source_total) * 100);
  const gross = Math.round(Number(reservation.totalRoomAmount) * 100);
  const nights = accommodationNights(reservation);
  const settled = evidence.settlement_nights;
  const a = evidence.payload.attributes;
  if (a.arrival_date !== reservation.checkInDate || a.departure_date !== reservation.checkOutDate ||
      pricing.currency !== evidence.source_currency || room.totalCents !== sourceTotal ||
      evidence.settlement_currency !== 'ARS' || gross !== Math.round(Number(evidence.settlement_total) * 100) ||
      !nights.length || !Array.isArray(settled) || settled.length !== nights.length ||
      settled.some(s => !s || !Number.isSafeInteger(s.rateCents) || !Number.isSafeInteger(s.discountCents || 0)) ||
      nights.some(n => !settled.some(s => s.date === n.date && s.rateCents - (s.discountCents || 0) === Math.round(n.amount * 100))))
    return unknown(source);
  let vatCents: number;
  try {
    if (evidence.source_currency === 'ARS') vatCents = sourceVat;
    else if (evidence.source_currency === 'USD') vatCents = Number((BigInt(sourceVat) * rateUnits(evidence.exchange_rate) + 500_000n) / 1_000_000n);
    else return unknown(source);
  } catch { return unknown(source); }
  if (!Number.isSafeInteger(vatCents) || vatCents < 0 || vatCents > gross || !Number.isSafeInteger(gross) || gross <= 0)
    return unknown(source);
  const pieces = nights.map(n => {
    const numerator = BigInt(vatCents) * BigInt(Math.round(n.amount * 100));
    return { id: n.id, grossCents: Math.round(n.amount * 100), vatCents: Number(numerator / BigInt(gross)), remainder: numerator % BigInt(gross) };
  });
  let extra = vatCents - pieces.reduce((sum, p) => sum + p.vatCents, 0);
  for (const p of [...pieces].sort((a, b) => a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1))
    if (extra-- > 0) p.vatCents++;
  return { origin: 'ota', status: 'reported', source, sources: {
    accommodation: { grossCents: gross, vatCents },
    ...Object.fromEntries(pieces.map(p => [p.id, { grossCents: p.grossCents, vatCents: p.vatCents }])),
  } };
}

/** Read only the applied revision, never a newer unassigned channel revision. */
export async function loadReservationTourismVat(reservation: any): Promise<TourismVatBasis> {
  if (String(reservation.source || '').toLowerCase() !== 'ota' && !reservation.externalReservationId)
    return { origin: 'pms', status: 'reported' };
  const { db } = await import('../db');
  const ready = (await db.execute(sql`SELECT to_regclass('public.channex_inbound_settlements') IS NOT NULL
    AND to_regclass('public.channex_inbound_revisions') IS NOT NULL AS ready`)).rows[0] as any;
  if (!ready?.ready) return unknown();
  const evidence = (await db.execute(sql`SELECT s.revision_id,s.remote_room_id,s.source_currency,s.source_total,
    s.exchange_rate,s.settlement_currency,s.settlement_total,s.settlement_nights,r.payload
    FROM channex_inbound_settlements s JOIN channex_inbound_revisions r
    ON r.connection_id=s.connection_id AND r.revision_id=s.revision_id
    WHERE s.reservation_id=${reservation.id}
    ORDER BY s.created_at DESC,s.revision_id DESC LIMIT 1`)).rows[0];
  return otaTourismVatBasis(reservation, evidence);
}

/** The persisted document owns the adjustment, including after a process crash. */
export async function applyTourismVatWaiver(invoice: any, actor?: string, executor?: { execute: (query: any) => Promise<any> }): Promise<void> {
  const reservationId = invoice.reserva_id ?? invoice.reservaId;
  if ((invoice.tipo_comprobante ?? invoice.tipoComprobante) !== 'FT' || !reservationId) return;
  const write = async (target: { execute: (query: any) => Promise<any> }) => {
    const snapshot = tourismVatFromInvoice(invoice);
    let amounts = invoice.source_charge_amounts ?? invoice.sourceChargeAmounts;
    if (typeof amounts === 'string') amounts = JSON.parse(amounts);
    const { getArgentinaToday } = await import('../db-storage');
    for (const [sourceId, amount] of Object.entries(amounts || {})) {
      const waived = snapshot ? (snapshot.sources[sourceId]?.waivedCents || 0) / 100 : Number((Number(amount) * 0.21).toFixed(2));
      if (!Number.isFinite(waived) || waived <= 0) continue;
      const marker = `[ft:${invoice.id}:${sourceId}]`;
      const point = invoice.punto_venta ?? invoice.puntoVenta;
      await target.execute(sql`INSERT INTO charges(reservation_id,description,amount,date,category,created_by,status)
        SELECT ${reservationId},
          ${`Reintegro turismo — Factura T ${String(point).padStart(4, '0')}-${String(invoice.numero).padStart(8, '0')} (Decreto 1043/2016) ${marker}`},
          ${String(-waived)},${getArgentinaToday()},'adjustment',${actor || invoice.operador || 'Sistema'},'active'
        WHERE NOT EXISTS(SELECT 1 FROM charges WHERE reservation_id=${reservationId} AND description LIKE ${`%${marker}%`})`);
    }
  };
  if (executor) { await write(executor); return; }
  const { db, withDatabaseTransaction } = await import('../db');
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT id FROM sales_invoices WHERE id=${Number(invoice.id)} FOR UPDATE`);
    await write(db);
  });
}
