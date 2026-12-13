import { describe, expect, it } from 'vitest';
import { parseBookingRevision, revisionHash } from '../channex/bookingRevision';
import { channelSourcePricing } from '../channex/sourcePricing';
import { settleBooking } from '../channex/settlement';

const fixture = () => ({ id: 'rounding-revision', attributes: {
  property_id: 'rounding-property', booking_id: 'rounding-booking', ota_name: 'Despegar',
  inserted_at: '2026-12-13T16:00:00Z', status: 'new', currency: 'USD',
  arrival_date: '2026-12-26', departure_date: '2026-12-28', amount: '162.97',
  customer: { name: 'Synthetic', surname: 'Rounding' },
  rooms: [{ id: 'rounding-room', room_type_id: 'type', rate_plan_id: 'plan', occupancy: { adults: 2 },
    amount: '162.97', days: { '2026-12-26': '81.48', '2026-12-27': '81.48' }, taxes: [] }],
} });

describe('OTA one-cent nightly rounding without declared taxes', () => {
  it.each(['empty', 'absent', 'null'])('preserves the exact room and booking total with %s taxes and reports the adjustment separately', shape => {
    const raw: any = fixture();
    if (shape === 'absent') delete raw.attributes.rooms[0].taxes;
    if (shape === 'null') raw.attributes.rooms[0].taxes = null;
    const before = structuredClone(raw), hash = revisionHash(raw);
    const parsed = parseBookingRevision(raw, 'rounding-property');
    expect(parsed.rooms[0]).toMatchObject({ totalCents: 16297, sourceNetCents: 16296, sourceVatCents: 0, sourceRoundingCents: 1 });
    expect(parsed.rooms[0].nights.map(n => n.rateCents)).toEqual([8149, 8148]);
    const pesos = settleBooking(parsed, '1545.000000')[0];
    expect(pesos.totalCents).toBe(25178865);
    expect(pesos.nights.reduce((sum, night) => sum + night.rateCents, 0)).toBe(pesos.totalCents);
    const detail = channelSourcePricing(raw)!;
    expect(detail).toMatchObject({ totalCents: 16297, netCents: null, taxCents: null, status: 'incomplete', rooms: [{ roundingCents: 1, netCents: null, taxCents: null, nights: [{ amountCents: 8148 }, { amountCents: 8148 }] }] });
    expect(revisionHash(raw)).toBe(hash); expect(raw).toEqual(before);
  });
  it('handles a negative rounding cent without creating a discount or a negative night', () => {
    const raw = fixture(); raw.attributes.amount = raw.attributes.rooms[0].amount = '162.95';
    const parsed = parseBookingRevision(raw, 'rounding-property');
    expect(parsed.rooms[0]).toMatchObject({ totalCents: 16295, sourceVatCents: 0, sourceRoundingCents: -1 });
    expect(parsed.rooms[0].nights.map(n => n.rateCents)).toEqual([8147, 8148]);
    expect(parsed.rooms[0].nights.every(n => n.discountCents === 0)).toBe(true);
  });
  it.each(['larger-positive', 'larger-negative', 'single-night', 'zero-nights', 'incomplete-stay', 'declared-vat-mismatch', 'unknown-tax', 'malformed-tax'])('keeps %s in review', problem => {
    const raw: any = fixture(), a = raw.attributes, room = a.rooms[0];
    if (problem === 'larger-positive') room.amount = a.amount = '162.98';
    if (problem === 'larger-negative') room.amount = a.amount = '162.94';
    if (problem === 'single-night') { a.departure_date = '2026-12-27'; room.days = { '2026-12-26': '162.96' }; }
    if (problem === 'zero-nights') { room.days = { '2026-12-26': '0.00', '2026-12-27': '0.00' }; room.amount = a.amount = '0.01'; }
    if (problem === 'incomplete-stay') a.departure_date = '2026-12-29';
    if (problem === 'declared-vat-mismatch') room.taxes = [{ type: 'Value Added Tax (VAT)', is_inclusive: false, total_price: '0.00' }];
    if (problem === 'unknown-tax') room.taxes = [{ type: 'City tax', is_inclusive: false, total_price: '0.01' }];
    if (problem === 'malformed-tax') room.taxes = [{}];
    expect(() => parseBookingRevision(raw, 'rounding-property')).toThrow();
    expect(channelSourcePricing(raw)?.rooms[0].roundingCents).toBeUndefined();
  });
  it('retains explicit VAT as VAT, and still rejects a mismatched booking grand total', () => {
    const raw: any = fixture();
    raw.attributes.rooms[0].taxes = [{ type: 'Value Added Tax (VAT)', is_inclusive: false, total_price: '0.01' }];
    expect(parseBookingRevision(raw, 'rounding-property').rooms[0]).toMatchObject({ sourceVatCents: 1 });
    expect(parseBookingRevision(raw, 'rounding-property').rooms[0].sourceRoundingCents).toBeUndefined();
    raw.attributes.amount = '162.98';
    expect(() => parseBookingRevision(raw, 'rounding-property')).toThrow('TOTAL_REQUIRES_REVIEW');
  });
});
