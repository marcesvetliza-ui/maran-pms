import type {
  OtaBookingRequest,
  OtaOccupancy,
} from "@shared/otaBookingRequest";
import { channelRoomDetails } from "./roomDetails";
const title = (v: unknown) =>
  typeof v === "string" && v.trim() && v.length <= 200 && !/[\x00-\x1f]/.test(v)
    ? v.trim()
    : null;
function occupancy(value: any): OtaOccupancy | null {
  const adults = value?.adults,
    children = value?.children ?? 0,
    infants = value?.infants ?? 0;
  if (
    ![adults, children, infants].every(
      (v) => Number.isInteger(v) && v >= 0 && v <= 2000,
    ) ||
    adults + children + infants === 0
  )
    return null;
  return { adults, children, infants, total: adults + children + infants };
}
/** Operational projection of the received room request; never returns private notes, pricing or the raw payload. */
export function channelBookingRequest(
  payload: any,
  titles: ReadonlyMap<string, string> = new Map(),
  privateNotes?: string | null,
): OtaBookingRequest {
  const raw = payload?.attributes?.rooms;
  if (
    !Array.isArray(raw) ||
    !raw.length ||
    raw.length > 20 ||
    raw.some((r) => !r || typeof r !== "object" || Array.isArray(r))
  )
    return { occupancy: null, rooms: [] };
  const keys = raw.map(
    (r: any) =>
      r?.booking_room_id || r?.id || (raw.length === 1 ? "single" : null),
  );
  const rooms = raw.map((r: any, index) => {
    const key = keys[index],
      identifiable =
        typeof key === "string" &&
        key.length <= 160 &&
        keys.filter((k) => k === key).length === 1;
    return {
      key: identifiable ? key : `unidentified-${index}`,
      category: title(titles.get(r?.room_type_id)) || title(r?.room_type_name),
      channelCategory: title(r?.room_type_name),
      mealPlan: title(r?.meal_plan) || title(r?.meta?.meal_plan),
      ratePlan: title(r?.rate_plan_name) || title(r?.meta?.rate_plan_name),
      occupancy: occupancy(r?.occupancy),
      details: identifiable
        ? channelRoomDetails(payload, key, privateNotes)
        : null,
    };
  });
  const complete = rooms.every((r) => r.occupancy);
  const total = complete
    ? rooms.reduce<OtaOccupancy>(
        (sum, r) => ({
          adults: sum.adults + r.occupancy!.adults,
          children: sum.children + r.occupancy!.children,
          infants: sum.infants + r.occupancy!.infants,
          total: sum.total + r.occupancy!.total,
        }),
        { adults: 0, children: 0, infants: 0, total: 0 },
      )
    : null;
  return { occupancy: total, rooms };
}
