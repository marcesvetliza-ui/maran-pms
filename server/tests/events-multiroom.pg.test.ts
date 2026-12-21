import { EVENT_ROOM_COMPOSITION_SQL } from "../eventRoomComposition";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import pg from "pg";

const originalUrl = process.env.DATABASE_URL;
const allowed = originalUrl && ["localhost", "127.0.0.1"].includes(new URL(originalUrl).hostname) && new URL(originalUrl).pathname === "/maran_test";
const suite = allowed ? describe : describe.skip;
const namespace = `events_multi_${process.pid}_${Date.now()}`;
const tables = ["event_rooms", "events", "event_charges", "event_charge_types", "event_payments", "restaurant_events", "companies"];
const root = allowed ? new pg.Pool({ connectionString: originalUrl }) : null;
let pool: pg.Pool, appPool: pg.Pool, server: Server, base: string;
async function request(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}
const booking = (ids = ["m", "s"], startTime = "10:00", endTime = "12:00") => ({ name: "Evento de prueba", contactName: "Contacto sintético", eventRoomIds: ids, startDate: "2031-06-10", endDate: "2031-06-10", startTime, endTime, status: "confirmed", attendees: 40 });
function pdfText(pdf: Buffer) {
  const text: string[] = [];
  for (const match of pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let decoded: string; try { decoded = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const line of decoded.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) text.push([...line[1].matchAll(/<([0-9a-f]+)>/gi)].map(m => Buffer.from(m[1], "hex").toString("latin1")).join(""));
  }
  return text.join(" ");
}
suite("one event in multiple physical spaces through the real events endpoints", () => {
  beforeAll(async () => {
    await root!.query(`CREATE SCHEMA "${namespace}"`);
    const url = new URL(originalUrl!); url.searchParams.set("options", `-c search_path=${namespace},public`);
    process.env.DATABASE_URL = url.toString(); pool = new pg.Pool({ connectionString: url.toString() });
    for (const table of tables) await pool.query(`CREATE TABLE "${namespace}".${table} (LIKE public.${table} INCLUDING ALL)`);
    const { registerEventsRoutes } = await import("../routes/events");
    appPool = (await import("../db")).pool;
    const app = express();app.use(express.json());app.use((req: any, _res, next) => { req.isAuthenticated = () => true; req.user = { id: "synthetic-admin", username: "test", fullName: "Prueba", role: "admin" };next(); });
    registerEventsRoutes(app);server = app.listen(0, "127.0.0.1");await new Promise<void>(resolve => server.once("listening", resolve));base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE ${tables.map(t => `"${namespace}".${t}`).join(",")} CASCADE`);
    await pool.query(`INSERT INTO event_rooms(id,name,capacity,is_active,status,component_room_ids) VALUES
      ('m','Ala Mitre',100,'true','available',NULL),('r','Ala Rivadavia',200,'true','available',NULL),
      ('p','Parque Urquiza',300,'true','available',ARRAY['m','r']),('s','Rosedal',40,'true','available',NULL)`);
  });
  afterAll(async () => { if (server) { server.closeAllConnections();await new Promise<void>(resolve => server.close(() => resolve())); } await appPool?.end();await pool?.end();await root?.query(`DROP SCHEMA "${namespace}" CASCADE`);await root?.end();process.env.DATABASE_URL = originalUrl; });
  it("bootstraps only unique physical wings and preserves configured IDs on rerun", async () => {
    await pool.query("UPDATE event_rooms SET component_room_ids=NULL WHERE id='p'");
    await pool.query(EVENT_ROOM_COMPOSITION_SQL);
    expect((await pool.query("SELECT component_room_ids FROM event_rooms WHERE id='p'")).rows[0].component_room_ids).toEqual(['m','r']);
    await pool.query("UPDATE event_rooms SET name='Mitre renovada' WHERE id='m'");
    await pool.query(EVENT_ROOM_COMPOSITION_SQL);
    expect((await pool.query("SELECT component_room_ids FROM event_rooms WHERE id='p'")).rows[0].component_room_ids).toEqual(['m','r']);
    await pool.query("UPDATE event_rooms SET name='Ala Mitre' WHERE id='m'; UPDATE event_rooms SET component_room_ids=NULL WHERE id='p'; INSERT INTO event_rooms(id,name,capacity,is_active,status) VALUES('duplicate','Mitre',10,'true','available')");
    await pool.query(EVENT_ROOM_COMPOSITION_SQL);
    expect((await pool.query("SELECT component_room_ids FROM event_rooms WHERE id='p'")).rows[0].component_room_ids).toBeNull();
  });
  it("creates one account, shows every space, and excludes all charges from HF while preserving them", async () => {
    const created = await request("/api/events", booking(["p", "s"]));expect(created.status).toBe(201);
    const id = created.body.id;
    await pool.query(`INSERT INTO event_charges(id,event_id,description,quantity,unit_price,total_amount,date,created_at)
      SELECT gen_random_uuid()::text,$1,'CARGO ADMINISTRATIVO DE PRUEBA '||g,2,15000,30000,'2031-06-10',now() FROM generate_series(1,30) g`, [id]);
    await pool.query("UPDATE events SET notas_cocina='Menu vegetariano',notas_armado='Preparar 40 sillas' WHERE id=$1", [id]);
    const before = (await pool.query("SELECT * FROM event_charges WHERE event_id=$1", [id])).rows;
    const board = await request("/api/events/planning?start=2031-06-10&end=2031-06-16");expect(board.status).toBe(200);
    expect(Object.keys(board.body.events)).toEqual([id]);
    for (const room of ["m", "r", "p", "s"]) expect(board.body.cellEvents[room]["2031-06-10"]).toEqual([id]);
    const response = await fetch(`${base}/api/events/${id}/hoja-funcion-pdf`);expect(response.status).toBe(200);
    const pdf = Buffer.from(await response.arrayBuffer());
    expect([...pdf.toString("latin1").matchAll(/\/Type \/Page\b/g)]).toHaveLength(1);
    const text = pdfText(pdf);
    for (const name of ["Mitre", "Rivadavia", "Rosedal", "Menu vegetariano", "Preparar 40 sillas"]) expect(text).toContain(name);
    expect(text).not.toContain("CARGO ADMINISTRATIVO");expect(text).not.toContain("Servicios contratados");
    expect((await pool.query("SELECT * FROM event_charges WHERE event_id=$1", [id])).rows).toEqual(before);
    expect((await pool.query("SELECT count(*) n FROM events")).rows[0].n).toBe("1");
  });
  it("serializes simultaneous Parque Urquiza and wing bookings", async () => {
    const results = await Promise.all([request("/api/events", booking(["p"])), request("/api/events", booking(["m"]))]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    expect((await pool.query("SELECT count(*) n FROM events")).rows[0].n).toBe("1");
  });
  it("rolls back the event if persisting its module-owned room selection fails", async () => {
    const before = (await pool.query("SELECT * FROM events ORDER BY id")).rows;
    await pool.query(`CREATE FUNCTION "${namespace}".reject_selection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic selection failure'; END $$;
      CREATE TRIGGER reject_selection BEFORE UPDATE OF event_room_ids ON "${namespace}".events FOR EACH ROW EXECUTE FUNCTION "${namespace}".reject_selection()`);
    try {
      expect((await request("/api/events", booking(["m", "s"]))).status).toBe(500);
      expect((await pool.query("SELECT * FROM events ORDER BY id")).rows).toEqual(before);
    } finally { await pool.query(`DROP TRIGGER reject_selection ON "${namespace}".events`); }
  });
  it("allows separate wings and adjacent times, but rejects a time-only update without partial writes", async () => {
    const first = await request("/api/events", booking(["m"]));expect(first.status).toBe(201);
    expect((await request("/api/events", booking(["r"]))).status).toBe(201);
    const next = await request("/api/events", booking(["m"], "12:00", "14:00"));expect(next.status).toBe(201);
    const before = (await pool.query("SELECT * FROM events ORDER BY id")).rows;
    const changed = await request(`/api/events/${next.body.id}`, { startTime: "11:00" }, "PATCH");expect(changed.status).toBe(409);
    expect((await pool.query("SELECT * FROM events ORDER BY id")).rows).toEqual(before);
  });
  it("keeps composite occupation stable when spaces are renamed and blocks restoration into a conflicting booking", async () => {
    const first = await request("/api/events", booking(["p"]));expect(first.status).toBe(201);
    expect((await request("/api/events/rooms/p", { componentRoomIds: ["m", "s"] }, "PATCH")).status).toBe(409);
    expect((await request("/api/events/rooms/m", { name: "Ala Mitre renovada" }, "PATCH")).status).toBe(200);
    expect((await request("/api/events", booking(["m"]))).status).toBe(409);
    expect((await request(`/api/events/${first.body.id}`, { status: "cancelled" }, "PATCH")).status).toBe(200);
    expect((await request("/api/events", booking(["m"]))).status).toBe(201);
    expect((await request(`/api/events/${first.body.id}`, { status: "confirmed" }, "PATCH")).status).toBe(409);
  });
  it("includes the next-day occupation of overnight events and preserves single-room legacy records", async () => {
    const night = await request("/api/events", booking(["m"], "22:00", "03:00"));expect(night.status).toBe(201);
    await pool.query("UPDATE events SET event_room_ids=NULL WHERE id=$1", [night.body.id]);
    const board = await request("/api/events/planning?start=2031-06-11&end=2031-06-17");expect(board.status).toBe(200);
    expect(board.body.cellEvents.m["2031-06-11"]).toEqual([night.body.id]);
    const conflict = await request("/api/events", { ...booking(["p"], "02:00", "04:00"), startDate: "2031-06-11", endDate: "2031-06-11" });expect(conflict.status).toBe(409);
    expect((await request("/api/events/planning?start=bad&end=2031-06-17")).status).toBe(400);
  });
  it("keeps every room when an older screen edits a multi-room event using only its primary room", async () => {
    const created = await request("/api/events", booking(["m", "s"]));expect(created.status).toBe(201);
    expect((await request(`/api/events/${created.body.id}`, { eventRoomId: "m", notes: "Nota desde una pantalla anterior" }, "PATCH")).status).toBe(200);
    expect((await pool.query("SELECT event_room_ids FROM events WHERE id=$1", [created.body.id])).rows[0].event_room_ids).toEqual(["m","s"]);
    expect((await request(`/api/events/${created.body.id}`, { eventRoomId: "r" }, "PATCH")).status).toBe(400);
  });
});
