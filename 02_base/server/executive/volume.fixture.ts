import type pg from "pg";
import { addCalendarDays } from "@shared/nightAuditDate";
const day = (i: number) => addCalendarDays("2027-03-01", i);

// Synthetic preparer. No future booking is exposed before its arrival in the system.
export async function populate(db: pg.Pool, rooms: number, categories: number) {
  await db.query(`UPDATE rooms SET is_active=false;
 INSERT INTO room_types(id,code,name) SELECT 't'||i,'QA'||i,'Clase '||i FROM generate_series(1,${categories})i;
 INSERT INTO rooms(id,room_number,room_type_id) SELECT 'lab'||i,'L'||i,'t'||(1+(i-1)%${categories}) FROM generate_series(1,${rooms})i;
 INSERT INTO rate_plans(id,name,room_type_id,base_rate,currency) VALUES('usd','QA','t1',125,'USD');
 INSERT INTO maintenance_blocks(room_id,block_from,block_to,blocked_by)
 SELECT 'lab'||(1+i%${rooms}),date '2027-03-01'+i*7,date '2027-03-04'+i*7,'qa' FROM generate_series(0,108)i;
 INSERT INTO cash_movements(area,source_type,payment_method,amount) SELECT 'lab','qa','cash',i*7.31 FROM generate_series(1,${rooms * 20})i`);
  let seed = 78123;
  const rand = (n: number) => { seed = seed * 16807 % 2147483647; return seed % n };
  const events: Array<object[]> = Array.from({ length: 365 }, () => []);
  for (let r = 1; r <= rooms; r++) {
    for (let i = rand(5) - 4; i < 764;) {
      const n = 2 + rand(9), type = 1 + (r - 1) % categories, mode = rand(20);
      const arrival = Math.max(0, i - 1 - rand(rand(10) ? 150 : 399));
      const season = 1 + 0.23 * Math.cos(i / 58);
      const usd = type === 1 && rand(3) === 0;
      const prices = Array.from({ length: n }, (_, k) => ({ date: day(i + k), rateCents: Math.round((8000 + type * 920 + rand(3200)) * season) * (usd ? 1 : 800), discountCents: rand(4) ? 0 : rand(650) }));
      if (arrival < 365) events[arrival].push({
        id: `s${r}_${i}`, room: 'lab' + r, cat: 't' + type, ci: day(i), co: day(i + n), n,
        state: ["pending", "reserved", "tentative"][rand(9)] ?? "confirmed", mode, usd, prices: mode < 6 ? null : prices,
        total: mode === 0 || mode === 2 ? null : mode === 1 ? 0 : prices.reduce((a, p) => a + p.rateCents - p.discountCents, 0) / 100
      });
      i += n + rand(season > 1 ? 3 : 6);
    }
  }
  return async (i: number) => {
    await db.query(`INSERT INTO reservations(created_at,id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,
    nights,status,total_room_amount,pricing_scheme,nightly_pricing,special_rate_reason,rate_plan_id)
    SELECT $1::date,id,id,'qa',cat,room,ci,co,n,state,total,CASE WHEN mode<6 THEN 'legacy' ELSE 'nightly_v1' END,prices,
       CASE WHEN mode=1 THEN 'gift' END,CASE WHEN usd THEN 'usd' END
    FROM jsonb_to_recordset($2) AS e(id text,room text,cat text,ci date,co date,n int,state text,mode int,usd boolean,prices jsonb,total numeric)`, [day(i), JSON.stringify(events[i])]);
    await db.query(`INSERT INTO group_reservation_links(group_id,reservation_id)
    SELECT 'g'||id,id FROM reservations WHERE created_at=$1::date AND total_room_amount IS NULL AND length(id)%2=0`, [day(i)]);
    await db.query(`INSERT INTO group_room_blocks(group_id,room_type_id,quantity,agreed_rate,block_check_in_date,block_check_out_date)
   SELECT 'g'||reservations.id,room_type_id,1,55000+17*$2,check_in_date,check_out_date FROM reservations JOIN group_reservation_links l ON l.reservation_id=reservations.id WHERE reservations.created_at=$1::date`, [day(i), i]);
    await db.query(`UPDATE reservations SET status=CASE WHEN check_in_date=$1::date+8 THEN 'cancelled' ELSE 'confirmed' END
    WHERE (check_in_date=$1::date+8 AND room_id='lab'||$2::text) OR (check_in_date=$1::date+4 AND status='pending')`, [day(i), 1 + i % rooms]);
  };
}
