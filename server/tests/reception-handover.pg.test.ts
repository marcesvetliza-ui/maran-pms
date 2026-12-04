import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  HANDOVER_PERMISSION,
  handoverItemProgress,
  itemKey,
} from "@shared/receptionHandover";
const connection = process.env.DATABASE_URL;
const enabled =
  !!connection && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const prefix = "handover-" + randomUUID(),
  id = (s: string) => prefix + "-" + s;
let pool: typeof import("../db").pool,
  storage: typeof import("../db-storage").storage,
  server: Server,
  base: string;
let general: any, passId: string, finances: any;
const users = {
  reception: id("user-1"),
  manager: id("user-2"),
  restaurant: id("user-3"),
  custom: id("user-4"),
};
const createdIds: string[] = [];
async function api(
  url: string,
  role = "reception",
  method = "GET",
  body?: unknown,
) {
  return fetch(base + "/api/hospitality/handover" + url, {
    method,
    headers: {
      "content-type": "application/json",
      ...(role ? { "x-fixture-role": role } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function get(url: string, role = "reception") {
  const r = await api(url, role);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
async function financeCounts() {
  const names = ["payments", "group_payments", "cash_shifts", "cash_movements"];
  const tables = (
    await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1)",
      [names],
    )
  ).rows;
  return Promise.all(
    tables.map(async (t) => [
      t.table_name,
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM public."' + t.table_name + '"',
        )
      ).rows[0].n,
    ]),
  );
}
describe.skipIf(!enabled)(
  "Pase de Recepción · fuentes canónicas, recepción explícita e historial",
  () => {
    beforeAll(async () => {
      const u = new URL(connection!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !/test/i.test(u.pathname)
      )
        throw Error("Isolated local test database required");
      ({ pool } = await import("../db"));
      ({ storage } = await import("../db-storage"));
      await (
        await import("../receptionHandoverSchema")
      ).ensureReceptionHandoverSchema();
      await (
        await import("../receptionHandoverSchema")
      ).ensureReceptionHandoverSchema();
      const { loadRolePermissionsCache } = await import("../permissions");
      for (const key of ["sidebar:/hospitality", HANDOVER_PERMISSION])
        await pool.query(
          "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2) ON CONFLICT DO NOTHING",
          [id("custom-role"), key],
        );
      for (const [role, userId] of Object.entries(users))
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::text,$1::text,'synthetic',$2,'synthetic@example.invalid',$3,'true',now())",
          [
            userId,
            "Persona sintética " + role,
            role === "custom" ? id("custom-role") : role,
          ],
        );
      await loadRolePermissionsCache();
      await pool.query(
        "INSERT INTO room_types(id,code,name)VALUES($1::text,$1::text,'Tipo sintético')",
        [id("type")],
      );
      await pool.query(
        "INSERT INTO rooms(id,room_number,room_type_id,floor,status,is_active,is_virtual)VALUES($1,'H901',$2,9,'available',true,false)",
        [id("room"), id("type")],
      );
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name)VALUES($1,'Pat','Ejemplo')",
        [id("guest")],
      );
      const today = (await import("../db-storage")).getArgentinaToday();
      for (const key of ["stay", "old"])
        await pool.query(
          "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,final_rate_per_night,created_at)VALUES($1::text,$1::text,$2,$3,$4,$5::date,$5::date+2,2,$6,0,0,now())",
          [
            id(key),
            id("guest"),
            id("type"),
            id("room"),
            today,
            key === "stay" ? "checked_in" : "checked_out",
          ],
        );
      await pool.query(
        "INSERT INTO hospitality_alerts(id,reservation_id,guest_id,alert_message,target_area,priority)VALUES($1,$2,$3,'Preparar habitación','housekeeping','high')",
        [id("alert"), id("stay"), id("guest")],
      );
      for (const key of ["note", "rollback", "old-note", "automatic"])
        await pool.query(
          "INSERT INTO stay_notes(id,reservation_id,guest_id,category,title,visible_to,recorded_by)VALUES($1,$2,$3,'general',$4,ARRAY['restaurant'],$5)",
          [
            id(key),
            id(key === "old-note" ? "old" : "stay"),
            id("guest"),
            "Nota " + key,
            key === "automatic"
              ? "sistema (check-in automático)"
              : "Persona sintética",
          ],
        );
      for (const [kind, key] of [
        ["hospitality_alert", "alert"],
        ["hospitality_stay_note", "note"],
        ["hospitality_stay_note", "rollback"],
      ])
        await pool.query(
          "INSERT INTO system_notifications(id,type,title,message,target_area,related_entity_type,related_entity_id,priority,status)VALUES($1,'hospitality_alert','Aviso sintético','Pedido','reception',$2,$3,'normal','pendiente')",
          [id("bell-" + key), kind, id(key)],
        );
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: users[role as keyof typeof users],
            username: role,
            fullName: "Persona sintética " + role,
            role: role === "custom" ? id("custom-role") : role,
            isActive: "true",
          } as any;
        next();
      });
      (await import("../receptionHandover")).registerReceptionHandover(app);
      server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      base = "http://127.0.0.1:" + (server.address() as any).port;
      finances = await financeCounts();
    }, 60000);
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!pool) return;
      const actorIds = Object.values(users);
      await pool.query(
        "DELETE FROM reception_handover_receipts WHERE handover_id IN(SELECT id FROM reception_handovers WHERE created_by=ANY($1))",
        [actorIds],
      );
      await pool.query(
        "DELETE FROM reception_handovers WHERE created_by=ANY($1)",
        [actorIds],
      );
      await pool.query(
        "DELETE FROM reception_handover_followups WHERE updated_by=ANY($1) OR source_id LIKE $2",
        [actorIds, prefix + "%"],
      );
      await pool.query(
        "DELETE FROM reception_handover_notes WHERE created_by=ANY($1)",
        [actorIds],
      );
      await pool.query(
        "DELETE FROM audit_logs WHERE module='reception_handover' AND user_id=ANY($1)",
        [actorIds],
      );
      await pool.query("DELETE FROM system_notifications WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query(
        "DELETE FROM hospitality_alerts WHERE reservation_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM stay_notes WHERE reservation_id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM reservations WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM guests WHERE id=$1", [id("guest")]);
      await pool.query("DELETE FROM rooms WHERE id=$1", [id("room")]);
      await pool.query("DELETE FROM room_types WHERE id=$1", [id("type")]);
      await pool.query("DELETE FROM role_permissions WHERE role=$1", [
        id("custom-role"),
      ]);
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [actorIds]);
      await pool.end();
    });
    it("exige sesión y permiso, y permite un rol personalizado habilitado sin listas de roles en la ruta", async () => {
      expect((await api("/board", "")).status).toBe(401);
      expect((await api("/board", "restaurant")).status).toBe(403);
      expect((await api("/board", "custom")).status).toBe(200);
      const roster = await get("/users");
      expect(roster.some((u: any) => u.id === users.reception)).toBe(true);
      expect(roster.some((u: any) => u.id === users.restaurant)).toBe(false);
    });
    it("consulta sin resolver, sin crear copias de pedidos ni movimientos financieros y permite buscar estadías anteriores", async () => {
      const board = await get("/board?search=Nota");
      expect(board.items.some((i: any) => i.id === id("note"))).toBe(true);
      expect(board.items.some((i: any) => i.id === id("old-note"))).toBe(false);
      expect(board.items.some((i: any) => i.id === id("automatic"))).toBe(
        false,
      );
      const all = await get("/board?includeInactive=true&search=Nota");
      expect(all.items.some((i: any) => i.id === id("old-note"))).toBe(true);
      expect(
        (
          await pool.query("SELECT is_resolved FROM stay_notes WHERE id=$1", [
            id("note"),
          ])
        ).rows[0].is_resolved,
      ).toBe(false);
      expect(await financeCounts()).toEqual(finances);
    });
    it("crea un pendiente general sin reserva y deduplica dos envíos simultáneos o una respuesta perdida", async () => {
      const input = {
        requestId: randomUUID(),
        title: "Revisar llaves generales",
        description: "Sin reserva asociada",
        priority: "high",
        ownerId: users.manager,
        dueOn: "2020-01-01",
      };
      const results = await Promise.all([
        api("/general", "reception", "POST", input),
        api("/general", "manager", "POST", input),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      const a = await results[0].json(),
        b = await results[1].json();
      expect(a.id).toBe(b.id);
      general = a;
      createdIds.push(a.id);
      expect(a.reservationId).toBeNull();
      expect(a.followup.ownerId).toBe(users.manager);
      expect(a.followup.dueOn).toBe("2020-01-01");
      expect(
        (
          await api("/general", "reception", "POST", {
            ...input,
            title: "Otra cosa con la misma referencia",
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM audit_logs WHERE module='reception_handover' AND entity_type='general' AND entity_id=$1 AND action='create'",
            [a.id],
          )
        ).rows[0].count,
      ).toBe("1");
    });
    it("asigna seguimiento sin modificar el estado de la nota y detecta ediciones simultáneas", async () => {
      const path = `/items/stay_note/${id("note")}/followup`,
        input = {
          ownerId: users.manager,
          dueOn: "2026-11-01",
          expectedVersion: 0,
        };
      expect((await api(path, "reception", "PUT", input)).status).toBe(200);
      expect((await api(path, "manager", "PUT", input)).status).toBe(200);
      const results = await Promise.all([
        api(path, "reception", "PUT", {
          ...input,
          ownerId: users.reception,
          expectedVersion: 1,
        }),
        api(path, "manager", "PUT", {
          ...input,
          dueOn: "2026-11-02",
          expectedVersion: 1,
        }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (
          await pool.query("SELECT is_resolved FROM stay_notes WHERE id=$1", [
            id("note"),
          ])
        ).rows[0].is_resolved,
      ).toBe(false);
    });
    it("guarda un pase con referencias a las fuentes originales y leerlo no equivale a recibir ni resolver", async () => {
      const input = {
        requestId: randomUUID(),
        title: "Noche a mañana",
        message: "Queda un seguimiento pendiente",
        recipientId: users.manager,
        items: [
          { kind: "alert", id: id("alert") },
          { kind: "stay_note", id: id("note") },
          { kind: "general", id: general.id },
        ],
      };
      const r = await api("/passes", "reception", "POST", input);
      expect(r.status, await r.clone().text()).toBe(201);
      passId = (await r.json()).id;
      const retry = await api("/passes", "manager", "POST", input);
      expect((await retry.json()).id).toBe(passId);
      const detail = await get("/passes/" + passId);
      expect(detail.items).toHaveLength(3);
      expect(detail.receipts).toEqual([]);
      expect(detail.current.every((i: any) => !i.isResolved)).toBe(true);
      detail.items.forEach((i: any, index: number) =>
        expect(handoverItemProgress(i, detail.current[index])).toBe(
          "Pendiente",
        ),
      );
      expect(
        (
          await pool.query(
            "SELECT is_read FROM system_notifications WHERE id=$1",
            [id("bell-note")],
          )
        ).rows[0].is_read,
      ).toBe(false);
    });
    it("recibir registra a cada persona una sola vez sin resolver pendientes, incluso si nadie recibió un pase anterior", async () => {
      expect(
        (
          await api(`/passes/${passId}/receive`, "manager", "POST", {
            message: "Recibido con una tarea pendiente",
          })
        ).status,
      ).toBe(204);
      expect(
        (
          await api(`/passes/${passId}/receive`, "manager", "POST", {
            message: "Reintento",
          })
        ).status,
      ).toBe(204);
      expect(
        (await api(`/passes/${passId}/receive`, "reception", "POST", {}))
          .status,
      ).toBe(204);
      const detail = await get("/passes/" + passId);
      expect(detail.receipts).toHaveLength(2);
      expect(
        detail.receipts.find((r: any) => r.id === users.manager).message,
      ).toBe("Recibido con una tarea pendiente");
      expect(detail.current.every((i: any) => !i.isResolved)).toBe(true);
      expect(
        (
          await api("/passes", "reception", "POST", {
            requestId: randomUUID(),
            title: "Otro pase sin pendientes",
            message: "",
            recipientId: null,
            items: [],
          })
        ).status,
      ).toBe(201);
    });
    it("resolver actualiza el origen y su aviso existente, y la copia histórica del pase sigue intacta", async () => {
      const before = await get("/passes/" + passId),
        note = before.current.find((i: any) => i.kind === "stay_note");
      const body = {
        action: "resolve",
        expectedFingerprint: note.sourceFingerprint,
        note: "Resuelto desde Recepción",
      };
      expect(
        (
          await api(
            `/items/stay_note/${note.id}/action`,
            "manager",
            "POST",
            body,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await api(
            `/items/stay_note/${note.id}/action`,
            "manager",
            "POST",
            body,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await pool.query(
            "SELECT is_resolved,resolved_by FROM stay_notes WHERE id=$1",
            [note.id],
          )
        ).rows[0],
      ).toMatchObject({
        is_resolved: true,
        resolved_by: "Persona sintética manager",
      });
      expect(
        (
          await pool.query(
            "SELECT status,is_read FROM system_notifications WHERE id=$1",
            [id("bell-note")],
          )
        ).rows[0],
      ).toMatchObject({ status: "completado", is_read: true });
      const detail = await get("/passes/" + passId),
        index = detail.items.findIndex((i: any) => i.kind === "stay_note");
      expect(detail.items[index].isResolved).toBe(false);
      expect(
        handoverItemProgress(detail.items[index], detail.current[index]),
      ).toBe("Resuelto");
      const alert = detail.current.find((i: any) => i.kind === "alert");
      expect(
        (
          await api(`/items/alert/${alert.id}/action`, "manager", "POST", {
            action: "resolve",
            expectedFingerprint: alert.sourceFingerprint,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await pool.query(
            "SELECT status FROM hospitality_alerts WHERE id=$1",
            [alert.id],
          )
        ).rows[0].status,
      ).toBe("completed");
    });
    it("las correcciones y reaperturas conservan el pase anterior y un reintento viejo no vuelve a cerrar un pendiente reabierto", async () => {
      let current = (await get(`/items/general/${general.id}`)).item;
      expect(
        (
          await api(`/general/${general.id}`, "reception", "PUT", {
            title: "Revisar llaves corregido",
            description: "Nuevo detalle",
            priority: "normal",
            expectedFingerprint: current.sourceFingerprint,
          })
        ).status,
      ).toBe(200);
      current = (await get(`/items/general/${general.id}`)).item;
      const resolve = {
        action: "resolve",
        expectedFingerprint: current.sourceFingerprint,
      };
      expect(
        (
          await api(
            `/items/general/${general.id}/action`,
            "reception",
            "POST",
            resolve,
          )
        ).status,
      ).toBe(200);
      const closed = (await get(`/items/general/${general.id}`)).item;
      expect(
        (
          await api(`/items/general/${general.id}/action`, "manager", "POST", {
            action: "reopen",
            expectedFingerprint: closed.sourceFingerprint,
            note: "Falta revisar otra llave",
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await api(
            `/items/general/${general.id}/action`,
            "reception",
            "POST",
            resolve,
          )
        ).status,
      ).toBe(409);
      const detail = await get("/passes/" + passId),
        index = detail.items.findIndex((i: any) => i.kind === "general");
      expect(detail.items[index].title).toBe("Revisar llaves generales");
      expect(
        handoverItemProgress(detail.items[index], detail.current[index]),
      ).toBe("Pendiente con cambios");
    });
    it("mantiene en el seguimiento lo entregado aunque termine la estadía y distingue un origen borrado de uno resuelto", async () => {
      const r = await api("/passes", "reception", "POST", {
        requestId: randomUUID(),
        title: "Seguimiento posterior",
        items: [{ kind: "stay_note", id: id("old-note") }],
        recipientId: null,
      });
      expect(r.status).toBe(201);
      expect(
        (await get("/board?search=old-note")).items.some(
          (i: any) => i.id === id("old-note"),
        ),
      ).toBe(true);
      await pool.query("DELETE FROM stay_notes WHERE id=$1", [id("note")]);
      const detail = await get("/passes/" + passId),
        index = detail.items.findIndex((i: any) => i.id === id("note"));
      expect(detail.current[index]).toBeNull();
      expect(handoverItemProgress(detail.items[index], null)).toBe(
        "Origen no disponible",
      );
    });
    it("pagina sin ocultar el total ni duplicar registros entre páginas", async () => {
      for (let n = 0; n < 60; n++)
        await pool.query(
          "INSERT INTO reception_handover_notes(id,request_id,payload_hash,title,created_by,created_by_name)VALUES($1,$2,'synthetic',$3,$4,'Prueba')",
          [
            id("page-" + String(n).padStart(2, "0")),
            randomUUID(),
            id("pagination"),
            users.reception,
          ],
        );
      const a = await get("/board?search=" + id("pagination") + "&page=1"),
        b = await get("/board?search=" + id("pagination") + "&page=2");
      expect(a.total).toBe(60);
      expect(a.items).toHaveLength(50);
      expect(b.items).toHaveLength(10);
      expect(new Set([...a.items, ...b.items].map(itemKey)).size).toBe(60);
    });
    it("revierte una falla de auditoría sin medias resoluciones y mantiene Caja intacta", async () => {
      const source = (await get(`/items/stay_note/${id("rollback")}`)).item;
      const fn = "reject_handover_" + randomUUID().replaceAll("-", "");
      await pool.query(
        `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module='reception_handover' AND NEW.description='Pendiente resuelto' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        expect(
          (
            await api(
              `/items/stay_note/${source.id}/action`,
              "reception",
              "POST",
              {
                action: "resolve",
                expectedFingerprint: source.sourceFingerprint,
              },
            )
          ).status,
        ).toBe(500);
      } finally {
        await pool.query(
          `DROP TRIGGER ${fn} ON audit_logs;DROP FUNCTION ${fn}()`,
        );
      }
      expect(
        (
          await pool.query("SELECT is_resolved FROM stay_notes WHERE id=$1", [
            source.id,
          ])
        ).rows[0].is_resolved,
      ).toBe(false);
      expect(
        (
          await pool.query(
            "SELECT status FROM system_notifications WHERE id=$1",
            [id("bell-rollback")],
          )
        ).rows[0].status,
      ).toBe("pendiente");
      expect(await financeCounts()).toEqual(finances);
    });
  },
  60000,
);
