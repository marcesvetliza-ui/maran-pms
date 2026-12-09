import express from "express";
import http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import {
  MAINTENANCE_VIEW,
  MAINTENANCE_REQUEST_CREATE,
} from "@shared/maintenanceRequests";
import { EQUIPMENT_MANAGE } from "@shared/maintenanceEquipment";

const state = vi.hoisted(() => ({
  keys: new Set<string>(),
  actor: {
    id: "equipment-test",
    role: "custom_equipment",
    username: "Fixture technician",
    fullName: "Fixture technician",
  } as any,
}));
vi.mock("../auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!state.actor) return res.sendStatus(401);
    req.user = state.actor;
    next();
  },
  requirePermission: (key: string) => (_req: any, res: any, next: any) =>
    state.keys.has(key) ? next() : res.sendStatus(403),
}));
vi.mock("../permissions", () => ({
  hasPermission: (_role: string, key: string) => state.keys.has(key),
}));
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
if (enabled) {
  const u = new URL(process.env.DATABASE_URL!);
  if (
    !["127.0.0.1", "localhost"].includes(u.hostname) ||
    !/(^|_)test(_|$)/.test(u.pathname.slice(1))
  )
    throw Error("Equipment tests require a disposable local test database");
}

describe.skipIf(!enabled)(
  "Equipment catalog and order history without financial or room side effects",
  () => {
    let pool: pg.Pool, server: http.Server, url: string, financeBefore: any;
    const suffix = randomUUID(),
      roomId = `equipment-room-${suffix}`,
      typeId = `equipment-type-${suffix}`;
    const equipmentIds: string[] = [],
      orderIds: string[] = [];
    async function api(method: string, path: string, body?: unknown) {
      const response = await fetch(url + path, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        body: response.headers.get("content-type")?.includes("json")
          ? await response.json()
          : null,
      };
    }
    async function finances() {
      return (
        await pool.query(
          `SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM cash_movements) AS cash,(SELECT count(*) FROM account_movements) AS accounts,(SELECT count(*) FROM sales_invoices) AS invoices,(SELECT count(*) FROM maintenance_blocks) AS blocks`,
        )
      ).rows[0];
    }
    async function create(input: any = {}) {
      const response = await api("POST", "/api/maintenance/equipment", {
        name: `Pump ${suffix}`,
        location: "Service room",
        ...input,
      });
      expect(response.status).toBe(201);
      equipmentIds.push(response.body.id);
      return response.body;
    }
    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      await (
        await import("../maintenance/equipmentSchema")
      ).ensureMaintenanceEquipmentSchema();
      await (
        await import("../maintenance/equipmentSchema")
      ).ensureMaintenanceEquipmentSchema();
      await pool.query(
        `INSERT INTO room_types(id,code,name) VALUES($1,$2,'Equipment fixture')`,
        [typeId, `EQ-${suffix}`],
      );
      await pool.query(
        `INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,'test-equipment',$2,1,'available')`,
        [roomId, typeId],
      );
      financeBefore = await finances();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.user = state.actor;
        next();
      });
      app.use("/api", (await import("../customRoleAccess")).customRoleAccess);
      (await import("../routes/maintenance")).registerMaintenanceRoutes(app);
      server = http.createServer(app);
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      url = `http://127.0.0.1:${(server.address() as any).port}`;
    });
    beforeEach(() => {
      state.actor = {
        id: "equipment-test",
        role: "custom_equipment",
        username: "Fixture technician",
        fullName: "Fixture technician",
      };
      state.keys = new Set([
        MAINTENANCE_VIEW,
        MAINTENANCE_REQUEST_CREATE,
        EQUIPMENT_MANAGE,
      ]);
    });
    afterAll(async () => {
      if (pool) {
        expect(await finances()).toEqual(financeBefore);
        expect(
          (await pool.query("SELECT status FROM rooms WHERE id=$1", [roomId]))
            .rows[0].status,
        ).toBe("available");
        await pool.query(
          "DELETE FROM maintenance_equipment_order_requests WHERE equipment_id=ANY($1)",
          [equipmentIds],
        );
        await pool.query(
          "DELETE FROM maintenance_equipment_events WHERE equipment_id=ANY($1)",
          [equipmentIds],
        );
        await pool.query(
          "DELETE FROM maintenance_equipment_orders WHERE equipment_id=ANY($1)",
          [equipmentIds],
        );
        await pool.query("DELETE FROM maintenance_equipment WHERE id=ANY($1)", [
          equipmentIds,
        ]);
        await pool.query("DELETE FROM work_orders WHERE id=ANY($1)", [
          orderIds,
        ]);
        await pool.query("DELETE FROM rooms WHERE id=$1", [roomId]);
        await pool.query("DELETE FROM room_types WHERE id=$1", [typeId]);
        await pool.end();
      }
      if (server) await new Promise<void>((r) => server.close(() => r()));
      await (await import("../db")).pool.end();
    });
    it("requires authentication and distinct view/manage/create capabilities", async () => {
      state.actor = null;
      expect((await api("GET", "/api/maintenance/equipment")).status).toBe(401);
      state.actor = { role: "custom_equipment", username: "Reporter" };
      state.keys.delete(EQUIPMENT_MANAGE);
      expect((await api("GET", "/api/maintenance/equipment")).status).toBe(200);
      expect(
        (
          await api("POST", "/api/maintenance/equipment", {
            name: "Forbidden",
            location: "Hall",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await api("PUT", "/api/maintenance/work-orders/missing/equipment", {
            equipmentId: null,
          })
        ).status,
      ).toBe(403);
      state.keys.add(EQUIPMENT_MANAGE);
      state.keys.delete(MAINTENANCE_VIEW);
      expect((await api("GET", "/api/maintenance/equipment")).status).toBe(403);
    });
    it("validates location, bounded fields, existing rooms and strict extra fields", async () => {
      for (const body of [
        { name: "Pump" },
        { name: "  ", location: "Hall" },
        { name: "Pump", roomId: "missing" },
        { name: "Pump", location: "Hall", actualCost: "1" },
        { name: "Pump", location: "Hall", nameExtra: "x" },
      ])
        expect(
          (await api("POST", "/api/maintenance/equipment", body)).status,
        ).toBe(400);
    });
    it("keeps durable identity and immutable before/after locations; rejects concurrent stale edits", async () => {
      const e = await create({ roomId, location: "Balcony" });
      const edits = await Promise.all(
        ["Roof", "Basement"].map((location) =>
          api("PUT", `/api/maintenance/equipment/${e.id}`, {
            name: e.name,
            location,
            roomId: null,
            status: "repair",
            version: e.version,
          }),
        ),
      );
      expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
      const d = (await api("GET", `/api/maintenance/equipment/${e.id}`)).body;
      expect(d.equipment).toMatchObject({
        id: e.id,
        code: e.code,
        status: "repair",
        version: 2,
        roomId: null,
      });
      expect(d.events.map((r: any) => r.kind)).toEqual(["edited", "created"]);
      expect(d.events[0]).toMatchObject({
        actor: "Fixture technician",
        before: { location: "Balcony", roomNumber: "test-equipment" },
        after: { status: "repair", roomId: null },
      });
      const unchanged = await api("PUT", `/api/maintenance/equipment/${e.id}`, {
        name: e.name,
        location: d.equipment.location,
        status: "repair",
        version: 2,
      });
      expect(unchanged.status).toBe(200);
      expect(
        (await api("GET", `/api/maintenance/equipment/${e.id}`)).body.events,
      ).toHaveLength(2);
    });
    it("creates a pending order once on parallel retry; preserves existing quick requests and no automatic blocking", async () => {
      const e = await create({ roomId, location: "Balcony" }),
        requestId = randomUUID();
      state.keys.delete(MAINTENANCE_REQUEST_CREATE);
      expect(
        (
          await api("POST", `/api/maintenance/equipment/${e.id}/work-orders`, {
            requestId,
            title: "Repair",
          })
        ).status,
      ).toBe(403);
      state.keys.add(MAINTENANCE_REQUEST_CREATE);
      expect(
        (
          await api("POST", `/api/maintenance/equipment/${e.id}/work-orders`, {
            requestId,
            title: "Repair",
            blockRoom: true,
          })
        ).status,
      ).toBe(400);
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          api("POST", `/api/maintenance/equipment/${e.id}/work-orders`, {
            requestId,
            title: "Repair pump",
            description: "Leaking seal",
            priority: "high",
          }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      const id = results[0].body.id;
      orderIds.push(id);
      expect(results[0].body).toMatchObject({
        status: "pending",
        roomId,
        location: "Balcony",
        reportedBy: "Fixture technician",
        assignedToId: null,
        actualCost: null,
      });
      const d = (await api("GET", `/api/maintenance/equipment/${e.id}`)).body;
      expect(d.orders).toHaveLength(1);
      expect(d.events.filter((r: any) => r.kind === "linked")).toHaveLength(1);
      await api("PUT", `/api/maintenance/work-orders/${id}/equipment`, {
        equipmentId: null,
      });
      const retry = await api(
        "POST",
        `/api/maintenance/equipment/${e.id}/work-orders`,
        {
          requestId,
          title: "Repair pump",
          description: "Leaking seal",
          priority: "high",
        },
      );
      expect(retry.body.id).toBe(id);
      expect(
        (
          await api("POST", `/api/maintenance/equipment/${e.id}/work-orders`, {
            requestId,
            title: "Changed title",
          })
        ).status,
      ).toBe(409);
      expect(await finances()).toEqual(financeBefore);
    });
    it("links existing orders without moving them; snapshots later work and survives deletion", async () => {
      const a = await create(),
        b = await create({ name: `Boiler ${suffix}` });
      const { storage } = await import("../db-storage");
      const order = await storage.createWorkOrder({
        orderCode: `OT-${suffix}`,
        title: "Existing repair",
        location: "Original hall",
        reportedAt: new Date(),
        reportedBy: "Reporter",
      });
      orderIds.push(order.id);
      for (let i = 0; i < 3; i++)
        expect(
          (
            await api(
              "PUT",
              `/api/maintenance/work-orders/${order.id}/equipment`,
              { equipmentId: a.id },
            )
          ).status,
        ).toBe(200);
      let d = (await api("GET", `/api/maintenance/equipment/${a.id}`)).body;
      expect(d.orders[0]).toMatchObject({
        id: order.id,
        location: "Original hall",
      });
      expect(d.events.filter((r: any) => r.kind === "linked")).toHaveLength(1);
      state.actor.role = "maintenance";
      const completed = await api(
        "PATCH",
        `/api/maintenance/work-orders/${order.id}`,
        {
          status: "completed",
          completedBy: "Technician",
          notes: "Seal replaced",
          actualCost: "17.50",
        },
      );
      expect(completed.status).toBe(200);
      d = (await api("GET", `/api/maintenance/equipment/${a.id}`)).body;
      expect(d.events[0]).toMatchObject({
        kind: "order_updated",
        actor: "Fixture technician",
        before: { status: "pending" },
        after: {
          status: "completed",
          notes: "Seal replaced",
          actual_cost: 17.5,
        },
      });
      await api("PUT", `/api/maintenance/work-orders/${order.id}/equipment`, {
        equipmentId: b.id,
      });
      expect(
        (await api("GET", `/api/maintenance/equipment/${a.id}`)).body.events[0]
          .kind,
      ).toBe("unlinked");
      expect(
        (await api("GET", `/api/maintenance/equipment/${a.id}`)).body.orders,
      ).toHaveLength(0);
      await storage.deleteWorkOrder(order.id);
      d = (await api("GET", `/api/maintenance/equipment/${b.id}`)).body;
      expect(d.orders).toHaveLength(0);
      expect(d.events[0]).toMatchObject({
        kind: "order_deleted",
        before: { title: "Existing repair", notes: "Seal replaced" },
      });
    });
    it("orders history numerically across a sequence digit boundary", async () => {
      const last = (
        await pool.query(
          `SELECT greatest((SELECT last_value FROM maintenance_equipment_events_id_seq),coalesce(max(id),0))::text AS last FROM maintenance_equipment_events`,
        )
      ).rows[0].last;
      const boundary = 10 ** String(last).length;
      await pool.query(
        "SELECT setval('maintenance_equipment_events_id_seq',$1,true)",
        [boundary - 2],
      );
      const e = await create();
      expect(
        (
          await api("PUT", `/api/maintenance/equipment/${e.id}`, {
            name: e.name,
            location: "Roof",
            status: "repair",
            version: 1,
          })
        ).status,
      ).toBe(200);
      const detail = (await api("GET", `/api/maintenance/equipment/${e.id}`))
        .body;
      expect(detail.events.map((event: any) => event.kind)).toEqual([
        "edited",
        "created",
      ]);
      expect(detail.events.map((event: any) => event.id)).toEqual([
        String(boundary),
        String(boundary - 1),
      ]);
    });
    it("retains retired fiches and history, allows unlink but prevents new work; can reactivate", async () => {
      const e = await create();
      await api("PUT", `/api/maintenance/equipment/${e.id}`, {
        name: e.name,
        location: "Service room",
        status: "retired",
        version: 1,
      });
      expect(
        (
          await api("POST", `/api/maintenance/equipment/${e.id}/work-orders`, {
            requestId: randomUUID(),
            title: "Repair",
          })
        ).status,
      ).toBe(409);
      expect(
        (await api("GET", `/api/maintenance/equipment/${e.id}`)).body.events,
      ).toHaveLength(2);
      expect(
        (
          await api("PUT", `/api/maintenance/equipment/${e.id}`, {
            name: e.name,
            location: "Roof",
            status: "operational",
            version: 2,
          })
        ).status,
      ).toBe(200);
      expect(
        (await api("DELETE", `/api/maintenance/equipment/${e.id}`)).status,
      ).toBe(404);
    });
  },
);
