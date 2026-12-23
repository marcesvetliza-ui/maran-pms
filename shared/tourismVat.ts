import { isAccommodationSource } from './accommodationNights';

/** Commercial price evidence, never a certification of eligibility for Factura T. */
export type TourismVatBasis = {
  origin: 'pms' | 'ota';
  status: 'reported' | 'unconfirmed';
  source?: string;
  /** Original folio amounts and the VAT still included in those amounts. */
  sources?: Record<string, { grossCents: number; vatCents: number }>;
};
export type TourismVatConfirmation = { treatment: 'included' | 'already_net'; reason: string };
export type TourismVatSnapshot = {
  version: 1;
  basis: 'pms' | 'channel' | 'confirmed';
  source?: string;
  confirmation?: TourismVatConfirmation;
  actor?: string;
  sources: Record<string, { grossCents: number; netCents: number; waivedCents: number }>;
};

const cents = (amount: number) => {
  const result = Math.round(amount * 100);
  if (!Number.isSafeInteger(result) || result < 0) throw Error('El importe de IVA no es válido.');
  return result;
};
export function proportionalCents(total: number, part: number, whole: number): number {
  if (![total, part, whole].every(Number.isSafeInteger) || total < 0 || part < 0 || whole <= 0 || part > whole)
    throw Error('El prorrateo de IVA no es válido.');
  return Number((BigInt(total) * BigInt(part) + BigInt(Math.floor(whole / 2))) / BigInt(whole));
}
export function validateTourismVatConfirmation(value: unknown): TourismVatConfirmation | undefined {
  if (value == null) return undefined;
  const input = value as TourismVatConfirmation;
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!['included', 'already_net'].includes(input.treatment) || !reason || reason.length > 500)
    throw Error('Confirmá si el importe OTA incluye IVA o ya está sin IVA e indicá el motivo (hasta 500 caracteres).');
  return { treatment: input.treatment, reason };
}
export const TOURISM_VAT_REVIEW_MESSAGE = 'La OTA no informó un desglose de IVA verificable. Confirmá el tratamiento y el motivo antes de emitir Factura T.';

/** Remove only the VAT supported by the original source, or explicitly confirmed by staff. */
export function tourismVatQuote(
  sourceId: string, grossAmount: number, basis?: TourismVatBasis,
  confirmation?: TourismVatConfirmation,
): { grossCents: number; netCents: number; waivedCents: number } {
  const grossCents = cents(grossAmount);
  let waivedCents: number;
  if (basis?.origin === 'ota' && isAccommodationSource(sourceId)) {
    if (basis.status === 'reported' && basis.sources?.[sourceId]) {
      const source = basis.sources[sourceId];
      if (grossCents > source.grossCents || source.vatCents > source.grossCents)
        throw Error('El importe de alojamiento cambió. Actualizá la prefactura y revisá el IVA.');
      waivedCents = source.grossCents === 0 ? 0 : proportionalCents(source.vatCents, grossCents, source.grossCents);
    } else {
      const approved = validateTourismVatConfirmation(confirmation);
      if (!approved) throw Error(TOURISM_VAT_REVIEW_MESSAGE);
      waivedCents = approved.treatment === 'already_net' ? 0 : grossCents - Math.round(grossCents * 100 / 121);
    }
  } else {
    // Preserve the established gross tariff rule for the PMS's own prices.
    waivedCents = grossCents - Math.round(grossCents * 100 / 121);
  }
  return { grossCents, netCents: grossCents - waivedCents, waivedCents };
}

/** Server-generated audit evidence stored inside the existing JSON invoice items. */
export function tourismVatSnapshot(
  grossAmounts: Record<string, number>, basis?: TourismVatBasis,
  confirmation?: TourismVatConfirmation, actor?: string,
): TourismVatSnapshot {
  const approved = validateTourismVatConfirmation(confirmation);
  const manual = basis?.origin === 'ota' && Object.keys(grossAmounts).some(id =>
    isAccommodationSource(id) && (basis.status !== 'reported' || !basis.sources?.[id]));
  return {
    version: 1, basis: manual ? 'confirmed' : basis?.origin === 'ota' ? 'channel' : 'pms',
    ...(basis?.source ? { source: basis.source } : {}),
    ...(manual && approved ? { confirmation: approved } : {}), ...(actor ? { actor } : {}),
    sources: Object.fromEntries(Object.entries(grossAmounts).map(([id, amount]) =>
      [id, tourismVatQuote(id, amount, basis, approved)])),
  };
}

/** A partial collection consumes only its proportional commercial price and VAT. */
export function tourismVatPortion(source: { grossCents: number; netCents: number; waivedCents: number }, netAmount: number) {
  const netCents = cents(netAmount);
  if (netCents <= 0 || netCents > source.netCents || source.netCents <= 0)
    throw Error('El importe de Factura T supera el saldo pendiente sin IVA. Actualizá la prefactura.');
  const waivedCents = proportionalCents(source.waivedCents, netCents, source.netCents);
  return { grossCents: netCents + waivedCents, netCents, waivedCents };
}
export function tourismVatFromInvoice(invoice: any): TourismVatSnapshot | null {
  let items = invoice?.items;
  if (typeof items === 'string') { try { items = JSON.parse(items); } catch { return null; } }
  const value = Array.isArray(items) ? items[0]?.tourismVat : null;
  if (!value || value.version !== 1 || !value.sources || typeof value.sources !== 'object' || Array.isArray(value.sources)) return null;
  if (!Object.values(value.sources).every((s: any) => s &&
    [s.grossCents, s.netCents, s.waivedCents].every(Number.isSafeInteger) &&
    s.netCents >= 0 && s.waivedCents >= 0 && s.grossCents === s.netCents + s.waivedCents)) return null;
  return value;
}

/** Fiscal source capacity includes the waiver; it must not become billable again. */
export function tourismCoveredAmount(invoice: any, sourceId: string, activeNetAmount: number): number {
  if ((invoice?.tipo_comprobante ?? invoice?.tipoComprobante) !== 'FT') return activeNetAmount;
  const source = tourismVatFromInvoice(invoice)?.sources[sourceId];
  if (!source || source.netCents <= 0) return activeNetAmount;
  const active = Math.min(source.netCents, cents(activeNetAmount));
  return (active + proportionalCents(source.waivedCents, active, source.netCents)) / 100;
}

/** Cumulative rounding ensures several partial credits reverse exactly the original waiver. */
export function tourismCreditSnapshot(
  original: TourismVatSnapshot, credited: Record<string, number>, requested: Record<string, number>,
): TourismVatSnapshot {
  return { ...original, sources: Object.fromEntries(Object.entries(requested).map(([id, amount]) => {
    const source = original.sources[id];
    const before = cents(credited[id] || 0), netCents = cents(amount);
    if (!source || before + netCents > source.netCents || source.netCents <= 0)
      throw Error('La Nota de Crédito no coincide con el IVA conservado en la factura original.');
    const waivedCents = proportionalCents(source.waivedCents, before + netCents, source.netCents) -
      proportionalCents(source.waivedCents, before, source.netCents);
    return [id, { grossCents: netCents + waivedCents, netCents, waivedCents }];
  })) };
}
