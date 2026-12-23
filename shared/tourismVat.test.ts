import { describe, expect, it } from 'vitest';
import { tourismVatQuote, tourismVatPortion, tourismVatSnapshot, tourismVatFromInvoice, tourismCoveredAmount, tourismCreditSnapshot, type TourismVatBasis } from './tourismVat';

const reported = (grossCents: number, vatCents: number): TourismVatBasis => ({ origin: 'ota', status: 'reported', sources: { accommodation: { grossCents, vatCents } } });
describe('Factura T respeta el precio comercial del canal', () => {
  it('retira solamente los USD 14,78 informados de un total de 85,18', () => {
    expect(tourismVatQuote('accommodation', 85.18, reported(8518, 1478))).toEqual({ grossCents: 8518, netCents: 7040, waivedCents: 1478 });
  });
  it('conserva 187,76 cuando el canal informa explícitamente IVA cero', () => {
    expect(tourismVatQuote('accommodation', 187.76, reported(18776, 0))).toEqual({ grossCents: 18776, netCents: 18776, waivedCents: 0 });
  });
  it('la falta de información nunca autoriza un descuento automático', () => {
    expect(() => tourismVatQuote('accommodation', 187.76, { origin: 'ota', status: 'unconfirmed' })).toThrow('Confirmá');
    expect(() => tourismVatQuote('accommodation', 187.76, reported(18776, 0), { treatment: 'included', reason: 'No reemplaza evidencia' })).not.toThrow();
    expect(tourismVatQuote('accommodation', 187.76, reported(18776, 0), { treatment: 'included', reason: 'No reemplaza evidencia' }).netCents).toBe(18776);
  });
  it.each(['included', 'already_net'] as const)('la confirmación %s requiere un motivo', treatment => {
    expect(() => tourismVatQuote('accommodation', 187.76, { origin: 'ota', status: 'unconfirmed' }, { treatment, reason: ' ' })).toThrow('motivo');
  });
  it('conserva el precio ya neto y registra responsable y justificación', () => {
    const snapshot = tourismVatSnapshot({ accommodation: 187.76 }, { origin: 'ota', status: 'unconfirmed' },
      { treatment: 'already_net', reason: 'Confirmado en extranet: referencia sintética' }, 'recepcion-sintetica');
    expect(snapshot).toMatchObject({ basis: 'confirmed', actor: 'recepcion-sintetica',
      confirmation: { treatment: 'already_net', reason: 'Confirmado en extranet: referencia sintética' },
      sources: { accommodation: { netCents: 18776, waivedCents: 0 } } });
  });
  it('mantiene el cálculo tradicional para precios propios del PMS', () => {
    expect(tourismVatQuote('accommodation', 153000)).toEqual({ grossCents: 15300000, netCents: 12644628, waivedCents: 2655372 });
  });
  it('rechaza un alojamiento aumentado después de la evidencia original', () => {
    expect(() => tourismVatQuote('accommodation', 100, reported(8518, 1478))).toThrow('cambió');
  });
});
describe('cobertura fiscal y reversión exacta del reintegro', () => {
  const snapshot = tourismVatSnapshot({ accommodation: 85.18 }, reported(8518, 1478));
  const invoice = { tipo_comprobante: 'FT', items: [{ tourismVat: snapshot }] };
  it('el IVA retirado no queda disponible para facturar otra vez', () => {
    expect(tourismCoveredAmount(invoice, 'accommodation', 70.40)).toBe(85.18);
    expect(tourismCoveredAmount({ ...invoice, tipo_comprobante: 'FB' }, 'accommodation', 70.4)).toBe(70.4);
  });
  it('un cobro parcial retira solamente su parte del IVA y conserva el resto pendiente', () => {
    const half = tourismVatPortion(snapshot.sources.accommodation, 35.2);
    expect(half).toEqual({ grossCents: 4259, netCents: 3520, waivedCents: 739 });
    expect(() => tourismVatPortion(snapshot.sources.accommodation, 80)).toThrow();
  });
  it('una NC completa revierte únicamente el reintegro realmente registrado', () => {
    expect(tourismCreditSnapshot(snapshot, {}, { accommodation: 70.4 }).sources.accommodation).toEqual({ grossCents: 8518, netCents: 7040, waivedCents: 1478 });
    const net = tourismVatSnapshot({ accommodation: 187.76 }, reported(18776, 0));
    expect(tourismCreditSnapshot(net, {}, { accommodation: 187.76 }).sources.accommodation.waivedCents).toBe(0);
  });
  it('varias NC parciales no inventan centavos ni exceden el IVA original', () => {
    const small = tourismVatSnapshot({ accommodation: 0.05 }, reported(5, 2));
    const parts = [0, 1, 2].map(credited => tourismCreditSnapshot(small, { accommodation: credited / 100 }, { accommodation: 0.01 }).sources.accommodation.waivedCents);
    expect(parts).toEqual([1, 0, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(2);
    expect(() => tourismCreditSnapshot(small, { accommodation: 0.02 }, { accommodation: 0.02 })).toThrow();
  });
  it('conserva el comportamiento de comprobantes históricos sin evidencia nueva', () => {
    expect(tourismCoveredAmount({ tipo_comprobante: 'FT', items: [] }, 'accommodation', 70.4)).toBe(70.4);
    expect(tourismVatFromInvoice({ items: 'invalid' })).toBeNull();
  });
});
