import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  describe,
  it,
  expect,
} from "vitest";
import { XENIA_FOLLOWUP as P } from "@shared/commercialFollowup";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  before: any;
const prefix = "commercial-" + randomUUID(),
  uid = (role: string) => prefix + "-" + role,
  guest = uid("guest"),
  quote = uid("quote");
const ids: string[] = [];
async function api(path: string, body?: any, role = "admin") {
  return fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(role ? { "x-role": role } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function ok(path: string, body?: any, role = "admin") {
  const r = await api(path, body, role);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const input = (overrides: any = {}) => ({
  requestId: randomUUID(),
  name: "Consulta de prueba",
  phone: "11 5555 1234",
  email: "",
  interest: "Paquete de fin de semana",
  notes: "Nota original",
  nextOn: null,
  ownerId: uid("admin"),
  ...overrides,
});
async function create(overrides: any = {}, role = "admin") {
  const body = input(overrides),
    result = await ok("/", body, role);
  ids.push(result.id);
  return { body, id: result.id };
}
async function financial() {
  return (
    await pool.query(`SELECT jsonb_build_object(
 'cash',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM cash_movements t),
 'payments',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM payments t),
 'group_payments',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM group_payments t),
 'invoices',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM sales_invoices t),
 'guests',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM guests t),
 'reservations',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM reservations t),
 'quotes',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM presupuestos t)
 ) AS state`)
  ).rows[0].state;
}
async function clean() {
  if (!pool) return;
  await pool.query(
    "DELETE FROM commercial_activities WHERE opportunity_id=ANY($1::uuid[])",
    [ids],
  );
  await pool.query(
    "DELETE FROM commercial_opportunities WHERE id=ANY($1::uuid[])",
    [ids],
  );
  await pool.query("DELETE FROM commercial_operations WHERE actor_id LIKE $1", [
    prefix + "%",
  ]);
  await pool.query(
    "DELETE FROM commercial_contact_preferences WHERE updated_by LIKE $1",
    [prefix + "%"],
  );
  await pool.query(
    "DELETE FROM hospitality_marketing_exclusions WHERE guest_id=$1",
    [guest],
  );
  await pool.query(
    "DELETE FROM audit_logs WHERE user_id LIKE $1 AND module='commercial_followup'",
    [prefix + "%"],
  );
  ids.length = 0;
}
describe.skipIf(!enabled)(
  "commercial followup real HTTP and PostgreSQL",
  () => {
    beforeAll(async () => {
      pool = (await import("../db")).pool;
      await (
        await import("../commercialFollowupSchema")
      ).ensureCommercialFollowupSchema();
      for (const role of ["admin", "other", "create", "view", "none"])
        await pool.query(
          "INSERT INTO system_users(id,username,email,full_name,role,is_active,created_at) VALUES($1::text,$1::text,$1::text||'@invalid.test',$2,$3,'true',now())",
          [
            uid(role),
            "Operador " + role,
            role === "admin" || role === "other"
              ? "comercial"
              : `custom_${role}`,
          ],
        );
      await pool.query(
        "INSERT INTO guests(id,codigo,first_name,last_name,email,phone) VALUES($1::text,$1::text,'Persona','Prueba','persona@example.test','1155551234')",
        [guest],
      );
      await pool.query(
        "INSERT INTO presupuestos(id,numero,para,contacto,estado,fecha_emision,total) VALUES($1::text,$1::text,'Cliente sin legajo','contacto@example.test','enviado','2026-12-05',50000)",
        [quote],
      );
      const permissions = await import("../permissions");
      permissions.setRolePermissionsCacheForTests([
        ...Object.values(P).map((resourceKey) => ({
          role: "comercial" as const,
          resourceKey,
        })),
        { role: "custom_create", resourceKey: P.create },
        { role: "custom_view", resourceKey: P.view },
      ]);
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-role");
        req.isAuthenticated = (() => !!role) as any;
        req.xeniaPmsAccess = {propertyId:"synthetic-property",principalId:uid(role||"none"),role:"reception",operationsEnabled:true};
        if (role)
          req.user = {
            id: uid(role),
            username: role,
            fullName: "Operador " + role,
            role: ["admin", "other"].includes(role)
              ? "comercial"
              : "custom_" + role,
          } as any;
        next();
      });
      (await import("../xenia-pms/commercial-followup-routes")).registerXeniaCommercialFollowupRoutes(app, { propertyId: "synthetic-property", commercialFollowupEnabled: true } as any);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base =
        "http://127.0.0.1:" +
        (server.address() as any).port +
        "/api/xenia/commercial-followup";
    }, 60000);
    beforeEach(async () => {
      await clean();
      before = await financial();
    });
    afterEach(async () => {
      expect(await financial()).toEqual(before);
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((r) => {
          server.closeAllConnections();
          server.close(() => r());
        });
      await clean();
      if (pool) {
        await pool.query("DELETE FROM presupuestos WHERE id=$1", [quote]);
        await pool.query("DELETE FROM guests WHERE id=$1", [guest]);
        await pool.query("DELETE FROM system_users WHERE id LIKE $1", [
          prefix + "%",
        ]);
        await pool.end();
      }
    });
    it("allows create-only without exposing agenda, history or management; read-only cannot mutate", async () => {
      expect((await api("/?view=today", undefined, "")).status).toBe(401);
      expect((await api("/owners", undefined, "none")).status).toBe(403);
      const f = await create({}, "create");
      for (const path of ["/?view=unscheduled", "/" + f.id])
        expect((await api(path, undefined, "create")).status).toBe(403);
      expect(
        (
          await api(
            "/" + f.id + "/edit",
            { ...f.body, requestId: randomUUID(), expectedVersion: 1 },
            "create",
          )
        ).status,
      ).toBe(403);
      expect((await api("/", input(), "view")).status).toBe(403);
      expect(
        (await ok("/?view=unscheduled", undefined, "view")).items[0].id,
      ).toBe(f.id);
    });
    it("replays a lost create response and rejects same nonce with different data or actor", async () => {
      const f = await create();
      expect(await ok("/", f.body)).toEqual({ id: f.id });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM commercial_activities WHERE opportunity_id=$1",
            [f.id],
          )
        ).rows[0].n,
      ).toBe(1);
      expect((await api("/", { ...f.body, interest: "otro" })).status).toBe(
        409,
      );
      expect((await api("/", f.body, "other")).status).toBe(409);
      expect(
        (await api("/operations/" + f.body.requestId, undefined, "other"))
          .status,
      ).toBe(403);
      expect(await ok("/operations/" + f.body.requestId)).toEqual({
        status: "completed",
        result: { id: f.id },
      });
      expect(await ok("/operations/" + randomUUID())).toEqual({
        status: "not_found",
      });
    });
    it("warns on normalized contacts, never merges people by name and permits a second opportunity", async () => {
      await create({ email: "PERSONA@example.test" });
      const preview = await ok("/preview", input({ phone: "(11) 5555-1234" }));
      expect(preview.duplicateCount).toBe(1);
      expect(
        (
          await ok(
            "/preview",
            input({ phone: "999999999", email: "different@example.test" }),
          )
        ).duplicateCount,
      ).toBe(0);
      const f = await create({ interest: "SPA" });
      expect((await ok("/" + f.id)).outcome).toBe("open");
    });
    it("links a real quote without changing its status or requiring a guest record", async () => {
      const source = await ok("/source?type=quote&id=" + quote);
      expect(source.contact).toBe("contacto@example.test");
      const f = await create({
        name: source.name,
        phone: "",
        source: { type: "quote", id: quote },
      });
      const saved = await ok("/" + f.id);
      expect(saved.source).toEqual({ type: "quote", id: quote });
      expect(saved.guestId).toBe(null);
      expect(saved.sourceLabel).toContain("enviado");
      expect(
        (
          await pool.query(
            "SELECT estado,total FROM presupuestos WHERE id=$1",
            [quote],
          )
        ).rows[0],
      ).toMatchObject({ estado: "enviado", total: "50000.00" });
    });
    it("contact is not a sale; concurrent version protects history and repeats cannot create another contact", async () => {
      const initialWon = (await ok("/?view=closed")).counts.won;
      const f = await create();
      const body = {
        kind: "contact",
        requestId: randomUUID(),
        expectedVersion: 1,
        channel: "phone",
        notes: "Interés en una cena",
        nextOn: "2027-01-05",
        nextAction: "Retomar propuesta",
      };
      await ok("/" + f.id + "/actions", body);
      await ok("/" + f.id + "/actions", body);
      const saved = await ok("/" + f.id);
      expect(saved.outcome).toBe("open");
      expect(saved.nextOn).toBe("2027-01-05");
      expect(
        saved.history.filter((h: any) => h.kind === "contact"),
      ).toHaveLength(1);
      expect(
        (
          await api("/" + f.id + "/edit", {
            ...f.body,
            requestId: randomUUID(),
            expectedVersion: 1,
            interest: "stale edit",
          })
        ).status,
      ).toBe(409);
      expect((await ok("/" + f.id)).interest).toBe(f.body.interest);
      await ok("/" + f.id + "/actions", {
        kind: "close",
        requestId: randomUUID(),
        expectedVersion: 2,
        outcome: "won",
        notes: "Concretó la cena",
        resultLink: null,
      });
      expect((await ok("/?view=closed")).counts.won).toBe(initialWon + 1);
      expect((await ok("/" + f.id)).history[0].kind).toBe("close");
      await ok("/" + f.id + "/actions", {
        kind: "reopen",
        requestId: randomUUID(),
        expectedVersion: 3,
        notes: "Nueva consulta",
      });
      expect((await ok("/?view=unscheduled")).counts.won).toBe(initialWon);
    });
    it("respects the existing guest marketing exclusion and propagates explicit requests across matching free contacts", async () => {
      await pool.query(
        "INSERT INTO hospitality_marketing_exclusions(guest_id,blocked,reason,updated_by) VALUES($1,true,'Pedido previo',$2)",
        [guest, uid("admin")],
      );
      const f = await create({
        source: { type: "guest", id: guest },
        email: "persona@example.test",
      });
      expect((await ok("/" + f.id)).noContact).toBe(true);
      expect(
        (
          await api("/" + f.id + "/actions", {
            kind: "contact",
            requestId: randomUUID(),
            expectedVersion: 1,
            channel: "email",
            notes: "No debería registrarse",
          })
        ).status,
      ).toBe(409);
      await ok("/" + f.id + "/actions", {
        kind: "preference",
        requestId: randomUUID(),
        expectedVersion: 1,
        blocked: true,
        notes: "Pidió no recibir contactos",
      });
      const other = await create({
        name: "Consulta relacionada",
        phone: "(11)55551234",
        email: "",
      });
      expect((await ok("/" + other.id)).noContact).toBe(true);
      await ok("/" + f.id + "/actions", {
        kind: "preference",
        requestId: randomUUID(),
        expectedVersion: 2,
        blocked: false,
        notes: "Solicitó volver a recibir información",
      });
      expect((await ok("/" + f.id)).noContact).toBe(false);
      expect(
        (
          await pool.query(
            "SELECT blocked FROM hospitality_marketing_exclusions WHERE guest_id=$1",
            [guest],
          )
        ).rows[0].blocked,
      ).toBe(false);
    });
    it("keeps existing phone exclusions and preserves no-contact when a consultation is relinked or its contact changes", async () => {
      await pool.query(
        "INSERT INTO hospitality_marketing_exclusions(guest_id,blocked,reason,updated_by) VALUES($1,true,'Pedido anterior',$2)",
        [guest, uid("admin")],
      );
      const f = await create({ phone: "(11)5555-1234", email: "" });
      expect((await ok("/" + f.id)).noContact).toBe(true);
      await ok("/" + f.id + "/edit", {
        ...f.body,
        requestId: randomUUID(),
        expectedVersion: 1,
        phone: "1199990000",
      });
      expect((await ok("/" + f.id)).noContact).toBe(true);
      expect(
        (await ok("/preview", input({ phone: "1199990000" }))).noContact,
      ).toBe(true);
      await pool.query(
        "DELETE FROM hospitality_marketing_exclusions WHERE guest_id=$1",
        [guest],
      );
      const linked = await create({
        source: { type: "guest", id: guest },
        phone: "1199990000",
      });
      expect((await ok("/" + linked.id)).noContact).toBe(true);
      expect(
        (
          await pool.query(
            "SELECT blocked FROM hospitality_marketing_exclusions WHERE guest_id=$1",
            [guest],
          )
        ).rows[0].blocked,
      ).toBe(true);
    });
    it("separates agenda buckets using hotel date and supports searches without dropping history", async () => {
      const today = (await import("../db-storage")).getArgentinaToday();
      await create({ nextOn: today, name: "Hoy" });
      await create({ nextOn: "2020-01-01", name: "Vencido" });
      await create({ nextOn: "2099-01-01", name: "Futuro" });
      await create({ name: "Sin fecha" });
      expect((await ok("/?view=today")).items.map((x: any) => x.name)).toEqual([
        "Hoy",
      ]);
      expect(
        (await ok("/?view=overdue")).items.map((x: any) => x.name),
      ).toEqual(["Vencido"]);
      expect(
        (await ok("/?view=upcoming")).items.map((x: any) => x.name),
      ).toEqual(["Futuro"]);
      expect(
        (await ok("/?view=unscheduled&q=Sin")).items.map((x: any) => x.name),
      ).toEqual(["Sin fecha"]);
    });
    it("serializes simultaneous edits and rolls back invalid owner or nonexistent source", async () => {
      const f = await create();
      const a = {
          ...f.body,
          requestId: randomUUID(),
          expectedVersion: 1,
          interest: "Cambio A",
        },
        b = { ...a, requestId: randomUUID(), interest: "Cambio B" };
      const replies = await Promise.all([
        api("/" + f.id + "/edit", a),
        api("/" + f.id + "/edit", b),
      ]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
      const saved = await ok("/" + f.id);
      expect(saved.version).toBe(2);
      expect(saved.history).toHaveLength(2);
      expect((await api("/", input({ ownerId: uid("create") }))).status).toBe(
        400,
      );
      expect(
        (await api("/", input({ source: { type: "quote", id: "missing" } })))
          .status,
      ).toBe(400);
    });
  },
);
