export const BOOKING_BED_PREFERENCE_VALUES = [
  'Doble matrimonial', 'Camas separadas', 'Cama grande + camas chicas', 'Tres camas separadas',
] as const;
export const BOOKING_BED_PREFERENCES = [
  { value: BOOKING_BED_PREFERENCE_VALUES[0], icon: '🛏️', desc: '1 cama doble' },
  { value: BOOKING_BED_PREFERENCE_VALUES[1], icon: '🛏 🛏', desc: '2 camas individuales' },
  { value: BOOKING_BED_PREFERENCE_VALUES[2], icon: '🛏️➕', desc: '1 doble + individuales' },
  { value: BOOKING_BED_PREFERENCE_VALUES[3], icon: '🛏🛏🛏', desc: '3 camas individuales' },
] as const;

export function bookingBedPreferences(configured: unknown, maxOccupancy = 2): string[] {
  const defaults = maxOccupancy <= 2 ? BOOKING_BED_PREFERENCE_VALUES.slice(0, 2) : BOOKING_BED_PREFERENCE_VALUES;
  const selected = Array.isArray(configured) ? configured : defaults;
  return BOOKING_BED_PREFERENCE_VALUES.filter(value => selected.includes(value));
}

export function bookingBedPreferenceAllowed(value: string | undefined, configured: unknown, maxOccupancy?: number): boolean {
  if (!value) return true;
  // Preserve valid requests sent by earlier clients without changing their receipt.
  const canonical = value === 'Matrimonial' ? 'Doble matrimonial' : value === 'Twin' ? 'Camas separadas' : value;
  return bookingBedPreferences(configured, maxOccupancy).includes(canonical);
}
