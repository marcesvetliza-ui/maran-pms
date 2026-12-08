import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const actor = "late-extension-test";
vi.mock("../auth", () => ({
  requireAuth: (req: any, _res: any, next: () => void) => { req.user = { id: "late-extension-test", username: "Synthetic reception", role: "jefe_recepcion" }; next(); },
  requireRole: () => (_req: any, _res: any, next: () => void) => next(),
  requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
}));
const url = process.env.DATABASE_URL;
const enabled = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
if (enabled && (!['localhost', '127.0.0.1'].includes(new URL(url!).hostname) || !/test/i.test(new URL(url!).pathname))) throw Error("Disposable local test database required");
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
let server: Server, base: string;
type Fixture = { id: string; charge: string; folio: string; invoice: number };
async function fixture(options: { late?: boolean; ledger?: "room" | "linked" | "none"; billedLate?: boolean; pending?: boolean } = {}): Promise<Fixture> {
  const id = "late-" + randomUUID(), charge = id + "-base", folio = id + "-folio";
  const late = options.late !== false, ledger = options.ledger ?? "room";
  const paid = options.billedLate && late ? 339000 : 259000;
  const folioCharges = late && ledger !== "none" ? 339000 : 259000;
  await pool!.query("INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Synthetic suite')", [id]);
  await pool!.query("INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$1::text,'occupied')", [id]);
  await pool!.query("INSERT INTO guests(id,first_name,last_name) VALUES($1,'Synthetic','Late')", [id]);
  await pool!.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,base_rate_per_night,final_rate_per_night,late_check_out,late_check_out_charge,late_check_out_time,created_at,pricing_scheme,nightly_pricing,pricing_revision)
    VALUES($1::text,$1::text,$1::text,$1::text,$1::text,CURRENT_DATE-1,CURRENT_DATE,1,'checked_in',259000,259000,259000,$2,$3,'14:00',now(),'nightly_v1',jsonb_build_array(jsonb_build_object('date',(CURRENT_DATE-1)::text,'rateCents',25900000,'discountCents',0)),0)`, [id, late, late ? "80000" : "0"]);
  if (late) await pool!.query("INSERT INTO charges(id,reservation_id,description,amount,date,category) VALUES($1,$2,'Late Check-out 14:00',80000,CURRENT_DATE,'otros')", [charge, id]);
  await pool!.query("INSERT INTO folios(id,codigo,entity_type,entity_id,status,total_charges,total_payments,balance) VALUES($1::text,$1::text,'reservation',$2,'open',$3,$4,$5)", [folio, id, folioCharges, paid, folioCharges - paid]);
  await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1,$2,'charge',259000,'Alojamiento','room',$3)", [id + "-lodging", folio, id]);
  if (late && ledger !== "none") await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1,$2,'charge',80000,'Late Check-out 14:00',$3,$4)", [id + "-late", folio, ledger === "room" ? "room" : "late_checkout", ledger === "room" ? id : charge]);
  const amounts = { accommodation: 259000, ...(options.billedLate && late ? { [charge]: 80000 } : {}) };
  const invoice = (await pool!.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,modo_ficticio,reserva_id,source_charge_ids,source_charge_amounts,items)
    VALUES('FB',9998,(SELECT coalesce(max(numero),0)+1 FROM sales_invoices WHERE tipo_comprobante='FB' AND punto_venta=9998),CURRENT_DATE,'Synthetic lodging','Consumidor Final',$5::numeric,$5::numeric,$2,true,$1,$3,$4,'[]') RETURNING id`, [id, options.pending ? "autorizacion_pendiente" : "emitida", JSON.stringify(Object.keys(amounts)), JSON.stringify(amounts), paid])).rows[0].id;
  await pool!.query("INSERT INTO payments(id,reservation_id,amount,method,date,status,invoice_ref) VALUES($1,$1,$3,'transferencia',CURRENT_DATE,'active',$2)", [id, JSON.stringify({ id: invoice }), paid]);
  await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1,$2,'payment',$4,'Cobro conservado','payment',$3)", [id + "-paid", folio, id, paid]);
  return { id, charge, folio, invoice };
}
async function facts(f: Fixture) {
  return {
    reservation: (await pool!.query("SELECT * FROM reservations WHERE id=$1", [f.id])).rows[0],
    charges: (await pool!.query("SELECT * FROM charges WHERE reservation_id=$1 ORDER BY id", [f.id])).rows,
    invoices: (await pool!.query("SELECT * FROM sales_invoices WHERE reserva_id=$1 ORDER BY id", [f.id])).rows,
    payments: (await pool!.query("SELECT * FROM payments WHERE reservation_id=$1 ORDER BY id", [f.id])).rows,
    cash: (await pool!.query("SELECT * FROM cash_movements WHERE payment_id=$1 OR source_id=$1", [f.id])).rows,
    folio: (await pool!.query("SELECT * FROM folios WHERE id=$1", [f.folio])).rows[0],
    movements: (await pool!.query("SELECT * FROM folio_movements WHERE folio_id=$1 ORDER BY id", [f.folio])).rows,
  };
}
async function request(f: Fixture, body: any, path = `/api/reservations/${f.id}`) {
  const r = await fetch(base + path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const extend = { lateCheckOut: true, lateCheckOutTime: "18:00", lateCheckOutCharge: "120000" };
function unchangedMoney(before: Awaited<ReturnType<typeof facts>>, after: Awaited<ReturnType<typeof facts>>) {
  expect(after.invoices).toEqual(before.invoices); expect(after.payments).toEqual(before.payments); expect(after.cash).toEqual(before.cash);
}
async function clean(f: Fixture) {
  await pool!.query("DELETE FROM reservation_changelog WHERE reservation_id=$1", [f.id]);
  await pool!.query("DELETE FROM audit_logs WHERE entity_id=$1 OR entity_id IN (SELECT id FROM charges WHERE reservation_id=$1)", [f.id]);
  await pool!.query("DELETE FROM folio_movements WHERE folio_id=$1", [f.folio]);
  await pool!.query("DELETE FROM folios WHERE id=$1", [f.folio]);
  for (const [table, key] of [["payments", "reservation_id"], ["sales_invoices", "reserva_id"], ["charges", "reservation_id"], ["reservations", "id"], ["rooms", "id"], ["guests", "id"], ["room_types", "id"]]) await pool!.query(`DELETE FROM ${table} WHERE ${key}=$1`, [f.id]);
}
describe.skipIf(!enabled)("late checkout: append-only extension with original fiscal evidence intact", () => {
  beforeAll(async () => {
    await pool!.query("INSERT INTO users(id,username,password,role) VALUES($1::text,$1::text,'synthetic-only','jefe_recepcion') ON CONFLICT(id) DO NOTHING", [actor]);
    const { registerReservationsRoutes } = await import("../routes/reservations");
    const app = express(); app.use(express.json()); registerReservationsRoutes(app);
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(r => server.once("listening", r)); base = `http://127.0.0.1:${(server.address() as any).port}`;
  }, 60000);
  afterAll(async () => {
    if (server) await new Promise<void>(r => server.close(() => r()));
    await pool?.query("DELETE FROM users WHERE id=$1", [actor]); await pool?.end();
    const { pool: applicationPool } = await import("../db"); await applicationPool.end();
  });
  it.each([{ ledger: "room" as const }, { ledger: "room" as const, hourOnlyHistory: true }, { ledger: "linked" as const, billedLate: true }, { ledger: "none" as const }, { pending: true }])("adds only the difference, preserves old rows, and survives concurrent retries: %j", async options => {
    const f = await fixture(options); try {
      if ("hourOnlyHistory" in options) {
        await pool!.query("UPDATE reservations SET late_check_out_time='17:00' WHERE id=$1", [f.id]);
        await pool!.query("UPDATE folio_movements SET description='Late Check-out 17:00 hs' WHERE id=$1", [f.id + "-late"]);
      }
      const before = await facts(f);
      const results = await Promise.all([request(f, extend), request(f, extend)]);
      for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
      const after = await facts(f); unchangedMoney(before, after);
      expect(after.charges.find(c => c.id === f.charge)).toEqual(before.charges[0]);
      expect(after.charges.filter(c => c.id !== f.charge)).toEqual([expect.objectContaining({ amount: "40000.00", description: "Extensión Late Check-out 18:00" })]);
      for (const movement of before.movements) expect(after.movements.find(m => m.id === movement.id)).toEqual(movement);
      expect(after.reservation).toMatchObject({ late_check_out_charge: "120000.00", late_check_out_time: "18:00", total_room_amount: "259000.00" });
      expect(after.folio.balance).toBe("billedLate" in options && options.billedLate ? "40000.00" : "120000.00");
      expect(after.movements.filter(m => m.source_type === "late_checkout_extension")).toHaveLength(1);
      expect((await request(f, extend)).status).toBe(200); expect((await facts(f)).charges).toEqual(after.charges);
    } finally { await clean(f); }
  });
  it("registers a first late after lodging was invoiced once", async () => {
    const f = await fixture({ late: false }); try {
      const before = await facts(f); expect((await request(f, extend)).status).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual([expect.objectContaining({ amount: "120000.00" })]);
      expect(after.movements.filter(m => m.source_type === "late_checkout")).toHaveLength(1);
      expect((await request(f, extend)).status).toBe(200); expect((await facts(f)).charges).toEqual(after.charges);
    } finally { await clean(f); }
  });
  it("changes only the hour without creating or rewriting financial rows", async () => {
    const f = await fixture({ pending: true }); try {
      const before = await facts(f); expect((await request(f, { lateCheckOutTime: "19:00" })).status).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual(before.charges); expect(after.movements).toEqual(before.movements); expect(after.folio).toEqual(before.folio);
    } finally { await clean(f); }
  });
  it("allows a courtesy late with invoiced lodging without creating a zero-value charge", async () => {
    const f = await fixture({ late: false }); try {
      const before = await facts(f); expect((await request(f, { ...extend, lateCheckOutCharge: "0" })).status).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual(before.charges); expect(after.movements).toEqual(before.movements);
      expect(after.reservation.late_check_out).toBe(true);
      expect((await request(f, extend)).status).toBe(200);
      const paidLate = await facts(f); unchangedMoney(before, paidLate);
      expect(paidLate.charges).toEqual([expect.objectContaining({ amount: "120000.00" })]);
      expect(paidLate.movements.filter(m => m.source_type === "late_checkout")).toHaveLength(1);
    } finally { await clean(f); }
  });
  it("does not restore a voided old fee from unchanged metadata when changing the hour", async () => {
    const f = await fixture({ ledger: "linked" }); try {
      await pool!.query("UPDATE charges SET status='anulado' WHERE id=$1", [f.charge]);
      const before = await facts(f);
      expect((await request(f, { lateCheckOutTime: "19:00", lateCheckOutCharge: "80000" })).status).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual(before.charges); expect(after.movements).toEqual(before.movements);
    } finally { await clean(f); }
  });
  it("does not add the full agreed late again at check-in after a prearrival extension", async () => {
    const f = await fixture({ ledger: "none" }); try {
      await pool!.query("UPDATE reservations SET status='confirmed' WHERE id=$1", [f.id]);
      await pool!.query("UPDATE rooms SET status='available' WHERE id=$1", [f.id]);
      expect((await request(f, extend)).status).toBe(200);
      const before = await facts(f);
      const response = await fetch(`${base}/api/reservations/${f.id}/check-in`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: "Prueba de ingreso retroactivo" }) });
      const body = await response.json(); expect(response.status, JSON.stringify(body)).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual(before.charges);
      expect(after.movements.filter(m => /^Late Check-out|^Extensión Late Check-out/.test(m.description)).reduce((sum, m) => sum + Number(m.amount), 0)).toBe(120000);
    } finally { await clean(f); }
  });
  it("recognizes an already registered manual late when enabling it before check-in", async () => {
    const f = await fixture({ late: false }); try {
      await pool!.query("UPDATE reservations SET status='confirmed' WHERE id=$1", [f.id]);
      await pool!.query("UPDATE rooms SET status='available' WHERE id=$1", [f.id]);
      await pool!.query("INSERT INTO charges(id,reservation_id,description,amount,date,category) VALUES($1,$2,'Late Check-out 14:00',120000,CURRENT_DATE,'otros')", [f.charge, f.id]);
      await pool!.query("INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1,$2,'charge',120000,'Late Check-out 14:00','charge',$3)", [f.id + '-manual-late', f.folio, f.charge]);
      const before = await facts(f); expect((await request(f, extend)).status).toBe(200);
      const response = await fetch(`${base}/api/reservations/${f.id}/check-in`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo: "Prueba de ingreso retroactivo" }) });
      const body = await response.json(); expect(response.status, JSON.stringify(body)).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges).toEqual(before.charges);
      expect(after.movements.filter(m => /^Late Check-out|^Extensión Late Check-out/.test(m.description)).reduce((sum, m) => sum + Number(m.amount), 0)).toBe(120000);
    } finally { await clean(f); }
  });
  it.each(["-1", "60000", "120000.001"])("rejects an invalid total or a reduction without changing billed history: %s", async amount => {
    const f = await fixture({ ledger: "linked", billedLate: true }); try {
      const before = await facts(f); expect((await request(f, { ...extend, lateCheckOutCharge: amount })).status).toBe(409); expect(await facts(f)).toEqual(before);
    } finally { await clean(f); }
  });
  it("does not bypass invoiced lodging when an unrelated price change accompanies the late", async () => {
    const f = await fixture(); try {
      const before = await facts(f), { storage } = await import("../db-storage");
      await expect(storage.updateReservation(f.id, { ...extend, totalRoomAmount: "300000" })).rejects.toThrow(); expect(await facts(f)).toEqual(before);
    } finally { await clean(f); }
  });
  it("keeps a billed component intact and updates the total by the delta when editing an unbilled extension", async () => {
    const f = await fixture({ ledger: "linked", billedLate: true }); try {
      const before = await facts(f); expect((await request(f, extend)).status).toBe(200);
      const extra = (await facts(f)).charges.find(c => c.id !== f.charge);
      const edited = await request(f, { description: extra.description, amount: "50000.00", motivo: "Corrección de adicional", expectedDescription: extra.description, expectedAmount: "40000.00" }, `/api/reservations/${f.id}/manual-charges/${extra.id}`);
      expect(edited.status, JSON.stringify(edited.body)).toBe(200); expect((await facts(f)).reservation.late_check_out_charge).toBe("130000.00");
      expect((await request(f, { ...extend, lateCheckOutCharge: "150000" })).status).toBe(200);
      const after = await facts(f); unchangedMoney(before, after); expect(after.charges.find(c => c.id === f.charge)).toEqual(before.charges[0]);
      expect(after.charges.map(c => Number(c.amount)).reduce((a, b) => a + b, 0)).toBe(150000);
    } finally { await clean(f); }
  });
  it("rolls back the reservation, charge and folio together when the extension audit fails", async () => {
    const f = await fixture({ ledger: "none" }), trigger = "late_fail_" + randomUUID().replaceAll("-", "");
    try {
      const before = await facts(f);
      await pool!.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${f.id}' AND NEW.description LIKE 'Late check-out: adicional%' THEN RAISE EXCEPTION 'Synthetic late audit failure'; END IF; RETURN NEW; END $$`);
      await pool!.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      expect((await request(f, extend)).status).toBe(500); expect(await facts(f)).toEqual(before);
    } finally { await pool!.query(`DROP TRIGGER IF EXISTS ${trigger} ON audit_logs`); await pool!.query(`DROP FUNCTION IF EXISTS ${trigger}()`); await clean(f); }
  });
});
