import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { NEWS, areaPermission, NEWS_DEFAULTS } from "@shared/internalNews";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const prefix = "news-" + randomUUID(),
  id = (s: string) => prefix + "-" + s,
  role = (s: string) => "custom_" + id(s);
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  today: string,
  finance: any;
const users = ["rec", "rest", "reader", "editor", "multi", "history", "admin"];
async function api(path: string, who = "rec", method = "GET", body?: any) {
  return fetch(base + "/api/internal-news" + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(who ? { "x-fixture": who } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function json(path: string, who = "rec") {
  const r = await api(path, who);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
async function create(input: any = {}, who = "rec") {
  const body = {
    requestId: randomUUID(),
    text: "Aviso de prueba",
    type: "notice",
    areas: ["reception"],
    startsOn: today,
    endsOn: today,
    dateMode: "fixed",
    reservationId: null,
    roomId: null,
    ...input,
  };
  const r = await api("/items", who, "POST", body);
  expect(r.status, await r.clone().text()).toBe(201);
  return { ...(await r.json()), body };
}
async function detail(x: any, who = "rec") {
  return (await json("/items/general/" + x.id, who)).item;
}
async function action(item: any, action: string, who = "rec") {
  return api(`/items/${item.kind}/${item.id}/action`, who, "POST", {
    action,
    expectedFingerprint: item.fingerprint,
  });
}
async function counts() {
  return (
    await pool.query(
      "SELECT 'payments' AS name,count(*)::int AS n FROM payments UNION ALL SELECT 'group_payments',count(*)::int FROM group_payments UNION ALL SELECT 'cash_shifts',count(*)::int FROM cash_shifts UNION ALL SELECT 'cash_movements',count(*)::int FROM cash_movements ORDER BY name",
    )
  ).rows;
}
describe.skipIf(!enabled)(
  "Novedades internas: permisos por área, calendario y fuentes canónicas",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !/test/.test(u.pathname)
      )
        throw Error("Disposable local database required");
      ({ pool } = await import("../db"));
      await (
        await import("../receptionHandoverSchema")
      ).ensureReceptionHandoverSchema();
      await (
        await import("../receptionHandoverSchema")
      ).ensureReceptionHandoverSchema();
      today = (await import("../db-storage")).getArgentinaToday();
      for (const who of users) {
        const perms = [
          NEWS.view,
          ...(who === "reader" ? [] : [NEWS.operate]),
          ...(who === "editor" ? [NEWS.edit] : []),
          areaPermission(who === "rest" ? "restaurant" : "reception"),
          ...(who === "multi" ? [areaPermission("restaurant")] : []),
          ...(who === "admin" ? Object.keys(NEWS_DEFAULTS) : []),
        ];
        for (const key of perms)
          await pool.query(
            "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2) ON CONFLICT DO NOTHING",
            [role(who), key],
          );
        if (who === "admin" || who === "history")
          for (const key of [
            "sidebar:/reservations",
            "sidebar:/check-in",
            "sidebar:/hospitality",
            "api:hospitality:handover",
            "api:hospitality:campaigns",
          ])
            await pool.query(
              "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2) ON CONFLICT DO NOTHING",
              [role(who), key],
            );
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::text,$1::text,'fixture',$2,'fixture@example.invalid',$3,'true',now())",
          [id(who), "Persona " + who, role(who)],
        );
      }
      await (await import("../permissions")).loadRolePermissionsCache();
      await pool.query(
        "INSERT INTO room_types(id,code,name)VALUES($1::text,$1::text,'Prueba')",
        [id("type")],
      );
      await pool.query(
        "INSERT INTO rooms(id,room_number,room_type_id,floor,status,is_active,is_virtual)VALUES($1,'N901',$2,9,'available',true,false)",
        [id("room"), id("type")],
      );
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name)VALUES($1,'Privado','Huésped')",
        [id("guest")],
      );
      await pool.query(
        "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,final_rate_per_night,created_at)VALUES($1::text,$1::text,$2,$3,$4,$5::date,$5::date+2,2,'confirmed',0,0,now())",
        [id("res"), id("guest"), id("type"), id("room"), today],
      );
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const who = req.header("x-fixture");
        req.isAuthenticated = (() => !!who) as any;
        if (who)
          req.user = {
            id: id(who),
            username: who,
            fullName: "Persona " + who,
            role: role(who),
            isActive: "true",
          } as any;
        next();
      });
      app.use((await import("../customRoleAccess")).customRoleAccess);
      (await import("../internalNews")).registerInternalNews(app);
      (await import("../receptionHandover")).registerReceptionHandover(app);
      server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      base = "http://127.0.0.1:" + (server.address() as any).port;
      finance = await counts();
    }, 60000);
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!pool) return;
      await pool.query(
        "DELETE FROM internal_news_metadata WHERE source_id IN(SELECT id FROM reception_handover_notes WHERE created_by=ANY($1)) OR source_id LIKE $2",
        [users.map(id), prefix + "%"],
      );
      await pool.query(
        "DELETE FROM reception_handover_followups WHERE source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM reception_handover_receipts WHERE handover_id IN(SELECT id FROM reception_handovers WHERE created_by=ANY($1))",
        [users.map(id)],
      );
      await pool.query(
        "DELETE FROM reception_handovers WHERE created_by=ANY($1)",
        [users.map(id)],
      );
      await pool.query(
        "DELETE FROM reception_handover_notes WHERE created_by=ANY($1)",
        [users.map(id)],
      );
      await pool.query("DELETE FROM audit_logs WHERE user_id=ANY($1)", [
        users.map(id),
      ]);
      await pool.query(
        "DELETE FROM system_notifications WHERE related_entity_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM stay_notes WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM hospitality_alerts WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM reservations WHERE id=$1", [id("res")]);
      await pool.query("DELETE FROM guests WHERE id=$1", [id("guest")]);
      await pool.query("DELETE FROM rooms WHERE id=$1", [id("room")]);
      await pool.query("DELETE FROM room_types WHERE id=$1", [id("type")]);
      await pool.query("DELETE FROM role_permissions WHERE role LIKE $1", [
        "custom_" + prefix + "%",
      ]);
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [
        users.map(id),
      ]);
    });
    it("permite novedades a un rol sin el resto de Hospitalidad; solo lectura no escribe", async () => {
      expect((await api("/config", "")).status).toBe(401);
      expect(await json("/config")).toMatchObject({
        areas: ["reception"],
        canOperate: true,
        canLinkReservation: false,
      });
      expect(
        (await api("/items", "reader", "POST", { requestId: randomUUID() }))
          .status,
      ).toBe(403);
      const old = await fetch(base + "/api/hospitality/handover/board", {
        headers: { "x-fixture": "rec" },
      });
      expect(old.status).toBe(403);
      expect((await api("/reservations?q=Privado")).status).toBe(403);
    });
    it("comparte un único registro; filtra lista, búsqueda, totales, detalle y acciones por área", async () => {
      const shared = await create({
          text: "Compartida N-SHARED",
          areas: ["reception", "restaurant"],
          type: "task",
        }),
        secret = await create({ text: "Solo recepción N-SECRET" });
      const board = await json("/items?search=N-", "rest");
      expect(board.total).toBe(1);
      expect(board.items.map((i: any) => i.id)).toEqual([shared.id]);
      expect((await api("/items/general/" + secret.id, "rest")).status).toBe(
        404,
      );
      expect(
        (await action(await detail(secret), "resolve", "rest")).status,
      ).toBe(404);
      expect((await api("/items?area=reception", "rest")).status).toBe(403);
      const entry = await detail(shared, "rest");
      expect((await action(entry, "resolve", "rest")).status).toBe(200);
      expect(await detail(shared)).toMatchObject({
        isResolved: true,
        resolvedBy: "Persona rest",
      });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM reception_handover_notes WHERE id=$1",
            [shared.id],
          )
        ).rows[0].n,
      ).toBe(1);
      const hist = await json("/items?view=history&search=N-", "rest");
      expect(hist.items.map((i: any) => i.id)).toEqual([shared.id]);
      const all = await json("/items?search=N-", "multi");
      expect(all.total).toBe(1); // shared task is now history
    });
    it("avisos vencidos se archivan, tareas vencidas siguen pendientes y futuros no llenan hoy", async () => {
      const past = "2020-01-01",
        future = "2090-01-01";
      const notice = await create({
          text: "CAL notice",
          startsOn: past,
          endsOn: past,
        }),
        task = await create({
          text: "CAL task",
          type: "task",
          startsOn: past,
          endsOn: past,
        }),
        next = await create({
          text: "CAL future",
          startsOn: future,
          endsOn: future,
        });
      expect(
        (await json("/items?search=CAL")).items.map((i: any) => i.id),
      ).toEqual([task.id]);
      expect(
        (await json("/items?view=upcoming&search=CAL")).items.map(
          (i: any) => i.id,
        ),
      ).toEqual([next.id]);
      expect(
        (await json("/items?view=history&search=CAL")).items.map(
          (i: any) => i.id,
        ),
      ).toEqual([notice.id]);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM reception_handover_notes WHERE id=ANY($1)",
            [[notice.id, task.id, next.id]],
          )
        ).rows[0].n,
      ).toBe(3);
      expect((await api("/items?day=2026-02-30")).status).toBe(400);
    });
    it("sigue la llegada reprogramada y conserva fecha fija sin exponer identidad a otras áreas", async () => {
      const move = await create(
        {
          text: "MOVE arrival",
          areas: ["reception", "restaurant"],
          reservationId: id("res"),
          dateMode: "arrival",
        },
        "admin",
      );
      const fixed = await create(
        { text: "MOVE fixed", reservationId: id("res") },
        "admin",
      );
      await pool.query(
        "UPDATE reservations SET check_in_date='2090-01-10',check_out_date='2090-01-12' WHERE id=$1",
        [id("res")],
      );
      expect(await detail(move, "rest")).toMatchObject({
        startsOn: "2090-01-10",
        endsOn: "2090-01-10",
        guestName: null,
        reservationId: null,
        reservationCode: null,
        roomNumber: "N901",
      });
      expect((await detail(fixed, "admin")).startsOn).toBe(today);
      expect(
        (await json("/reservation/" + id("res"), "admin")).map(
          (i: any) => i.id,
        ),
      ).toContain(move.id);
      expect((await api("/reservation/" + id("res"), "rest")).status).toBe(403);
      expect(
        (
          await api("/items", "rec", "POST", {
            ...move.body,
            requestId: randomUUID(),
          })
        ).status,
      ).toBe(403);
      await pool.query(
        "UPDATE reservations SET check_in_date=$2::date,check_out_date=$2::date+2 WHERE id=$1",
        [id("res"), today],
      );
    });
    it("no duplica reintentos y rechaza reutilizar una solicitud con contenido diferente", async () => {
      const x = await create({ text: "ONCE" });
      const again = await api("/items", "rec", "POST", x.body);
      expect(await again.json()).toEqual({ id: x.id });
      expect(
        (await api("/items", "rec", "POST", { ...x.body, text: "Otro" }))
          .status,
      ).toBe(409);
      expect(await json("/requests/" + x.body.requestId)).toEqual({ id: x.id });
      expect(await json("/requests/" + x.body.requestId, "rest")).toEqual({
        id: null,
      });
    });
    it("autor y permiso de edición; concurrencia no pisa texto ni reabre por lectura", async () => {
      const x = await create({
          text: "Editar original",
          areas: ["reception", "restaurant"],
          type: "task",
        }),
        r = await detail(x, "rest");
      const change = {
        text: "Corregido",
        type: "task",
        areas: ["reception", "restaurant"],
        startsOn: today,
        endsOn: today,
        dateMode: "fixed",
        reservationId: null,
        roomId: null,
        expectedFingerprint: r.fingerprint,
      };
      expect(r.canEdit).toBe(false);
      expect((await api("/items/" + x.id, "rest", "PUT", change)).status).toBe(
        403,
      );
      expect(
        (await api("/items/" + x.id, "editor", "PUT", change)).status,
      ).toBe(200);
      expect(
        (
          await api("/items/" + x.id, "rec", "PUT", {
            ...change,
            text: "Viejo",
          })
        ).status,
      ).toBe(409);
      let entry = await detail(x);
      expect(entry.isResolved).toBe(false);
      expect((await action(entry, "resolve")).status).toBe(200);
      const done = await detail(x);
      expect((await action(done, "reopen")).status).toBe(200);
      expect((await action(entry, "resolve")).status).toBe(409);
      entry = await detail(x);
      expect((await action(entry, "withdraw")).status).toBe(200);
      expect(
        (await json("/items?view=history&search=Corregido", "rest")).items[0]
          .withdrawn,
      ).toBe(true);
    });
    it("pizarra: una vigente por área, reemplazo conserva versiones, idempotencia y retiro", async () => {
      const put = async (
        text: string,
        expectedId: string | null = null,
        requestId = randomUUID(),
      ) =>
        api("/boards/reception", "rec", "PUT", {
          text,
          endsOn: null,
          expectedId,
          requestId,
        });
      const first = await put("Especial del día");
      expect(first.status).toBe(200);
      const one = await first.json();
      expect(
        (
          await api("/boards/reception", "rest", "PUT", {
            text: "Ajeno",
            expectedId: null,
            endsOn: null,
            requestId: randomUUID(),
          })
        ).status,
      ).toBe(403);
      const requestId = randomUUID(),
        two = await put("Nueva indicación", one.id, requestId);
      expect(two.status).toBe(200);
      const second = await two.json();
      expect(
        await (await put("Nueva indicación", one.id, requestId)).json(),
      ).toEqual(second);
      expect((await put("Pisando", one.id)).status).toBe(409);
      const current = await json("/boards");
      expect(
        current.filter((i: any) => i.areas.includes("reception")),
      ).toHaveLength(1);
      expect(
        (await json("/boards", "rest")).some((i: any) =>
          i.areas.includes("reception"),
        ),
      ).toBe(false);
      expect(
        (await json("/items?view=history&search=Especial")).items.map(
          (i: any) => i.id,
        ),
      ).toContain(one.id);
      expect((await put("", second.id)).status).toBe(200);
      expect(
        (await json("/boards")).filter((i: any) =>
          i.areas.includes("reception"),
        ),
      ).toHaveLength(0);
    });
    it("termina la nota de estadía y su campana originales, sin ledger paralelo", async () => {
      await pool.query(
        "INSERT INTO stay_notes(id,reservation_id,guest_id,category,title,visible_to,recorded_by)VALUES($1,$2,$3,'general','Nota original',ARRAY['restaurant'],'Persona prueba')",
        [id("note"), id("res"), id("guest")],
      );
      await pool.query(
        "INSERT INTO system_notifications(id,type,title,message,target_area,related_entity_type,related_entity_id,priority,status)VALUES($1,'hospitality_alert','Nota','Pedido','restaurant','hospitality_stay_note',$2,'normal','pendiente')",
        [id("bell"), id("note")],
      );
      const entry = (await json("/items/stay_note/" + id("note"), "rest")).item;
      expect((await action(entry, "resolve", "rest")).status).toBe(200);
      expect(
        (
          await pool.query("SELECT is_resolved FROM stay_notes WHERE id=$1", [
            id("note"),
          ])
        ).rows[0].is_resolved,
      ).toBe(true);
      expect(
        (
          await pool.query(
            "SELECT status FROM system_notifications WHERE id=$1",
            [id("bell")],
          )
        ).rows[0].status,
      ).toBe("completado");
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM internal_news_metadata WHERE source_id=$1",
            [id("note")],
          )
        ).rows[0].n,
      ).toBe(0);
    });
    it("muchas novedades actuales no ocultan las tareas antiguas; paginación no duplica filas", async () => {
      for (let n = 0; n < 42; n++) await create({ text: "PAGE actual " + n });
      const previous = await create({
        text: "PAGE pendiente antiguo",
        type: "task",
        startsOn: "2020-01-01",
        endsOn: "2020-01-01",
      });
      const first = await json("/items?search=PAGE"),
        second = await json("/items?search=PAGE&page=2");
      expect(first.total).toBe(43);
      expect(first.maxPages).toBe(2);
      expect(first.items.map((i: any) => i.id)).toContain(previous.id);
      expect(first.items).toHaveLength(41);
      expect(second.items).toHaveLength(2);
      expect(
        new Set([...first.items, ...second.items].map((i: any) => i.id)).size,
      ).toBe(43);
    });
    it("dos ediciones simultáneas de pizarra no se pisan", async () => {
      const make = (text: string) =>
        api("/boards/restaurant", "rest", "PUT", {
          requestId: randomUUID(),
          text,
          endsOn: today,
          expectedId: null,
        });
      const results = await Promise.all([make("Primera"), make("Segunda")]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (await json("/boards", "rest")).filter((b: any) =>
          b.areas.includes("restaurant"),
        ),
      ).toHaveLength(1);
    });
    it("un pase conserva su snapshot pero no revela cambios posteriores dirigidos a otra área", async () => {
      const oldApi = async (path: string, body: any) =>
        fetch(base + "/api/hospitality/handover" + path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-fixture": "admin" },
          body: JSON.stringify(body),
        });
      const make = async () => {
        const r = await oldApi("/general", {
          requestId: randomUUID(),
          title: "Legado original",
          description: "",
          priority: "normal",
          ownerId: null,
          dueOn: today,
        });
        expect(r.status).toBe(201);
        return r.json();
      };
      const [old, companion] = (await Promise.all([make(), make()])).sort(
        (a, b) => a.id.localeCompare(b.id),
      );
      const saved = await oldApi("/passes", {
        requestId: randomUUID(),
        title: "Pase anterior",
        message: "Guardar historia",
        recipientId: null,
        items: [
          { kind: "general", id: old.id },
          { kind: "general", id: companion.id },
        ],
      });
      expect(saved.status).toBe(201);
      const pass = await saved.json();
      const current = await detail(old, "admin");
      const edit = {
        text: "Legado corregido",
        type: "task",
        areas: ["reception"],
        startsOn: today,
        endsOn: today,
        dateMode: "fixed",
        reservationId: null,
        roomId: null,
        expectedFingerprint: current.fingerprint,
      };
      expect((await api("/items/" + old.id, "admin", "PUT", edit)).status).toBe(
        200,
      );
      expect(
        (await action(await detail(old, "admin"), "resolve", "admin")).status,
      ).toBe(200);
      const history = await fetch(
        base + "/api/hospitality/handover/passes/" + pass.id,
        { headers: { "x-fixture": "admin" } },
      );
      expect(history.status).toBe(200);
      const p = await history.json();
      expect(p.items[0].id).toBe(old.id);
      expect(p.items[0].title).toBe("Legado original");
      expect(p.items[0].isResolved).toBe(false);
      expect(p.current[0]).toMatchObject({
        title: "Legado corregido",
        isResolved: true,
      });
      const moved = await detail(old, "admin");
      expect(
        (
          await api("/items/" + old.id, "admin", "PUT", {
            ...edit,
            text: "Comunicación posterior privada de Restaurant",
            areas: ["restaurant"],
            expectedFingerprint: moved.fingerprint,
          })
        ).status,
      ).toBe(200);
      const restricted = await fetch(
        base + "/api/hospitality/handover/passes/" + pass.id,
        { headers: { "x-fixture": "history" } },
      );
      expect(restricted.status).toBe(200);
      const h = await restricted.json();
      expect(h.items[0].title).toBe("Legado original");
      expect(h.current[0]).toBeNull();
      expect(h.current[1].id).toBe(companion.id);
      expect((await api("/items/general/" + old.id, "history")).status).toBe(
        404,
      );
    });
    it("una auditoría fallida revierte nota y metadatos juntos; no toca Caja ni pagos", async () => {
      await pool.query(
        `CREATE FUNCTION "${id("reject")}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module='internal_news' AND NEW.description='Novedad interna creada' THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$`,
      );
      await pool.query(
        `CREATE TRIGGER "${id("trigger")}" BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION "${id("reject")}"()`,
      );
      const requestId = randomUUID();
      try {
        expect(
          (
            await api("/items", "rec", "POST", {
              requestId,
              text: "Rollback",
              type: "notice",
              areas: ["reception"],
              startsOn: today,
              endsOn: today,
            })
          ).status,
        ).toBe(500);
      } finally {
        await pool.query(`DROP TRIGGER "${id("trigger")}" ON audit_logs`);
        await pool.query(`DROP FUNCTION "${id("reject")}"()`);
      }
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM reception_handover_notes WHERE request_id=$1",
            [requestId],
          )
        ).rows[0].n,
      ).toBe(0);
      expect(await counts()).toEqual(finance);
    });
    it("counts the same active sources as the full board, without exposing another area's totals", async () => {
      for (const who of ["rec", "rest", "multi"]) {
        const summary = await json("/summary", who);
        const feed = await json("/items?view=today", who);
        expect(summary.today + summary.previous).toBe(feed.total);
      }
      expect((await api("/summary?area=reception", "rest")).status).toBe(403);
      expect((await api("/summary", "")).status).toBe(401);
      expect(await counts()).toEqual(finance);
    });
  },
);
