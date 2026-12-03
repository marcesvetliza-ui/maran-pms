/** A verified departure may be corrected today or while its original booked
 * stay is still current. Scheduled dates alone never prove a departure. */
export function checkoutReversalWindow(input: {
  departureDate: string | null;
  checkInDate: string;
  checkOutDate: string;
  today: string;
}): "same_day" | "active_stay" | null {
  const { departureDate, checkInDate, checkOutDate, today } = input;
  if (!departureDate || !/^\d{4}-\d{2}-\d{2}$/.test(departureDate)) return null;
  if (departureDate === today) return "same_day";
  if (
    departureDate < today &&
    departureDate >= checkInDate &&
    checkInDate <= today &&
    checkOutDate >= today
  )
    return "active_stay";
  return null;
}
