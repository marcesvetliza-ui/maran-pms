import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  describe,
  it,
  expect,
} from "vitest";
import { HOSPITALITY_GIFTS_PERMISSION as PERMISSION } from "@shared/hospitalityGifts";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const prefix = "gift-test-" + randomUUID(),
  id = (s: string) => prefix + "-" + s;
const today = new Date().toLocaleDateString("en-CA", {
  timeZone: "America/Argentina/Cordoba",
});
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  finance: any;
const roles = [
  "admin",
  "manager",
  "comercial",
  "reception",
  "housekeeping",
  "resp_administracion",
  "custom",
];
const userIds = roles.map(id),
  customRole = "custom_" + id("role");
let existingConfig: string[] = [];
async function api(path: string, body?: any, role = "admin") {
  return fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(role ? { "x-fixture-role": role } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function ok(path: string, body?: any, role = "admin") {
  const r = await api(path, body, role);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const acquire = (overrides: any = {}) => ({
  requestId: randomUUID(),
  present: { name: id("Bombones"), location: "Armario de ejemplo" },
  quantity: 10,
  date: today,
  mode: "receipt",
  totalCost: 2000,
  provenance: "Proveedor de ejemplo",
  reference: "Referencia informativa",
  ...overrides,
});
const person = {
  recipient: "Destinatario de ejemplo sin legajo",
  guestId: null,
  occasion: "anniversary",
  link: null,
  notes: "Detalle de ejemplo",
};
const delivery = (giftId: string, overrides: any = {}) => ({
  requestId: randomUUID(),
  present: { id: giftId },
  quantity: 1,
  date: today,
  ...person,
  deliveredBy: "Persona que entregó",
  ...overrides,
});
async function balance(giftId: string) {
  return (await ok("/catalog")).find((g: any) => g.id === giftId);
}
async function financialState() {
  return (
    await pool.query(`SELECT jsonb_build_object(
 'cash',(SELECT count(*) FROM cash_movements),'payments',(SELECT count(*) FROM payments),
 'groups',(SELECT count(*) FROM group_payments),'purchases',(SELECT count(*) FROM purchase_invoices),
 'invoices',(SELECT count(*) FROM sales_invoices),'entries',(SELECT count(*) FROM accounting_entries),
 'shifts',(SELECT count(*) FROM cash_shifts),'cc',(SELECT count(*) FROM account_movements)) AS data`)
  ).rows[0].data;
}
async function clean() {
  const owned = (
    await pool.query(
      "SELECT inventory_item_id FROM hospitality_gifts WHERE created_by=ANY($1)",
      [userIds],
    )
  ).rows.map((r: any) => r.inventory_item_id);
  const itemIds = [...owned, id("existing-item")];
  await pool.query("DELETE FROM stock_movements WHERE item_id=ANY($1)", [
    itemIds,
  ]);
  await pool.query(
    "DELETE FROM inventory_source_reversals WHERE source_id IN(SELECT id::text FROM hospitality_gift_records WHERE created_by=ANY($1))",
    [userIds],
  );
  await pool.query(
    "DELETE FROM inventory_consumption_jobs WHERE source_type='hospitality_gift_delivery' AND source_id IN(SELECT id::text FROM hospitality_gift_records WHERE created_by=ANY($1))",
    [userIds],
  );
  await pool.query(
    "DELETE FROM hospitality_gift_operations WHERE actor_id=ANY($1)",
    [userIds],
  );
  await pool.query(
    "DELETE FROM hospitality_gift_records WHERE created_by=ANY($1)",
    [userIds],
  );
  await pool.query(
    "DELETE FROM hospitality_gift_plans WHERE created_by=ANY($1)",
    [userIds],
  );
  await pool.query("DELETE FROM hospitality_gifts WHERE created_by=ANY($1)", [
    userIds,
  ]);
  await pool.query("DELETE FROM warehouse_stock WHERE item_id=ANY($1)", [
    itemIds,
  ]);
  await pool.query("DELETE FROM inventory_items WHERE id=ANY($1)", [itemIds]);
  await pool.query("DELETE FROM inventory_warehouses WHERE id=ANY($1)", [
    [id("warehouse"), id("other-warehouse")],
  ]);
  await pool.query("DELETE FROM audit_logs WHERE user_id=ANY($1)", [userIds]);
}
describe.skipIf(!enabled)(
  "Presentes de Hospitalidad · permisos, existencias canónicas y entregas programadas",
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
        await import("../hospitalityGiftsSchema")
      ).ensureHospitalityGiftsSchema();
      await (
        await import("../hospitalityGiftsSchema")
      ).ensureHospitalityGiftsSchema();
      existingConfig = (
        await pool.query(
          "SELECT id FROM inventory_warehouses WHERE id='hospitality-gifts-warehouse' UNION ALL SELECT id FROM item_categories WHERE id IN ('hospitality-gifts-category','hospitality-gifts-group')",
        )
      ).rows.map((r: any) => r.id);
      for (const role of roles)
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at) VALUES($1::text,$1::text,'synthetic',$2,'synthetic@example.invalid',$3,'true',now())",
          [
            id(role),
            "Operador de ejemplo " + role,
            role === "custom" ? customRole : role,
          ],
        );
      for (const role of ["admin", "manager", "comercial", customRole])
        await pool.query(
          "INSERT INTO role_permissions(role,resource_key) VALUES($1,$2)ON CONFLICT DO NOTHING",
          [role, PERMISSION],
        );
      await (await import("../permissions")).loadRolePermissionsCache();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-fixture-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: id(role),
            username: role,
            fullName: "Operador de ejemplo " + role,
            role: role === "custom" ? customRole : role,
            isActive: "true",
          } as any;
        next();
      });
      (await import("../hospitalityGifts")).registerHospitalityGifts(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base =
        "http://127.0.0.1:" +
        (server.address() as any).port +
        "/api/hospitality/presents";
    }, 60000);
    beforeEach(async () => {
      await clean();
      finance = await financialState();
    });
    afterEach(async () => {
      expect(await financialState()).toEqual(finance);
    });
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (!pool) return;
      await clean();
      if (!existingConfig.includes("hospitality-gifts-warehouse"))
        await pool.query(
          "DELETE FROM inventory_warehouses WHERE id='hospitality-gifts-warehouse'",
        );
      for (const key of [
        "hospitality-gifts-category",
        "hospitality-gifts-group",
      ])
        if (!existingConfig.includes(key))
          await pool.query("DELETE FROM item_categories WHERE id=$1", [key]);
      await pool.query("DELETE FROM role_permissions WHERE role=$1", [
        customRole,
      ]);
      await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [userIds]);
      await pool.end();
    });
    it("deniega cada vía de consulta y escritura sin el permiso, incluso con acceso general a Hospitalidad", async () => {
      const paths = [
        "/catalog",
        "/plans",
        "/history",
        "/lookup?type=guest&q=ej",
        "/events/" + randomUUID(),
        "/operations/" + randomUUID(),
      ];
      for (const path of paths) {
        expect((await api(path, undefined, "")).status).toBe(401);
        for (const role of ["reception", "housekeeping", "resp_administracion"])
          expect((await api(path, undefined, role)).status).toBe(403);
      }
      for (const path of [
        "/acquisitions",
        "/plans",
        "/deliveries",
        "/records/" + randomUUID() + "/void",
        "/operations/" + randomUUID() + "/abandon",
      ]) {
        expect((await api(path, {}, "")).status).toBe(401);
        expect((await api(path, {}, "reception")).status).toBe(403);
      }
      for (const role of ["admin", "manager", "comercial", "custom"])
        expect(await ok("/catalog", undefined, role)).toEqual([]);
    });
    it("registra adquisiciones sin crear gastos, acepta costo cero y usa el saldo de Inventario", async () => {
      const r = await ok(
        "/acquisitions",
        acquire({ totalCost: 0, provenance: "Recibido sin costo" }),
      );
      expect(r).toMatchObject({
        kind: "acquisition",
        quantity: "10.000",
        totalCost: "0.00",
        stockStatus: "completed",
      });
      const g = await balance(r.giftId);
      expect(g.stock).toBe("10.000");
      expect(
        (
          await pool.query(
            "SELECT current_stock FROM inventory_items WHERE id=$1",
            [g.inventoryItemId],
          )
        ).rows[0].current_stock,
      ).toBe("10.000");
      await pool.query(
        "UPDATE warehouse_stock SET current_stock=7 WHERE item_id=$1 AND warehouse_id=$2",
        [g.inventoryItemId, g.warehouseId],
      );
      expect((await balance(g.id)).stock).toBe("7.000");
    });
    it("programa para una persona no alojada sin reservar ni descontar existencias y cancela sin mover stock", async () => {
      const a = await ok("/acquisitions", acquire());
      const p = await ok("/plans", {
        ...delivery(a.giftId),
        date: "2099-01-10",
        deliveredBy: undefined,
      });
      expect((await balance(a.giftId)).stock).toBe("10.000");
      expect((await ok("/plans")).total).toBe(1);
      const cancelled = await ok("/plans/" + p.id + "/cancel", {
        requestId: randomUUID(),
        expectedVersion: p.version,
        reason: "Cambió la ocasión",
      });
      expect(cancelled.cancelledAt).toBeTruthy();
      expect((await ok("/plans")).total).toBe(0);
      expect((await balance(a.giftId)).stock).toBe("10.000");
      expect((await ok("/history?kind=plans")).items[0].cancelReason).toBe(
        "Cambió la ocasión",
      );
    });
    it("admite programar antes de conseguir el presente", async () => {
      const p = await ok("/plans", {
        requestId: randomUUID(),
        present: { name: id("Regalo a conseguir") },
        quantity: 2,
        date: "2099-01-10",
        ...person,
      });
      expect((await balance(p.giftId)).stock).toBe("0.000");
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM stock_movements WHERE item_id=(SELECT inventory_item_id FROM hospitality_gifts WHERE id=$1)",
            [p.giftId],
          )
        ).rows[0].count,
      ).toBe("0");
    });
    it("confirma entregas parciales una sola vez y conserva la identidad del operador y de quien entregó", async () => {
      const a = await ok("/acquisitions", acquire()),
        p = await ok("/plans", {
          requestId: randomUUID(),
          present: { id: a.giftId },
          quantity: 3,
          date: "2099-01-10",
          ...person,
        });
      const body = {
        requestId: randomUUID(),
        expectedVersion: 1,
        quantity: 1,
        date: today,
        deliveredBy: "Personal de ejemplo",
      };
      const r = await ok("/plans/" + p.id + "/confirm", body, "comercial");
      expect(r).toMatchObject({
        recipient: person.recipient,
        deliveredBy: "Personal de ejemplo",
        createdByName: "Operador de ejemplo comercial",
        planId: p.id,
      });
      expect(
        (await ok("/plans/" + p.id + "/confirm", body, "comercial")).id,
      ).toBe(r.id);
      expect((await balance(a.giftId)).stock).toBe("9.000");
      const updated = (await ok("/plans")).items[0];
      expect(updated.deliveredQuantity).toBe("1.000");
      await ok("/plans/" + p.id + "/confirm", {
        ...body,
        requestId: randomUUID(),
        expectedVersion: updated.version,
        quantity: 2,
      });
      expect((await ok("/plans")).total).toBe(0);
      expect((await balance(a.giftId)).stock).toBe("7.000");
      await ok("/records/" + r.id + "/void", {
        requestId: randomUUID(),
        expectedVersion: r.version,
        reason: "Se cargó una cantidad incorrecta",
      });
      expect((await balance(a.giftId)).stock).toBe("8.000");
      expect((await ok("/plans")).items[0].deliveredQuantity).toBe("2.000");
    });
    it("serializa confirmaciones simultáneas de una programación sin descontarla dos veces", async () => {
      const a = await ok("/acquisitions", acquire()),
        p = await ok("/plans", {
          requestId: randomUUID(),
          present: { id: a.giftId },
          quantity: 1,
          date: today,
          ...person,
        });
      const responses = await Promise.all(
        [0, 1].map(() =>
          api("/plans/" + p.id + "/confirm", {
            requestId: randomUUID(),
            expectedVersion: 1,
            quantity: 1,
            date: today,
            deliveredBy: "",
          }),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await balance(a.giftId)).stock).toBe("9.000");
    });
    it("un reintento con el mismo UUID no repite ingresos ni entregas y un cuerpo distinto no pisa el anterior", async () => {
      const input = acquire();
      const acquired = await Promise.all(
        [0, 1, 2].map(() => ok("/acquisitions", input)),
      );
      expect(new Set(acquired.map((r) => r.id)).size).toBe(1);
      expect((await balance(acquired[0].giftId)).stock).toBe("10.000");
      const d = delivery(acquired[0].giftId);
      const results = await Promise.all(
        [0, 1, 2].map(() => ok("/deliveries", d)),
      );
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect((await balance(acquired[0].giftId)).stock).toBe("9.000");
      expect((await api("/deliveries", { ...d, quantity: 2 })).status).toBe(
        409,
      );
      expect(
        (await api("/operations/" + d.requestId, undefined, "comercial"))
          .status,
      ).toBe(404);
      expect((await ok("/operations/" + d.requestId)).id).toBe(results[0].id);
    });
    it("resuelve un envío incierto y bloquea una petición original que llegue después de cancelarlo", async () => {
      const a = await ok("/acquisitions", acquire()),
        d = delivery(a.giftId);
      expect(
        (await ok("/operations/" + d.requestId + "/abandon", {})).abandoned,
      ).toBe(true);
      expect((await api("/deliveries", d)).status).toBe(409);
      expect((await balance(a.giftId)).stock).toBe("10.000");
      const committed = delivery(a.giftId),
        record = await ok("/deliveries", committed);
      expect(
        (await ok("/operations/" + committed.requestId + "/abandon", {})).id,
      ).toBe(record.id);
      expect((await balance(a.giftId)).stock).toBe("9.000");
    });
    it("permite registrar una entrega real con consumo pendiente y reconciliarla sin otra entrega", async () => {
      const a = await ok("/acquisitions", acquire({ quantity: 1 })),
        first = await ok("/deliveries", delivery(a.giftId)),
        pending = await ok("/deliveries", delivery(a.giftId));
      expect(first.stockStatus).toBe("completed");
      expect(pending.stockStatus).toBe("pending");
      expect((await balance(a.giftId)).stock).toBe("0.000");
      expect((await balance(a.giftId)).pendingStock).toBe("1.000");
      await ok(
        "/acquisitions",
        acquire({ present: { id: a.giftId }, quantity: 1 }),
      );
      const body = { requestId: randomUUID() };
      expect(
        (await ok("/records/" + pending.id + "/retry-stock", body)).stockStatus,
      ).toBe("completed");
      await ok("/records/" + pending.id + "/retry-stock", body);
      expect((await balance(a.giftId)).stock).toBe("0.000");
    });
    it("anular una entrega cuyo stock seguía pendiente no inventa una devolución", async () => {
      const p = await ok("/plans", {
        requestId: randomUUID(),
        present: { name: id("Sin stock") },
        quantity: 1,
        date: today,
        ...person,
      });
      const r = await ok("/deliveries", delivery(p.giftId));
      expect(r.stockStatus).toBe("pending");
      const result = await ok("/records/" + r.id + "/void", {
        requestId: randomUUID(),
        expectedVersion: r.version,
        reason: "Carga equivocada",
      });
      expect(result.voidedAt).toBeTruthy();
      expect((await balance(p.giftId)).stock).toBe("0.000");
      expect((await balance(p.giftId)).pendingStock).toBe("0.000");
    });
    it("vincular existencias recibidas por otro circuito no suma stock ni crea otro artículo", async () => {
      await pool.query(
        "INSERT INTO inventory_warehouses(id,name,area,is_active)VALUES($1,'Depósito de ejemplo','general','true')",
        [id("warehouse")],
      );
      await pool.query(
        "INSERT INTO inventory_items(id,name,unit,current_stock,is_active,item_kind)VALUES($1,$2,'unidad',5,'true','venta_directa')",
        [id("existing-item"), id("Vino existente")],
      );
      await pool.query(
        "INSERT INTO warehouse_stock(warehouse_id,item_id,current_stock)VALUES($1,$2,5)",
        [id("warehouse"), id("existing-item")],
      );
      const a = await ok(
        "/acquisitions",
        acquire({
          present: {
            name: id("Vino para regalar"),
            inventoryItemId: id("existing-item"),
            warehouseId: id("warehouse"),
          },
          quantity: 5,
          mode: "existing",
        }),
      );
      const g = await balance(a.giftId);
      expect(g.inventoryItemId).toBe(id("existing-item"));
      expect(g.stock).toBe("5.000");
      expect(a.stockStatus).toBe("none");
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM stock_movements WHERE item_id=$1",
            [id("existing-item")],
          )
        ).rows[0].count,
      ).toBe("0");
      await ok("/deliveries", delivery(g.id));
      expect((await balance(g.id)).stock).toBe("4.000");
    });
    it("corrige datos de una programación sin reescribir entregas anteriores y conserva el motivo", async () => {
      const a = await ok("/acquisitions", acquire()),
        p = await ok("/plans", {
          requestId: randomUUID(),
          present: { id: a.giftId },
          quantity: 3,
          date: today,
          ...person,
        });
      const r = await ok("/plans/" + p.id + "/confirm", {
        requestId: randomUUID(),
        expectedVersion: 1,
        quantity: 1,
        date: today,
        deliveredBy: "",
      });
      const next = await ok("/plans/" + p.id + "/edit", {
        requestId: randomUUID(),
        expectedVersion: 2,
        present: { id: a.giftId },
        quantity: 3,
        date: "2099-01-12",
        ...person,
        recipient: "Otro destinatario para lo pendiente",
        reason: "Cambio de destinatario futuro",
      });
      expect(next.recipient).not.toBe(r.recipient);
      expect(next.previous.recipient).toBe(r.recipient);
      expect((await ok("/history?kind=delivery")).items[0].recipient).toBe(
        r.recipient,
      );
      expect(
        (await ok("/events/" + p.id)).some(
          (e: any) =>
            e.details.input?.reason === "Cambio de destinatario futuro",
        ),
      ).toBe(true);
    });
    it("permite corregir el nombre y la ubicación sin tocar cantidades ni nombres históricos", async () => {
      const a = await ok("/acquisitions", acquire()),
        g = await balance(a.giftId);
      await ok("/catalog/" + g.id + "/edit", {
        requestId: randomUUID(),
        expectedVersion: g.version,
        name: id("Caja corregida"),
        location: "Estante de ejemplo",
        reason: "Corrección de etiqueta",
      });
      expect((await balance(g.id)).name).toBe(id("Caja corregida"));
      expect((await balance(g.id)).stock).toBe("10.000");
      expect((await ok("/history")).items[0].giftName).toBe(a.giftName);
    });
    it("no permite registrar un descuento anticipado con fecha de entrega futura", async () => {
      const a = await ok("/acquisitions", acquire());
      expect(
        (await api("/deliveries", delivery(a.giftId, { date: "2099-01-01" })))
          .status,
      ).toBe(400);
      expect((await balance(a.giftId)).stock).toBe("10.000");
    });
    it("no reinterpreta entregas programadas cuando cambió la unidad del inventario", async () => {
      const a = await ok("/acquisitions", acquire());
      const p = await ok("/plans", {
        ...delivery(a.giftId),
        unit: "unidad",
        date: "2099-01-01",
        deliveredBy: undefined,
      });
      const g = await balance(a.giftId);
      await pool.query("UPDATE inventory_items SET unit='kg' WHERE id=$1", [
        g.inventoryItemId,
      ]);
      const r = await api("/plans/" + p.id + "/confirm", {
        requestId: randomUUID(),
        expectedVersion: 1,
        quantity: 1,
        date: today,
      });
      expect(r.status).toBe(409);
      expect(await r.text()).toContain("unidad");
      expect((await balance(a.giftId)).stock).toBe("10.000");
      expect((await ok("/history?kind=delivery")).total).toBe(0);
    });
    it("conserva el formulario desactualizado sin aplicar cantidades a otra unidad", async () => {
      const a = await ok("/acquisitions", acquire());
      const g = await balance(a.giftId);
      await pool.query("UPDATE inventory_items SET unit='kg' WHERE id=$1", [
        g.inventoryItemId,
      ]);
      expect(
        (await api("/deliveries", delivery(a.giftId, { unit: "unidad" })))
          .status,
      ).toBe(409);
      expect(
        (
          await api(
            "/acquisitions",
            acquire({ present: { id: a.giftId }, unit: "unidad" }),
          )
        ).status,
      ).toBe(409);
      expect((await balance(a.giftId)).stock).toBe("10.000");
    });
    it("revierte metadatos y movimientos si falla la auditoría", async () => {
      const fn = "gift_audit_" + randomUUID().replace(/-/g, "");
      await pool.query(
        `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.module='hospitality_gifts' THEN RAISE EXCEPTION 'synthetic gift audit failure'; END IF;RETURN NEW;END $$`,
      );
      await pool.query(
        `CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        expect((await api("/acquisitions", acquire())).status).toBe(500);
        expect(await ok("/catalog")).toEqual([]);
      } finally {
        await pool.query(`DROP TRIGGER ${fn} ON audit_logs`);
        await pool.query(`DROP FUNCTION ${fn}()`);
      }
    });
    it("la revocación se aplica a todas las rutas y no se revierte al asegurar el esquema", async () => {
      await pool.query(
        "DELETE FROM role_permissions WHERE role=$1 AND resource_key=$2",
        [customRole, PERMISSION],
      );
      await (await import("../permissions")).loadRolePermissionsCache();
      try {
        await (
          await import("../hospitalityGiftsSchema")
        ).ensureHospitalityGiftsSchema();
        expect((await api("/catalog", undefined, "custom")).status).toBe(403);
      } finally {
        await pool.query(
          "INSERT INTO role_permissions(role,resource_key)VALUES($1,$2)ON CONFLICT DO NOTHING",
          [customRole, PERMISSION],
        );
        await (await import("../permissions")).loadRolePermissionsCache();
      }
    });
  },
);
