import { describe, expect, it } from 'vitest';
import { otaAgencyChannel } from './otaAgencyOrigin';
describe('OTA agency channel identity', () => {
  it.each(['BookingCom', 'Booking.com', ' Booking.com '])('matches known alias %s', value => {
    expect(otaAgencyChannel(value)).toEqual({ key: 'booking', name: 'Booking.com' });
  });
  it('keeps Despegar/Decolar aliases together and does not infer agencies from partial names', () => {
    expect(otaAgencyChannel('Decolar.com')).toEqual(otaAgencyChannel('Despegar'));
    expect(otaAgencyChannel('Booking Partner Travel')?.key).not.toBe('booking');
    expect(otaAgencyChannel('Another OTA')).toEqual({ key: 'other:another ota', name: 'Another OTA' });
  });
  it.each([null, '', '  ', 'Canal\nsecreto', 'a'.repeat(161)])('rejects an invalid channel %s', value => expect(otaAgencyChannel(value)).toBeNull());
});
