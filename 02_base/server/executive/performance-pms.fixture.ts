import { SALES_ARCHIVE_SCHEMA_SQL } from "../salesArchive";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import type pg from "pg";
import { setupXeniaPms } from "../xenia-pms/setup";
import { prepareExecutive, type Context } from "./base";
import { prepareCapture, requireFixture } from "./capture-schema";
import { populate } from "./volume.fixture";
import { dateAt, type Job } from "./performance.fixture";
import { randomBytes } from "node:crypto";
const now = () => performance.now();

const workerUrl = (url: string) => {
  requireFixture(url);
  const value = new URL(url);
  value.username = "executive_lab_worker";
  requireFixture(value.href, true);
  return value.href;
};

function receive<T>(child: ChildProcess): Promise<T> {
  return new Promise((resolve, reject) => {
    const limit = setTimeout(fail, 30000);
    function clean() {
      clearTimeout(limit);
      child.off("message", message).off("exit", fail).off("error", fail);
    }
    function fail() { clean(); reject(Error("isolated capture failed")); }
    function message(value: T & { failed?: boolean }) {
      if (value.failed) return fail();
      clean();
      resolve(value);
    }
    child.once("message", message).once("exit", fail).once("error", fail);
  });
}

async function setup(rooms: number, db: pg.Pool, schema: string, dataset: string, propertyId: string, clientId: string) {
  const connection = db.options.connectionString!;
  const config = {
    template: "custom" as const, propertyName: "Synthetic", operationsEnabled: true, production: false,
    databaseUrl: connection, sessionSecret: randomBytes(40).toString("hex"), origin: "http://127.0.0.1:5191",
    controlOrigin: "http://127.0.0.1:4186", propertyId, clientId, clientSecret: randomBytes(40).toString("hex")
  };
  const xenia = rooms !== 24;
  if (xenia) await setupXeniaPms(config, schema);
  else { await db.query(schema); await db.query(SALES_ARCHIVE_SCHEMA_SQL); }
  const origin = (await db.query(`SELECT oid::text, ${xenia ? "(SELECT runtime_id FROM xenia_pms.recovery_state)" : "null"}
    runtime FROM pg_database WHERE datname=current_database()`)).rows[0];
  const context: Job["lab"]["context"] = {
    hotel: xenia ? { kind: "xenia", config: { ...config, databaseUrl: "", sessionSecret: "", clientSecret: "" } } :
      { kind: "maran", property: "synthetic", installation: "fixture" },
    dataset, environment: "synthetic"
  };
  const ctx: Context = { ...context, authorizeInstance: async x => x.oid === origin.oid && x.runtime === origin.runtime };
  const advance = await populate(db, rooms, rooms === 24 ? 4 : rooms === 72 ? 8 : 12);
  await advance(0);
  await db.query(`INSERT INTO guests(id,first_name,last_name) VALUES ('qa','Test','Synthetic');
    UPDATE cash_movements SET shift_id='test-shift',area='recepcion' WHERE amount<=731`);
  await prepareExecutive(db, ctx);
  await prepareCapture(db, ctx);
  await db.query(`GRANT SELECT ON rooms,room_types,reservations,maintenance_blocks,group_charges,group_reservation_links,
    group_room_blocks,rate_plans TO executive_lab_worker;
    UPDATE executive_control SET enabled=true;
    INSERT INTO executive_permissions VALUES('executive_lab_worker',false);
    INSERT INTO executive_capture_access SELECT 'executive_lab_worker',true,oid FROM pg_database WHERE datname=current_database()`);
  if (xenia) await db.query(`GRANT USAGE ON SCHEMA xenia_pms TO executive_lab_worker;
    GRANT SELECT ON xenia_pms.recovery_schema,xenia_pms.installation,xenia_pms.recovery_state TO executive_lab_worker`);
  assert.equal((await db.query(`SELECT FROM pg_tables WHERE schemaname='public' AND
    has_table_privilege('executive_lab_worker',format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE,TRUNCATE')`)).rowCount, 0);
  const job = (index: number): Job => ({
    index, origin, lab: {
      context, enabled: true, horizon: 400, currency: "ARS", maxAttempts: 3, totalMs: 15000, queryMs: 4000, lockMs: 500,
      schedule: { zone: "America/Argentina/Buenos_Aires", time: "04:30", windowMinutes: 90, start: dateAt(0) }
    }
  });
  return { db, job, advance };
}


type Samples = Record<string, number[]>;
async function load(db: pg.Pool, index: number, task: () => Promise<void>, lane = 0, marks?: Record<string, number[][]>) {
  const cut = dateAt(index);
  const { storage } = await import("../db-storage");
  const { withDatabaseTransaction, db: orm } = await import("../db");
  const { sql } = await import("drizzle-orm");
  const id = (await db.query("SELECT min(id) AS id FROM reservations")).rows[0].id;
  const sentinel = Error("rollback fixture probes");
  const samples: Samples = {};
  const timed = async <T>(key: string, fn: () => Promise<T>) => {
    const t = now();
    const value = await fn();
    JSON.stringify(value); // Include response serialization, never log its contents.
    if (marks) (marks[key] ??= []).push([t, now()]);
    (samples[key] ??= []).push(now() - t);
    return value;
  };
  let lag = 0, last = now(), done = false;
  const timer = setInterval(() => { const t = now(); lag = Math.max(lag, t - last - 5); last = t; }, 5);
  const began = now();
  let failure: unknown;
  const running = task().catch(e => { failure = e; }).finally(() => { done = true; });
  try {
    do {
      await assert.rejects(withDatabaseTransaction(async () => {
        const me = await orm.execute(sql`SELECT session_user AS name,current_database() AS db`);
        assert.notEqual(me.rows[0].name, "executive_lab_worker");
        assert.equal(me.rows[0].db, new URL(db.options.connectionString!).pathname.slice(1));
        await timed("planning", () => storage.getPlanningData(cut, dateAt(index + 14)));
        await timed("availability", () => storage.checkOverbooking("lab1", cut, dateAt(index + 14)));
        assert.ok(await timed("lookup", () => storage.getReservation(id)));
        const created = await timed("create", () => storage.createReservation({
          createdAt: new Date(), guestId: "qa", reservationCode: lane ? "probe2" : "probe", roomTypeId: lane ? "t2" : "t1", roomId: lane ? "lab2" : "lab1",
          checkInDate: "2032-01-01", checkOutDate: "2032-01-03", nights: 2, status: "confirmed", baseRatePerNight: "10500.00", finalRatePerNight: "10500.00", totalRoomAmount: "21000.00"
        }));
        const changed = await timed("modify", () => storage.updateReservation(created.id, { notes: "Synthetic" }));
        assert.equal(changed?.notes, "Synthetic");
        const cash = await timed("cashRead", () => storage.getCashMovements("test-shift"));
        assert.ok(cash.length > 0);
        await timed("cashWrite", () => storage.createCashMovement({
          area: "recepcion", paymentMethod: "cash", sourceType: "manual", amount: "123.45"
        }));
        throw sentinel;
      }), e => e === sentinel);
    } while (!done);
    await running;
    if (failure) throw failure;
    return { lag, ms: now() - began, samples };
  } finally { clearInterval(timer); }
}

async function fingerprint(pool: pg.Pool) {
  const result: Record<string, string> = {};
  for (const name of ["rooms", "room_types", "reservations", "guests", "maintenance_blocks", "group_charges",
    "group_reservation_links", "group_room_blocks", "rate_plans", "cash_movements", "audit_logs", "executive_permissions", "executive_capture_access"]) {
    result[name] = (await pool.query(`SELECT md5(string_agg(h,'' ORDER BY h)) AS hash FROM
      (SELECT md5(to_jsonb(t)::text) h FROM public.${name} t) a`)).rows[0].hash;
  }
  return result;
}
export { setup, workerUrl, receive, fingerprint, load };
