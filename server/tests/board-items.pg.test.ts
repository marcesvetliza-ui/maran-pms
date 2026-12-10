import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { NEWS, areaPermission } from "@shared/internalNews";
import { BOARD_ROOT } from "@shared/boardItems";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const prefix = "board-" + randomUUID(),
  uid = (who: string) => prefix + "-" + who,
  role = (who: string) => "custom_" + uid(who),
  users = ["rec", "colleague", "rest", "reader"];
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  today: string;
async function api(path: string, method = "GET", body?: any, who = "rec") {
  return fetch(base + BOARD_ROOT + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(who ? { "x-fixture": who } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function ok(path: string, method = "GET", body?: any, who = "rec") {
  const r = await api(path, method, body, who);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const form = (extra: any = {}) => ({
  requestId: randomUUID(),
  text: "Indicación de prueba",
  note: "Nota conservada",
  dateMode: "none",
  startsOn: null,
  endsOn: null,
  ...extra,
});
async function create(extra: any = {}, area = "reception") {
  const body = form(extra),
    result = await ok(
      "/" + area,
      "POST",
      body,
      area === "restaurant" ? "rest" : "rec",
    );
  return { ...result, body };
}
async function get(id: string, area = "reception") {
  return (
    await ok(
      "/" + area + "/" + id,
      "GET",
      undefined,
      area === "restaurant" ? "rest" : "rec",
    )
  ).item;
}
async function row(id: string) {
  return (
    await pool.query(
      "SELECT to_jsonb(t) AS data FROM internal_board_items t WHERE id=$1",
      [id],
    )
  ).rows[0].data;
}
async function sources() {
  return (
    await pool.query(
      `SELECT jsonb_build_object('notes',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM reception_handover_notes t),'metadata',(SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY source_type,source_id),'')) FROM internal_news_metadata t),'bells',(SELECT count(*) FROM system_notifications),'cash',(SELECT count(*) FROM cash_movements),'payments',(SELECT count(*) FROM payments),'reservations',(SELECT count(*) FROM reservations),'quotes',(SELECT count(*) FROM presupuestos)) AS data`,
    )
  ).rows[0].data;
}
describe.skipIf(!enabled)(
  "Pizarra: indicaciones independientes sin modificar las novedades",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !u.pathname.includes("test")
      )
        throw Error("Disposable local test database required");
      ({ pool } = await import("../db"));
      await (
        await import("../receptionHandoverSchema")
      ).ensureReceptionHandoverSchema();
      await (await import("../board/schema")).ensureBoardItemsSchema();
      today = (await import("../db-storage")).getArgentinaToday();
      for (const who of users) {
        for (const key of [
          NEWS.view,
          ...(who === "reader" ? [] : [NEWS.operate]),
          areaPermission(who === "rest" ? "restaurant" : "reception"),
        ])
          await pool.query(
            "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2)ON CONFLICT DO NOTHING",
            [role(who), key],
          );
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::varchar,$1::varchar,'fixture',$2,'board@example.invalid',$3,'true',now())",
          [uid(who), "Persona " + who, role(who)],
        );
      }
      await (await import("../permissions")).loadRolePermissionsCache();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const who = req.get("x-fixture");
        req.isAuthenticated = (() => !!who) as any;
        if (who)
          req.user = {
            id: uid(who),
            username: who,
            fullName: "Persona " + who,
            role: role(who),
            isActive: "true",
          } as any;
        next();
      });
      app.use((await import("../customRoleAccess")).customRoleAccess);
      (await import("../internalNews")).registerInternalNews(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base = "http://127.0.0.1:" + (server.address() as any).port;
    }, 60000);
    afterAll(async () => {
      if (server) {
        server.closeAllConnections();
        await new Promise<void>((r) => server.close(() => r()));
      }
      if (!pool) return;
      await pool.query(
        "DELETE FROM internal_board_operations WHERE actor_id=ANY($1)",
        [users.map(uid)],
      );
      await pool.query(
        "DELETE FROM internal_board_items WHERE created_by=ANY($1) OR legacy_source_id LIKE $2",
        [users.map(uid), prefix + "%"],
      );
      await pool.query(
        "UPDATE internal_board_imports SET legacy_source_id=NULL WHERE legacy_source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM internal_news_metadata WHERE source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM reception_handover_notes WHERE id LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM audit_logs WHERE user_id=ANY($1)", [
        users.map(uid),
      ]);
      await pool.query("DELETE FROM role_permissions WHERE role LIKE $1", [
        "custom_" + prefix + "%",
      ]);
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [
        users.map(uid),
      ]);
    });
    it("exige autenticación, área autorizada y operación incluso para los clientes anteriores", async () => {
      expect((await api("", "GET", undefined, "")).status).toBe(401);
      expect((await api("/reception", "POST", form(), "reader")).status).toBe(
        403,
      );
      expect(
        (await api("/restaurant/history", "GET", undefined, "rec")).status,
      ).toBe(403);
      expect((await api("/reception", "POST", form(), "rest")).status).toBe(
        403,
      );
      const r = await fetch(base + "/api/internal-news/boards/reception", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-fixture": "rec" },
        body: JSON.stringify({
          requestId: randomUUID(),
          text: "No debe reemplazar la pizarra",
          endsOn: null,
          expectedId: null,
        }),
      });
      expect(r.status).toBe(409);
    });
    it("guarda y edita cada punto con fecha propia sin tocar otro punto ni las fuentes existentes", async () => {
      const before = await sources(),
        a = await create(),
        b = await create({
          text: "Solo por el día",
          dateMode: "day",
          startsOn: today,
          endsOn: today,
        }),
        unchanged = await row(b.id);
      const first = await get(a.id);
      await ok("/reception/" + a.id, "PUT", {
        ...a.body,
        requestId: randomUUID(),
        expectedVersion: first.version,
        text: "Editada individualmente",
        dateMode: "range",
        startsOn: today,
        endsOn: "2090-01-01",
      });
      expect(await row(b.id)).toEqual(unchanged);
      expect(await get(a.id)).toMatchObject({
        text: "Editada individualmente",
        note: "Nota conservada",
        startsOn: today,
        endsOn: "2090-01-01",
        version: 2,
      });
      expect(await sources()).toEqual(before);
    });
    it("separa vigentes, próximas y vencidas, respetando los extremos inclusivos", async () => {
      const now = await create({
          dateMode: "day",
          startsOn: today,
          endsOn: today,
        }),
        later = await create({
          dateMode: "range",
          startsOn: "2090-01-01",
          endsOn: "2090-01-03",
        }),
        old = await create({
          dateMode: "day",
          startsOn: "2020-01-01",
          endsOn: "2020-01-01",
        });
      const items = await ok("");
      expect(items.map((i: any) => i.id)).toEqual(
        expect.arrayContaining([now.id, later.id]),
      );
      expect(items.map((i: any) => i.id)).not.toContain(old.id);
      expect(
        (await ok("/reception/history")).items.map((i: any) => i.id),
      ).toContain(old.id);
    });
    it("finaliza y reabre un punto sin cambiar otro ni duplicar una acción al reintentar", async () => {
      const before = await sources(),
        a = await create(),
        b = await create(),
        untouched = await row(b.id),
        body = {
          requestId: randomUUID(),
          expectedVersion: 1,
          action: "complete",
        };
      await ok("/reception/" + a.id + "/action", "POST", body);
      await ok("/reception/" + a.id + "/action", "POST", body);
      expect(await get(a.id)).toMatchObject({
        isCompleted: true,
        completedBy: "Persona rec",
        version: 2,
      });
      expect(await row(b.id)).toEqual(untouched);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND description='Indicación de pizarra finalizada'",
            [a.id],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (await ok("/reception/history")).items.map((i: any) => i.id),
      ).toContain(a.id);
      expect((await ok("")).map((i: any) => i.id)).not.toContain(a.id);
      await ok("/reception/" + a.id + "/action", "POST", {
        requestId: randomUUID(),
        expectedVersion: 2,
        action: "reopen",
      });
      expect(await get(a.id)).toMatchObject({
        isCompleted: false,
        completedAt: null,
        version: 3,
      });
      expect(await sources()).toEqual(before);
    });
    it("conserva permisos compartidos del área sin ampliar acceso a otras áreas", async () => {
      const a = await create(),
        foreign = await create({}, "restaurant");
      await ok(
        "/reception/" + a.id,
        "PUT",
        {
          ...a.body,
          requestId: randomUUID(),
          expectedVersion: 1,
          text: "Corregida por el equipo",
        },
        "colleague",
      );
      expect((await api("/reception/" + foreign.id)).status).toBe(404);
      expect((await api("/restaurant/" + foreign.id)).status).toBe(403);
      expect(
        (await ok("", "GET", undefined, "reader")).find(
          (i: any) => i.id === a.id,
        ),
      ).toMatchObject({ canEdit: false, canComplete: false });
    });
    it("deduplica creaciones concurrentes y rechaza reutilizar la intención con otro texto o actor", async () => {
      const body = form(),
        responses = await Promise.all([
          api("/reception", "POST", body),
          api("/reception", "POST", body),
        ]);
      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      const [a, b] = await Promise.all(responses.map((r) => r.json()));
      expect(a.id).toBe(b.id);
      expect(
        (await api("/reception", "POST", { ...body, text: "Diferente" }))
          .status,
      ).toBe(409);
      expect((await api("/reception", "POST", body, "colleague")).status).toBe(
        409,
      );
      expect(await ok("/operations/" + body.requestId)).toEqual({ id: a.id });
      expect(
        await ok(
          "/operations/" + body.requestId,
          "GET",
          undefined,
          "colleague",
        ),
      ).toEqual({ id: null });
    });
    it("rechaza dos ediciones sobre la misma versión pero permite editar puntos diferentes en paralelo", async () => {
      const a = await create(),
        b = await create(),
        edit = (item: any, text: string) => ({
          ...item.body,
          requestId: randomUUID(),
          expectedVersion: 1,
          text,
        });
      const collision = await Promise.all([
        api("/reception/" + a.id, "PUT", edit(a, "Primera")),
        api("/reception/" + a.id, "PUT", edit(a, "Segunda")),
      ]);
      expect(collision.map((r) => r.status).sort()).toEqual([200, 409]);
      const results = await Promise.all([
        api("/reception/" + a.id, "PUT", {
          ...edit(a, "Última"),
          expectedVersion: 2,
        }),
        api("/reception/" + b.id, "PUT", edit(b, "Otro punto")),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
    });
    it("una falla de auditoría revierte texto y operación y permite reintentar el mismo envío", async () => {
      const a = await create(),
        before = await row(a.id),
        body = {
          ...a.body,
          requestId: randomUUID(),
          expectedVersion: 1,
          text: "Debe ser atómico",
        };
      const fn = "board_fail_" + randomUUID().replaceAll("-", "");
      await pool.query(
        "CREATE FUNCTION " +
          fn +
          "() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.user_id='" +
          uid("rec") +
          "' AND NEW.entity_type='board_item' THEN RAISE EXCEPTION 'synthetic board audit failure'; END IF; RETURN NEW; END$$",
      );
      await pool.query(
        "CREATE TRIGGER " +
          fn +
          " BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION " +
          fn +
          "()",
      );
      try {
        expect((await api("/reception/" + a.id, "PUT", body)).status).toBe(500);
        expect(await row(a.id)).toEqual(before);
        expect(await ok("/operations/" + body.requestId)).toEqual({ id: null });
      } finally {
        await pool.query("DROP TRIGGER " + fn + " ON audit_logs");
        await pool.query("DROP FUNCTION " + fn + "()");
      }
      await ok("/reception/" + a.id, "PUT", body);
      expect(await get(a.id)).toMatchObject({ text: body.text, version: 2 });
    });
    it("importa una sola vez el texto anterior completo y sus fechas sin reescribir el original", async () => {
      const legacy = uid("legacy");
      await pool.query("DELETE FROM internal_board_imports WHERE area=$1", [
        "security",
      ]);
      await pool.query(
        "INSERT INTO reception_handover_notes(id,request_id,payload_hash,title,description,created_by,created_by_name)VALUES($1,$2,'fixture','Pizarra · Seguridad',$3,$4,'Persona rec')",
        [
          legacy,
          randomUUID(),
          "Primera línea\n\nSegunda línea conservada",
          uid("rec"),
        ],
      );
      await pool.query(
        "INSERT INTO internal_news_metadata(source_type,source_id,entry_type,areas,starts_on,ends_on)VALUES('general',$1,'board',ARRAY['security'],'2026-12-09','2026-12-20')",
        [legacy],
      );
      const original = (
        await pool.query(
          "SELECT to_jsonb(n) AS note,to_jsonb(m) AS metadata FROM reception_handover_notes n JOIN internal_news_metadata m ON m.source_id=n.id WHERE n.id=$1",
          [legacy],
        )
      ).rows[0];
      await (await import("../board/schema")).ensureBoardItemsSchema();
      await (await import("../board/schema")).ensureBoardItemsSchema();
      const copies = (
        await pool.query(
          "SELECT * FROM internal_board_items WHERE legacy_source_id=$1",
          [legacy],
        )
      ).rows;
      expect(copies).toHaveLength(1);
      expect(copies[0]).toMatchObject({
        area: "security",
        text: "Primera línea",
        note: "\nSegunda línea conservada",
        date_mode: "range",
      });
      const after = (
        await pool.query(
          "SELECT to_jsonb(n) AS note,to_jsonb(m) AS metadata FROM reception_handover_notes n JOIN internal_news_metadata m ON m.source_id=n.id WHERE n.id=$1",
          [legacy],
        )
      ).rows[0];
      expect(after).toEqual(original);
    });
    it("rechaza fechas inexistentes, rangos invertidos y modos incompatibles sin crear filas", async () => {
      for (const extra of [
        { dateMode: "day", startsOn: "2026-02-30", endsOn: "2026-02-30" },
        { dateMode: "range", startsOn: "2026-12-20", endsOn: "2026-12-10" },
        { dateMode: "none", startsOn: today, endsOn: today },
      ])
        expect((await api("/reception", "POST", form(extra))).status).toBe(400);
    });
  },
);
