import type pg from "pg";
import { addCalendarDays } from "@shared/nightAuditDate";
import { assignmentOn } from "@shared/roomAssignments";
import { ACTIVE_ROOM_RESERVATION_STATUSES, isOperationalInventoryRoom } from "@shared/room-availability";
import type { resolveNightlyRate } from "../revenue/metrics";

type Stay = Parameters<typeof resolveNightlyRate>[0] & { currency: string | null; plan: string | null };
type Price = ReturnType<typeof resolveNightlyRate>;
type Room = { id:string; category:string|null; name:string|null; roomNumber:string; isActive:boolean; isVirtual:boolean };
type Cell = {
  currency:string; classification:"firm"|"provisional"|"pending"; source:Price["source"];
  nights:number; known:number; estimated:number; missing:number; complimentary:number;
  knownCents:number|null; estimatedCents:number|null;
};
type Bucket = { category:string|null; name:string|null; operational:number; blocked:number; available:number; cells:Cell[] };

function classify(status:string):Cell["classification"] {
  if (["confirmed","checked_in","checked_out","web_checkin"].includes(status)) return "firm";
  return ["pending","tentative"].includes(status) ? "provisional" : "pending";
}
function add(cells:Cell[],stay:Stay,price:Price,baseCurrency:string) {
  if (stay.plan && !stay.currency) throw Error("unknown currency");
  const currency = stay.currency ?? baseCurrency;
  if (!/^[A-Z]{3}$/.test(currency)) throw Error("currency");
  const classification = classify(stay.status);
  let c = cells.find(x=>x.classification===classification && x.currency===currency && x.source===price.source);
  if (!c) {
    c = {currency,classification,source:price.source,nights:0,known:0,estimated:0,missing:0,
      complimentary:0,knownCents:null,estimatedCents:null};
    cells.push(c);
  }
  c.nights++;
  if (!price.countsForAdr) { c.missing++; return; }
  const cents = Math.round(price.rate*100);
  if (!Number.isSafeInteger(cents) || cents<0) throw Error("price");
  if (!cents && (price.source==="nightly_pricing" || (stay.specialRateReason?.trim() && Number(stay.totalRoomAmount)===0)))
    c.complimentary++;
  if (price.estimated) { c.estimated++; c.estimatedCents=(c.estimatedCents??0)+cents; }
  else { c.known++; c.knownCents=(c.knownCents??0)+cents; }
}

export function reconcile(categories:Bucket[],hotel:Cell[],physical:number,blocked:number,
  board:Awaited<ReturnType<typeof import("../revenue/metrics").computeRevenueBoard>>[number]) {
  const fail = () => { throw Error("reconciliation"); };
  const key = (c:Cell) => JSON.stringify([c.classification,c.currency,c.source]);
  const groups = new Map<string, Cell[]>();
  if (new Set(categories.map(b=>b.category)).size!==categories.length) fail();
  for (const bucket of categories) {
    const seen = new Set<string>();
    for (const cell of bucket.cells) {
      const k=key(cell);
      if (seen.has(k)) fail();
      seen.add(k);
      const parts=groups.get(k)??[];
      parts.push(cell);
      groups.set(k,parts);
    }
  }
  const all = categories.flatMap(b=>b.cells);
  const sum = (fn:(c:Cell)=>number, cells=all) => cells.reduce((n,c)=>n+fn(c),0);
  if (categories.reduce((n,c)=>n+c.operational,0)!==physical ||
      categories.reduce((n,c)=>n+c.blocked,0)!==blocked ||
      categories.some(c=>c.available!==c.operational-c.blocked) ||
      physical-blocked!==board.roomsAvailable || sum(c=>c.nights)!==board.roomsSold ||
      sum(c=>c.estimated)!==board.estimatedRoomNights || sum(c=>c.missing)!==board.roomsWithMissingRate ||
      sum(c=>c.known+c.estimated)!==board.ratedRoomNights || sum(c=>c.nights,hotel)!==board.roomsSold) fail();
  for (const h of hotel) {
    const k=key(h);
    const parts=groups.get(k)??fail();
    groups.delete(k); // A second hotel row for the same key must fail.
    for(const k of ["known","estimated","missing","nights","complimentary","knownCents","estimatedCents"] as const) {
      if (!Number.isSafeInteger(h[k]??0) || sum(c=>c[k]??0,parts)!==(h[k]??0)) fail();
    }
    if (h.known+h.estimated+h.missing!==h.nights || h.complimentary>h.known+h.estimated) fail();
  }
  if (groups.size) fail(); // Every category key needs exactly one hotel row.
  // Revenue's scalar has no currency dimension. Never interpret it as money across currencies.
  if (new Set(hotel.map(h=>h.currency)).size<=1 &&
      sum(c=>(c.knownCents??0)+(c.estimatedCents??0))!==Math.round(board.totalRevenue*100)) fail();
}

export async function readRevenueV1(db:pg.PoolClient, cut:string, horizon:number, currency:string,
  guard:()=>void, afterBoard?:()=>Promise<void>, onReconcileMs?:(ms:number)=>void,
  trialBoard?:typeof import("../revenue/metrics").computeRevenueBoard) {
  const {computeRevenueBoard,resolveNightlyRate,todayArgentina} = await import("../revenue/metrics");
  if (todayArgentina()!==cut) throw Error("Revenue civil date");
  const end=addCalendarDays(cut,horizon);
  const board=await (trialBoard ?? computeRevenueBoard)(cut,end);
  await afterBoard?.();
  guard();
  const rooms=(await db.query<Room>(`SELECT r.id,r.room_number AS "roomNumber",r.is_active AS "isActive",
    r.is_virtual AS "isVirtual",t.id category,t.name FROM rooms r LEFT JOIN room_types t ON t.id=r.room_type_id ORDER BY r.id`)).rows
    .filter(isOperationalInventoryRoom);
  const blocks=(await db.query(`SELECT room_id,block_from::text,block_to::text FROM maintenance_blocks
    WHERE block_from<$2 AND block_to>$1`,[cut,end])).rows;
  const stays=(await db.query<Stay>(`SELECT r.id,r.room_id AS "roomId",r.room_type_id AS "roomTypeId",
    room_history AS "roomHistory",status,check_in_date::text AS "checkInDate",check_out_date::text AS "checkOutDate",
    final_rate_per_night AS "finalRatePerNight",total_room_amount AS "totalRoomAmount",nights,
    special_rate_reason AS "specialRateReason",pricing_scheme AS "pricingScheme",nightly_pricing AS "nightlyPricing",
    r.rate_plan_id plan,p.currency FROM reservations r LEFT JOIN rate_plans p ON p.id=r.rate_plan_id
    WHERE check_in_date<$2 AND check_out_date>$1 ORDER BY r.id`,[cut,end])).rows;
  const links=new Map<string,string>();
  for(const row of (await db.query("SELECT reservation_id,group_id FROM group_reservation_links")).rows) {
    if (links.has(row.reservation_id) && links.get(row.reservation_id)!==row.group_id) throw Error("ambiguous group");
    links.set(row.reservation_id,row.group_id);
  }
  const groups=(await db.query(`SELECT group_id AS "groupId",room_type_id AS "roomTypeId",agreed_rate AS "agreedRate",
    block_check_in_date::text AS "blockCheckInDate",block_check_out_date::text AS "blockCheckOutDate"
    FROM group_room_blocks WHERE agreed_rate IS NOT NULL AND block_check_in_date IS NOT NULL AND block_check_out_date IS NOT NULL`)).rows;
  if (board.length!==horizon || !rooms.length) throw Error("inventory");
  const days = board.map((b,index)=>{
    guard();
    const date=b.date;
    if (date!==addCalendarDays(cut,index)) throw Error("horizon");
    const unavailable=new Set(blocks.filter(r=>r.block_from<=date && date<r.block_to).map(r=>r.room_id));
    const categories=new Map<string|null,Bucket>(), byRoom=new Map<string,Bucket>();
    for(const r of rooms) {
      const bucket:Bucket=categories.get(r.category)??{category:r.category,name:r.name,operational:0,blocked:0,available:0,cells:[]};
      bucket.operational++;
      if (unavailable.has(r.id)) bucket.blocked++; else bucket.available++;
      categories.set(r.category,bucket);
      byRoom.set(r.id,bucket);
    }
    const hotel:Cell[]=[];
    for(const r of stays) {
      if (r.checkInDate>date || date>=r.checkOutDate ||
          !(ACTIVE_ROOM_RESERVATION_STATUSES.some(s=>s===r.status) || (date===cut && r.status==="checked_out"))) continue;
      const bucket=byRoom.get(assignmentOn(r,date)?.roomId??"");
      if (!bucket) continue;
      const price=resolveNightlyRate(r,date,links,groups,cut);
      add(bucket.cells,r,price,currency);
      add(hotel,r,price,currency);
    }
    const blocked=rooms.filter(r=>unavailable.has(r.id)).length;
    const began=onReconcileMs ? performance.now() : 0;
    reconcile([...categories.values()],hotel,rooms.length,blocked,b);
    onReconcileMs?.(performance.now()-began);
    return {date,operational:rooms.length,blocked,available:b.roomsAvailable,hotel,categories:[...categories.values()]};
  });
  if (todayArgentina()!==cut) throw Error("Revenue civil date");
  return days;
}
