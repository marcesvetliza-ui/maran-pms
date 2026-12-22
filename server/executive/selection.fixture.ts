// Laboratory reference adapter pinned to metrics.ts at 7ffc74f. The private loader
// and aggregation mirror that revision. Do not use outside synthetic comparisons.
import { assignmentOn, type RoomAssignment } from "@shared/roomAssignments";
import { and, gt, gte, isNotNull, lt } from "drizzle-orm";
import { db } from "../db";
import { groupCharges, groupReservationLinks, groupRoomBlocks, maintenanceBlocks, reservations, rooms } from "@shared/schema";
import { ACTIVE_ROOM_RESERVATION_STATUSES, isOperationalInventoryRoom } from "@shared/room-availability";
import { addCalendarDays } from "@shared/nightAuditDate";
import { resolveNightlyRate, todayArgentina, type RevenueDayMetrics } from "../revenue/metrics";
import { requireFixture } from "./capture-schema";

const ACTUAL_STATUSES = new Set(["checked_in", "checked_out"]);


function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function enumerateDates(from: string, toExclusive: string): string[] {
  const dates: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur < toExclusive && guard < 3660) {
    dates.push(cur);
    cur = addCalendarDays(cur, 1);
    guard += 1;
  }
  return dates;
}

function statusSoldOnDay(status: string, date: string, today: string) {
  return date < today ? ACTUAL_STATUSES.has(status) : date === today ? (ACTUAL_STATUSES.has(status) || ACTIVE_ROOM_RESERVATION_STATUSES.includes(status as any)) : ACTIVE_ROOM_RESERVATION_STATUSES.includes(status as any);
}

type RawReservationRow = {
  roomHistory?: RoomAssignment[] | null;
  id: string;
  roomId: string;
  roomTypeId: string;
  status: string;
  checkInDate: string;
  checkOutDate: string;
  finalRatePerNight: string | null;
  totalRoomAmount: string | null;
  nights: number;
  specialRateReason: string | null;
  pricingScheme: string;
  nightlyPricing: import("@shared/nightlyPricing").PricedNight[] | null;
};

type GroupBlockRow = {
  groupId: string;
  roomTypeId: string;
  agreedRate: string | null;
  blockCheckInDate: string | null;
  blockCheckOutDate: string | null;
};

async function loadRangeData(from: string, toExclusive: string) {
  const today = todayArgentina();

  const [roomRows, blockRows, resRows, chargeRows, groupLinkRows, groupBlockRows] = await Promise.all([
    db.select({
      id: rooms.id,
      roomNumber: rooms.roomNumber,
      isActive: rooms.isActive,
      isVirtual: rooms.isVirtual,
    }).from(rooms),
    db.select({
      roomId: maintenanceBlocks.roomId,
      blockFrom: maintenanceBlocks.blockFrom,
      blockTo: maintenanceBlocks.blockTo,
    }).from(maintenanceBlocks)
      .where(and(lt(maintenanceBlocks.blockFrom, toExclusive), gt(maintenanceBlocks.blockTo, from))),
    db.select({
      id: reservations.id,
      roomId: reservations.roomId,
      roomHistory: reservations.roomHistory,
      roomTypeId: reservations.roomTypeId,
      status: reservations.status,
      checkInDate: reservations.checkInDate,
      checkOutDate: reservations.checkOutDate,
      finalRatePerNight: reservations.finalRatePerNight,
      totalRoomAmount: reservations.totalRoomAmount,
      nights: reservations.nights,
      specialRateReason: reservations.specialRateReason,
      pricingScheme: reservations.pricingScheme,
      nightlyPricing: reservations.nightlyPricing,
    }).from(reservations)
      .where(and(lt(reservations.checkInDate, toExclusive), gt(reservations.checkOutDate, from))),
    db.select().from(groupCharges)
      .where(and(gte(groupCharges.date, from), lt(groupCharges.date, toExclusive))),
    db.select({
      groupId: groupReservationLinks.groupId,
      reservationId: groupReservationLinks.reservationId,
    }).from(groupReservationLinks),
    db.select({
      groupId: groupRoomBlocks.groupId,
      roomTypeId: groupRoomBlocks.roomTypeId,
      agreedRate: groupRoomBlocks.agreedRate,
      blockCheckInDate: groupRoomBlocks.blockCheckInDate,
      blockCheckOutDate: groupRoomBlocks.blockCheckOutDate,
    }).from(groupRoomBlocks)
      .where(and(
        isNotNull(groupRoomBlocks.agreedRate),
        isNotNull(groupRoomBlocks.blockCheckInDate),
        isNotNull(groupRoomBlocks.blockCheckOutDate),
      )),
  ]);

  const operationalRooms = roomRows.filter(isOperationalInventoryRoom);
  const operationalRoomIds = new Set(operationalRooms.map(r => r.id));
  const roomNumberById = new Map(roomRows.map(r => [r.id, r.roomNumber]));
  const groupIdByReservationId = new Map(groupLinkRows.map(l => [l.reservationId, l.groupId]));

  const chargesByDate = new Map<string, typeof chargeRows>();
  for (const charge of chargeRows) {
    const list = chargesByDate.get(charge.date) ?? [];
    list.push(charge);
    chargesByDate.set(charge.date, list);
  }

  return {
    today, operationalRooms, operationalRoomIds, blockRows,
    resRows: resRows as RawReservationRow[], chargesByDate, roomNumberById,
    groupIdByReservationId, groupBlockRows: groupBlockRows as GroupBlockRow[],
  };
}

function aggregateDay(
  date: string,
  isForecast: boolean,
  roomsAvailable: number,
  nightsToday: RawReservationRow[],
  chargesByDate: Map<string, Array<{ amount: string }>>,
  groupIdByReservationId: Map<string, string>,
  groupBlockRows: GroupBlockRow[],
  asOf: string, timing: Selection,
): RevenueDayMetrics {
  const began = performance.now();
  const resolved = nightsToday.map(r => resolveNightlyRate(r, date, groupIdByReservationId, groupBlockRows, asOf));
  timing.priceMs += performance.now() - began;
  const directRevenue = resolved.reduce((sum, res) => sum + Math.round(res.rate * 100), 0) / 100;
  const actual = resolved.filter((_, i) => date <= asOf && ACTUAL_STATUSES.has(nightsToday[i].status));
  const forecast = resolved.filter((_, i) => !(date <= asOf && ACTUAL_STATUSES.has(nightsToday[i].status)));
  const revenue = (rows: typeof resolved) => rows.reduce((sum, row) => sum + Math.round(row.rate * 100), 0) / 100;
  const ratedRoomNights = resolved.filter(res => res.countsForAdr).length;
  const roomsWithMissingRate = resolved.length - ratedRoomNights;
  const otherGroupRevenue = (chargesByDate.get(date) ?? []).reduce((sum, c) => sum + Number(c.amount), 0);
  const totalRevenue = directRevenue;
  const roomsSold = resolved.length;

  return {
    date,
    isForecast,
    roomsAvailable,
    roomsSold,
    ratedRoomNights,
    roomsWithMissingRate,
    estimatedRoomNights: resolved.filter(r => r.estimated).length,
    actualRoomsSold: actual.length, forecastRoomsSold: forecast.length,
    actualRatedRoomNights: actual.filter(r => r.countsForAdr).length, forecastRatedRoomNights: forecast.filter(r => r.countsForAdr).length,
    actualRoomRevenue: revenue(actual), forecastRoomRevenue: revenue(forecast),
    actualCapacityNights: date <= asOf ? roomsAvailable : 0, forecastCapacityNights: date >= asOf ? roomsAvailable : 0,
    occupancyPct: roomsAvailable > 0 ? round2((roomsSold / roomsAvailable) * 100) : 0,
    directRoomRevenue: round2(directRevenue),
    otherGroupChargesRevenue: round2(otherGroupRevenue),
    totalRevenue: round2(totalRevenue),
    adr: ratedRoomNights > 0 ? round2(totalRevenue / ratedRoomNights) : 0,
    revpar: roomsAvailable > 0 ? round2(totalRevenue / roomsAvailable) : 0,
  };
}

export type Selection = { candidates: number; assignments: number; selectMs: number; priceMs: number };
export function counters(): Selection { return { candidates: 0, assignments: 0, selectMs: 0, priceMs: 0 }; }

// diagnostic=false moves only the date predicate. Diagnostic mode reproduces the old order.
export async function fixtureBoard(from: string, toExclusive: string, timing: Selection, diagnostic = false): Promise<RevenueDayMetrics[]> {
  requireFixture(process.env.DATABASE_URL, true);
  const { today, operationalRooms, operationalRoomIds, blockRows, resRows, chargesByDate, groupIdByReservationId, groupBlockRows } =
    await loadRangeData(from, toExclusive);
  const dates = enumerateDates(from, toExclusive);

  return dates.map(date => {
    const isForecast = date >= today;

    const roomsAvailable = operationalRooms.filter(room =>
      !blockRows.some(b => b.roomId === room.id && b.blockFrom <= date && date < b.blockTo),
    ).length;

    // Mismo universo que roomsAvailable: una reserva sobre una habitación que
    // ya no es operativa (virtual/inactiva) no cuenta como "vendida" acá,
    // igual que esa habitación no cuenta como "disponible" arriba.
    const began = performance.now();
    const selected = diagnostic ? resRows : resRows.filter(r => r.checkInDate <= date && date < r.checkOutDate);
    timing.candidates += resRows.length;
    timing.assignments += selected.length;
    const nightsToday = selected.map(r => ({ ...r, roomId: assignmentOn(r, date)?.roomId || "" })).filter(r =>
      operationalRoomIds.has(r.roomId) &&
      statusSoldOnDay(r.status, date, today) && r.checkInDate <= date && date < r.checkOutDate,
    );

    timing.selectMs += performance.now() - began;
    return aggregateDay(date, isForecast, roomsAvailable, nightsToday, chargesByDate, groupIdByReservationId, groupBlockRows, today, timing);
  });
}
