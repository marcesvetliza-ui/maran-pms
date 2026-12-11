import type { OtaRoomDetails } from "./otaRoomDetails";
export type OtaOccupancy = {
  adults: number;
  children: number;
  infants: number;
  total: number;
};
export type OtaRequestedRoom = {
  key: string;
  category: string | null;
  channelCategory?: string | null;
  mealPlan?: string | null;
  ratePlan?: string | null;
  occupancy: OtaOccupancy | null;
  details: OtaRoomDetails | null;
};
export type OtaBookingRequest = {
  occupancy: OtaOccupancy | null;
  rooms: OtaRequestedRoom[];
};
export function displayOtaOccupancy(
  value: OtaOccupancy | null | undefined,
): string {
  if (!value) return "Cantidad no informada por el canal";
  return [
    `${value.total} ${value.total === 1 ? "huésped" : "huéspedes"}`,
    `${value.adults} ${value.adults === 1 ? "adulto" : "adultos"}`,
    value.children
      ? `${value.children} ${value.children === 1 ? "niño" : "niños"}`
      : "",
    value.infants
      ? `${value.infants} ${value.infants === 1 ? "bebé" : "bebés"}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
