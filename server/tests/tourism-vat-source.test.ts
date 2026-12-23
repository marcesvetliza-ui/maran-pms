import { expect, it } from 'vitest';
import { otaTourismVatBasis } from '../billing/tourismVat';

const fixture = () => {
  const nights = [{ date: '2027-02-26', rateCents: 8518, discountCents: 0 }];
  return {
    reservation: { id: 'synthetic', source: 'ota', totalRoomAmount: '85.18', checkInDate: '2027-02-26', checkOutDate: '2027-02-27', pricingScheme: 'nightly_v1', nightlyPricing: nights },
    evidence: { revision_id: 'synthetic-revision', remote_room_id: 'room', source_currency: 'ARS', source_total: '85.18', exchange_rate: '1.000000', settlement_currency: 'ARS', settlement_total: '85.18', settlement_nights: nights,
      payload: { attributes: { arrival_date: '2027-02-26', departure_date: '2027-02-27', currency: 'ARS', amount: '85.18', rooms: [{ booking_room_id: 'room', amount: '85.18', days: { '2027-02-26': '70.40' }, taxes: [{ type: 'Value Added Tax (VAT)', is_inclusive: false, total_price: '14.78' }] }] } } },
  };
};
it('vincula el IVA a la revisión aplicada y a la noche correspondiente', () => {
  const { reservation, evidence } = fixture();
  expect(otaTourismVatBasis(reservation, evidence)).toMatchObject({ origin: 'ota', status: 'reported',
    sources: { accommodation: { grossCents: 8518, vatCents: 1478 }, 'accommodation:2027-02-26': { grossCents: 8518, vatCents: 1478 } } });
});
it.each(['missing', 'empty', 'city-tax', 'price-edited', 'stay-edited', 'night-edited', 'currency', 'missing-revision', 'bad-rooms', 'bad-settlement', 'booking-total'])('requiere confirmación ante %s, sin inferir exención', problem => {
  const { reservation, evidence }: any = fixture();
  const room = evidence.payload.attributes.rooms[0];
  if (problem === 'missing') delete room.taxes;
  if (problem === 'empty') room.taxes = [];
  if (problem === 'city-tax') room.taxes[0].type = 'City tax';
  if (problem === 'price-edited') reservation.totalRoomAmount = '100';
  if (problem === 'stay-edited') reservation.checkOutDate = '2027-02-28';
  if (problem === 'night-edited') reservation.nightlyPricing = [{ date: '2027-02-26', rateCents: 8517, discountCents: 0 }];
  if (problem === 'currency') evidence.source_currency = 'USD';
  if (problem === 'bad-rooms') evidence.payload.attributes.rooms = 'incomplete';
  if (problem === 'bad-settlement') evidence.settlement_nights = [null];
  if (problem === 'booking-total') evidence.payload.attributes.amount = '100.00';
  expect(otaTourismVatBasis(reservation, problem === 'missing-revision' ? null : evidence).status).toBe('unconfirmed');
});
it('conserva IVA cero explícito como dato comercial sin certificar una exención', () => {
  const { reservation, evidence } = fixture();
  evidence.payload.attributes.rooms[0].taxes[0].total_price = '0.00';
  evidence.payload.attributes.rooms[0].days['2027-02-26'] = '85.18';
  expect(otaTourismVatBasis(reservation, evidence).sources?.accommodation.vatCents).toBe(0);
});
it('convierte el IVA con la cotización original aplicada, sin usar una tarifa actual', () => {
  const { reservation, evidence } = fixture();
  evidence.source_currency = evidence.payload.attributes.currency = 'USD';
  evidence.exchange_rate = '1545.000000';
  reservation.totalRoomAmount = evidence.settlement_total = '131603.10';
  evidence.settlement_nights = [{ date: '2027-02-26', rateCents: 13160310, discountCents: 0 }];
  reservation.nightlyPricing = evidence.settlement_nights;
  expect(otaTourismVatBasis(reservation, evidence).sources?.accommodation).toEqual({ grossCents: 13160310, vatCents: 2283510 });
});
