/** Commercial attribution only. Never use this record as a billing recipient. */
export type OtaAgencyOrigin = {
  provider: 'channex'; channel: string; agencyId: string | null; agencyName: string | null;
};
const knownChannels = [
  ['booking', 'Booking.com', ['booking', 'bookingcom']],
  ['despegar', 'Despegar', ['despegar', 'despegarcom', 'despegarcomar', 'decolar', 'decolarcom']],
  ['expedia', 'Expedia', ['expedia', 'expediacom']],
  ['airbnb', 'Airbnb', ['airbnb', 'airbnbcom']],
  ['hotelbeds', 'Hotelbeds', ['hotelbeds']],
  ['agoda', 'Agoda', ['agoda', 'agodacom']],
] as const;
export const defaultOtaAgencyChannels = knownChannels.map(([key, name]) => ({ key: String(key), name: String(name) }));
export function otaAgencyChannel(value: unknown): { key: string; name: string } | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const name = value.trim(), normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const known = knownChannels.find(([, , aliases]) => (aliases as readonly string[]).includes(normalized));
  return known ? { key: known[0], name: known[1] } : { key: `other:${name.toLowerCase()}`, name };
}
