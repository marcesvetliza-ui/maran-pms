import express from "express";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import type { Server } from "node:http";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { printerDestinations } from "@shared/printer-tests";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
const prefix = "print-" + randomUUID(),
  actor = prefix + "-admin",
  staff = prefix + "-staff";
let pool: typeof import("../db").pool,
  server: Server,
  base: string,
  token: string,
  agentId: string,
  food: string,
  drink: string,
  category: string,
  area: string;
let confirmKitchen: typeof import("../printing/queue").confirmKitchen,
  cancelPrintedItems: typeof import("../printing/queue").cancelPrintedItems,
  updatePrintingControls: typeof import("../printing/routes").updatePrintingControls,
  withDatabaseTransaction: typeof import("../db").withDatabaseTransaction,
  queuePaymentReceipt: typeof import("../printing/queue").queuePaymentReceipt;
async function call(path: string, method = "GET", body?: any, who = "admin") {
  return fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(who === "device"
        ? { authorization: "Bearer " + token }
        : who
          ? { "x-fixture-role": who }
          : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function ok(path: string, method = "GET", body?: any, who = "admin") {
  const r = await call(path, method, body, who);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const root = "/api/kitchen-printing",
  agentRoot = root + "/agent";
async function arm() {
  await pool.query(
    "UPDATE kitchen_print_agents SET last_seen=now(),printers=$1::jsonb WHERE id=$2",
    [JSON.stringify(printerDestinations.map((d) => d.windowsName)), agentId],
  );
  await updatePrintingControls({ restaurant: true, spaJusto: false }, actor);
  await pool.query(
    "UPDATE kitchen_print_control SET enabled_at=now()-interval '1 minute'",
  );
}
async function order(items = 1) {
  const id = prefix + "-" + randomUUID();
  await pool.query(
    "INSERT INTO restaurant_orders(id,order_number,area_id,order_label,waiter_name,status,opened_at,total)VALUES($1::text,$1::text,$2,'Prueba','Mozo sintético','open',now(),300)",
    [id, area],
  );
  const ids = [];
  for (let n = 0; n < items; n++) {
    const item = randomUUID();
    ids.push(item);
    await pool.query(
      "INSERT INTO order_items(id,order_id,menu_item_id,quantity,unit_price,subtotal,status,created_at,notes)VALUES($1,$2,$3,2,150,300,'pending',now(),'Sin sal')",
      [item, id, food],
    );
  }
  return { id, ids };
}
async function claim(
  requestId = randomUUID(),
  printers = printerDestinations.map((d) => d.windowsName) as string[],
) {
  return ok(agentRoot + "/claim", "POST", { requestId, printers }, "device");
}
async function begin(job: any) {
  return ok(
    agentRoot + "/jobs/" + job.id + "/begin",
    "POST",
    { requestId: job.claimId },
    "device",
  );
}
async function finish(job: any, status = "spooled") {
  return ok(
    agentRoot + "/jobs/" + job.id + "/result",
    "POST",
    {
      requestId: job.claimId,
      status,
      spoolId: 12,
      detail: "Resultado de prueba",
    },
    "device",
  );
}
async function resultRows(orderId: string) {
  return (
    await pool.query(
      "SELECT * FROM kitchen_print_jobs WHERE order_id=$1 ORDER BY created_at,id",
      [orderId],
    )
  ).rows;
}
describe.skipIf(!enabled)(
  "Impresión de Restaurant · cola real, conector y recuperación",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !u.pathname.includes("test")
      )
        throw Error("Isolated local test database required");
      ({ pool, withDatabaseTransaction } = await import("../db"));
      const printing = await import("../printing/routes");
      ({ updatePrintingControls } = printing);
      ({ confirmKitchen, cancelPrintedItems, queuePaymentReceipt } =
        await import("../printing/queue"));
      await (
        await import("../printing/schema")
      ).ensureRestaurantPrintingSchema();
      await pool.query(
        "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at)VALUES($1::text,$1::text,'synthetic','Operador de prueba','synthetic@example.invalid','admin','true',now()),($2::text,$2::text,'synthetic','Restaurant de prueba','synthetic@example.invalid','restaurant','true',now())",
        [actor, staff],
      );
      await (await import("../permissions")).loadRolePermissionsCache();
      category = prefix + "-food";
      food = prefix + "-dish";
      drink = prefix + "-drink";
      area = prefix + "-area";
      await pool.query(
        "INSERT INTO menu_categories(id,name,is_beverage)VALUES($1,'Comida sintética',false),($2,'Bebida sintética',true)",
        [category, category + "-drink"],
      );
      await pool.query(
        "INSERT INTO menu_items(id,category_id,name,price)VALUES($1,$2,'Plato sintético',150),($3,$4,'Bebida sintética',100)",
        [food, category, drink, category + "-drink"],
      );
      await pool.query(
        "INSERT INTO restaurant_areas(id,name)VALUES($1,'Sector de prueba')",
        [area],
      );
      const app = express();
      app.use(express.json());
      app.use((req: any, _res, next) => {
        const role = req.get("x-fixture-role");
        if (role)
          req.user = {
            id: role === "restaurant" ? staff : actor,
            role,
            fullName: "Operador de prueba",
            username: "fixture",
            isActive: "true",
          };
        req.session = {};
        req.isAuthenticated = () => !!req.user;
        next();
      });
      printing.registerPrintAgentRoutes(app);
      printing.registerPrintManagementRoutes(app);
      (await import("../routes/restaurant")).registerRestaurantRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base = "http://127.0.0.1:" + (server.address() as any).port;
      const pair = await ok(root + "/pairing", "POST", {});
      const device = await ok(
        agentRoot + "/pair",
        "POST",
        { code: pair.code, name: "PC sintética" },
        "",
      );
      token = device.token;
      agentId = device.id;
    });
    beforeEach(async () => {
      await pool.query(
        "UPDATE kitchen_print_jobs SET status='cancelled' WHERE status IN('queued','claimed','sending')",
      );
      await pool.query(
        "UPDATE kitchen_print_agents SET last_seen=now(),printers=$1::jsonb WHERE id=$2",
        [
          JSON.stringify(printerDestinations.map((d) => d.windowsName)),
          agentId,
        ],
      );
      await updatePrintingControls(
        { restaurant: false, spaJusto: false },
        actor,
      );
    });
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (!pool) return;
      await pool.query(
        "DELETE FROM kitchen_print_jobs WHERE created_by IN($1,$2)",
        [actor, staff],
      );
      await pool.query("DELETE FROM kitchen_print_agents WHERE created_by=$1", [
        actor,
      ]);
      await pool.query(
        "DELETE FROM kitchen_print_pairings WHERE created_by=$1",
        [actor],
      );
      await pool.query(
        "DELETE FROM cash_movements WHERE source_type IN('restaurant_order','restaurant_partial','restaurant_split') AND source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='restaurant_order' AND entity_id LIKE $1)",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM folios WHERE entity_type='restaurant_order' AND entity_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM stock_movements WHERE source_type='restaurant_order' AND source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query(
        "DELETE FROM inventory_consumption_jobs WHERE source_type='restaurant_order' AND source_id LIKE $1",
        [prefix + "%"],
      );
      await pool.query("DELETE FROM order_items WHERE order_id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM restaurant_orders WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM menu_items WHERE id IN($1,$2)", [
        food,
        drink,
      ]);
      await pool.query("DELETE FROM menu_categories WHERE id LIKE $1", [
        prefix + "%",
      ]);
      await pool.query("DELETE FROM restaurant_areas WHERE id=$1", [area]);
      await pool.query("DELETE FROM audit_logs WHERE user_id IN($1,$2)", [
        actor,
        staff,
      ]);
      await pool.query("DELETE FROM system_users WHERE id IN($1,$2)", [
        actor,
        staff,
      ]);
      await pool.end();
    });
    it("protege configuración, trabajos, descarga y credenciales del conector", async () => {
      expect((await call(root + "/status", "GET", undefined, "")).status).toBe(
        401,
      );
      expect(
        (await call(root + "/status", "GET", undefined, "reception")).status,
      ).toBe(403);
      expect(
        (await call(root + "/pairing", "POST", {}, "restaurant")).status,
      ).toBe(403);
      const status = await ok(root + "/status");
      expect(JSON.stringify(status)).not.toContain(token);
      expect(JSON.stringify(status)).not.toContain("token_hash");
      expect(
        (
          await call(
            agentRoot + "/claim",
            "POST",
            { requestId: randomUUID(), printers: [] },
            "",
          )
        ).status,
      ).toBe(401);
      expect(
        (await call(agentRoot + "/unknown", "POST", {}, "device")).status,
      ).toBe(404);
      const zip = await call(root + "/connector.zip");
      expect(zip.status).toBe(200);
      expect(zip.headers.get("content-type")).toContain("application/zip");
      const bundle = await JSZip.loadAsync(await zip.arrayBuffer());
      expect(Object.keys(bundle.files).sort()).toEqual(
        [
          "Actualizar.cmd",
          "Actualizar.ps1",
          "Conector.ps1",
          "Instalar.cmd",
          "LEEME.txt",
        ].sort(),
      );
      expect(await bundle.file("Actualizar.ps1")!.async("string")).toContain(
        "Se conservaron la vinculacion y el historial",
      );
    });
    it("empieza desactivado y confirmar sin habilitar no crea trabajos", async () => {
      const o = await order();
      await confirmKitchen(o.id, actor);
      expect(await resultRows(o.id)).toHaveLength(0);
    });
    it("requiere un conector reciente y no imprime cargas anteriores a la activación", async () => {
      await pool.query(
        "UPDATE kitchen_print_agents SET last_seen=now()-interval '1 hour' WHERE id=$1",
        [agentId],
      );
      await expect(
        updatePrintingControls({ restaurant: true, spaJusto: false }, actor),
      ).rejects.toThrow("Vinculá");
      await arm();
      const o = await order();
      await pool.query(
        "UPDATE order_items SET created_at=now()-interval '1 hour' WHERE order_id=$1",
        [o.id],
      );
      await confirmKitchen(o.id, actor);
      expect(await resultRows(o.id)).toHaveLength(0);
    });
    it("encola comida en ambas cocinas, excluye bebidas y agrega solo ítems nuevos", async () => {
      await arm();
      const o = await order(2);
      await pool.query(
        "INSERT INTO order_items(order_id,menu_item_id,quantity,unit_price,subtotal,status)VALUES($1,$2,1,100,100,'pending')",
        [o.id, drink],
      );
      await confirmKitchen(o.id, actor);
      let jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(2);
      expect(jobs.map((j) => j.destination).sort()).toEqual(["cold", "hot"]);
      expect(jobs[0].snapshot.lines).toHaveLength(2);
      expect(jobs[0].snapshot.lines[0].notes).toBe("Sin sal");
      await confirmKitchen(o.id, actor);
      expect(await resultRows(o.id)).toHaveLength(2);
      const add = randomUUID();
      await pool.query(
        "INSERT INTO order_items(id,order_id,menu_item_id,quantity,unit_price,subtotal,status)VALUES($1,$2,$3,1,150,150,'pending')",
        [add, o.id, food],
      );
      await confirmKitchen(o.id, actor);
      jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(4);
      expect(
        jobs
          .filter((j) => j.kind === "addition")
          .every((j) => j.item_ids.length === 1 && j.item_ids[0] === add),
      ).toBe(true);
    });
    it("serializa confirmaciones concurrentes y conserva el pedido si falla el guardado de cola", async () => {
      await arm();
      const o = await order();
      await Promise.all([
        confirmKitchen(o.id, actor),
        confirmKitchen(o.id, actor),
      ]);
      expect(await resultRows(o.id)).toHaveLength(2);
      const other = await order();
      await expect(
        withDatabaseTransaction(async () => {
          await confirmKitchen(other.id, actor);
          throw Error("synthetic rollback");
        }),
      ).rejects.toThrow("synthetic rollback");
      expect(await resultRows(other.id)).toHaveLength(0);
      expect(
        (
          await pool.query(
            "SELECT sent_at,status FROM order_items WHERE id=$1",
            [other.ids[0]],
          )
        ).rows[0],
      ).toMatchObject({ sent_at: null, status: "pending" });
    });
    it("reintenta la reclamación sin repetir el envío y comienza una sola vez", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const requestId = randomUUID(),
        a = await claim(requestId),
        b = await claim(requestId);
      expect(a.job.id).toBe(b.job.id);
      expect(a.job.ticket).toContain("COMANDA");
      expect(a.job.ticket).toContain("Sin sal");
      await begin(a.job);
      expect(
        (
          await call(
            agentRoot + "/jobs/" + a.job.id + "/begin",
            "POST",
            { requestId },
            "device",
          )
        ).status,
      ).toBe(409);
      await finish(a.job);
      await finish(a.job);
      expect(
        (await resultRows(o.id)).find((j) => j.id === a.job.id).status,
      ).toBe("spooled");
    });
    it("detiene pendientes al desactivar y no los recupera al volver a activar", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await updatePrintingControls(
        { restaurant: false, spaJusto: false },
        actor,
      );
      expect(
        (
          await call(
            agentRoot + "/jobs/" + job.id + "/begin",
            "POST",
            { requestId: job.claimId },
            "device",
          )
        ).status,
      ).toBe(409);
      await arm();
      expect((await claim()).job).toBeNull();
      expect(
        (await resultRows(o.id)).every((j) => j.status === "cancelled"),
      ).toBe(true);
    });
    it("no reenvía trabajos reclamados vencidos ni pedidos antiguos de una PC apagada", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await pool.query(
        "UPDATE kitchen_print_jobs SET claimed_at=now()-interval '3 minutes' WHERE id=$1",
        [job.id],
      );
      await pool.query(
        "UPDATE kitchen_print_jobs SET created_at=now()-interval '11 minutes' WHERE order_id=$1 AND status='queued'",
        [o.id],
      );
      expect((await claim()).job).toBeNull();
      expect(
        (await resultRows(o.id)).every((j) => j.status === "uncertain"),
      ).toBe(true);
    });
    it("marca COPIA con motivo, conserva historial y no imprime una comanda anulada", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await begin(job);
      await finish(job, "uncertain");
      const requestId = randomUUID();
      await ok(root + "/jobs/" + job.id + "/copy", "POST", {
        requestId,
        reason: "No salió el papel",
      });
      await ok(root + "/jobs/" + job.id + "/copy", "POST", {
        requestId,
        reason: "No salió el papel",
      });
      const copies = (await resultRows(o.id)).filter((j) => j.copy_of);
      expect(copies).toHaveLength(1);
      expect(copies[0].copy_of).toBe(job.id);
      await pool.query(
        "UPDATE restaurant_orders SET status='cancelled' WHERE id=$1",
        [o.id],
      );
      expect(
        (
          await call(
            root + "/jobs/" + job.id + "/copy",
            "POST",
            { requestId: randomUUID(), reason: "Verificado" },
            "admin",
          )
        ).status,
      ).toBe(409);
    });
    it("una anulación detiene lo no enviado y avisa solo al destino que pudo recibirlo", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await begin(job);
      await finish(job);
      await withDatabaseTransaction(() =>
        cancelPrintedItems(o.id, null, "Cliente desistió", actor),
      );
      const jobs = await resultRows(o.id);
      expect(jobs.filter((j) => j.kind === "cancel")).toHaveLength(1);
      expect(jobs.find((j) => j.kind === "cancel").destination).toBe(
        job.destination,
      );
      expect(jobs.find((j) => j.kind === "cancel").snapshot.reason).toBe(
        "Cliente desistió",
      );
      expect(jobs.filter((j) => j.status === "cancelled")).toHaveLength(1);
    });
    it("mantiene independientes los destinos cuando falta una cola de Windows", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim(randomUUID(), [
        printerDestinations.find((d) => d.id === "hot")!.windowsName,
      ]);
      expect(job.destination).toBe("hot");
    });
    it("SALE se imprime solo en Caliente y el reintento conserva el mismo aviso", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await begin(job);
      await finish(job);
      const body = { requestId: randomUUID() };
      await ok("/api/restaurant/orders/" + o.id + "/sale", "POST", body);
      await ok("/api/restaurant/orders/" + o.id + "/sale", "POST", body);
      const jobs = (await resultRows(o.id)).filter((j) => j.kind === "sale");
      expect(jobs).toHaveLength(1);
      expect(jobs[0].destination).toBe("hot");
      expect(jobs[0].snapshot.reference).toBe("Aviso SALE #1");
    });
    it("la precuenta y el ticket de pago van a Barra sin crear cobros ni facturas", async () => {
      await arm();
      const o = await order();
      const before = (
        await pool.query(
          "SELECT (SELECT count(*) FROM cash_movements)AS cash,(SELECT count(*) FROM sales_invoices) AS invoices",
        )
      ).rows[0];
      await ok("/api/restaurant/orders/" + o.id + "/print-bill", "POST", {
        requestId: randomUUID(),
      });
      await withDatabaseTransaction(() =>
        queuePaymentReceipt(
          o.id,
          {
            id: randomUUID(),
            amount: "150.00",
            sourceLabel: "Cobro parcial sintético",
            paymentMethod: "efectivo",
          },
          actor,
        ),
      );
      const jobs = await resultRows(o.id);
      expect(jobs.every((j) => j.destination === "bar")).toBe(true);
      expect(jobs.find((j) => j.kind === "payment").snapshot.total).toBe(
        "150.00",
      );
      expect(jobs.find((j) => j.kind === "payment").snapshot.lines).toEqual([]);
      expect(
        (
          await pool.query(
            "SELECT (SELECT count(*) FROM cash_movements)AS cash,(SELECT count(*) FROM sales_invoices) AS invoices",
          )
        ).rows[0],
      ).toEqual(before);
    });
    it("conserva el envío operativo autorizado sin exigir el permiso nuevo de supervisión", async () => {
      await arm();
      const o = await order();
      await ok(
        "/api/restaurant/orders/" + o.id + "/send-kitchen",
        "POST",
        {},
        "reception",
      );
      expect(await resultRows(o.id)).toHaveLength(2);
      expect(
        (await call(root + "/status", "GET", undefined, "reception")).status,
      ).toBe(403);
    });
    it("confirma por HTTP y exige motivo para anular un ítem ya enviado", async () => {
      await arm();
      const o = await order();
      await ok("/api/restaurant/orders/" + o.id + "/send-kitchen", "POST", {});
      expect(await resultRows(o.id)).toHaveLength(2);
      const { job } = await claim();
      await begin(job);
      await finish(job);
      expect(
        (
          await call(
            "/api/restaurant/orders/" + o.id + "/items/" + o.ids[0],
            "DELETE",
            {},
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await call(
            "/api/restaurant/orders/" + o.id + "/items/" + o.ids[0],
            "DELETE",
            { reason: "No desea el plato" },
          )
        ).status,
      ).toBe(204);
      expect(
        (await resultRows(o.id)).filter((j) => j.kind === "cancel"),
      ).toHaveLength(1);
    });
    it("anula toda la comanda atómicamente y un resultado tardío de un trabajo detenido libera el conector", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await ok("/api/restaurant/orders/" + o.id + "/cancel", "POST", {
        reason: "Cliente se retiró",
      });
      expect(
        (await resultRows(o.id)).filter((j) => j.status === "cancelled"),
      ).toHaveLength(2);
      await finish(job, "uncertain");
      expect((await claim()).job).toBeNull();
    });
    it("una corrección conserva las instantáneas y no vuelve a preparar lo ya enviado", async () => {
      await arm();
      const o = await order(2);
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await begin(job);
      await finish(job);
      await ok(
        "/api/restaurant/orders/" + o.id + "/items/" + o.ids[0],
        "PATCH",
        { course: 2 },
      );
      const jobs = await resultRows(o.id);
      expect(
        jobs
          .find((j) => j.id === job.id)
          .snapshot.lines.find((l: any) => l.id === o.ids[0]).course,
      ).toBe(1);
      expect(jobs.filter((j) => j.kind === "change")).toHaveLength(1);
      expect(jobs.find((j) => j.kind === "change").destination).toBe(
        job.destination,
      );
      expect(
        jobs.find((j) => j.kind === "change").snapshot.lines[0].course,
      ).toBe(2);
    });
    it("reubica un pedido todavía no enviado y conserva la cantidad por destino", async () => {
      await arm();
      const o = await order(),
        target = await order(0);
      await confirmKitchen(o.id, actor);
      await ok("/api/restaurant/orders/" + o.id + "/transfer-items", "POST", {
        itemIds: o.ids,
        targetOrderId: target.id,
      });
      const original = await resultRows(o.id),
        moved = await resultRows(target.id);
      expect(original.every((j) => j.status === "cancelled")).toBe(true);
      expect(moved).toHaveLength(2);
      expect(
        moved.every(
          (j) => j.kind === "order" && j.snapshot.lines[0].quantity === 2,
        ),
      ).toBe(true);
    });
    it("reubica una porción preparada con aviso sin duplicar preparación y puede anularla después", async () => {
      await arm();
      const o = await order(),
        target = await order(0);
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await begin(job);
      await finish(job);
      await ok("/api/restaurant/orders/" + o.id + "/transfer-items", "POST", {
        itemIds: o.ids,
        targetOrderId: target.id,
        itemQuantities: [
          {
            id: o.ids[0],
            quantity: 1,
            expectedQuantity: 2,
            expectedSubtotal: "300.00",
          },
        ],
      });
      const moved = await resultRows(target.id);
      expect(moved).toHaveLength(2);
      expect(moved.filter((j) => j.kind === "change")).toHaveLength(1);
      expect(
        moved.find((j) => j.kind === "change").snapshot.preparationSent,
      ).toBe(true);
      expect(moved.every((j) => j.snapshot.lines[0].quantity === 1)).toBe(true);
      const [portion] = (
        await pool.query("SELECT id FROM order_items WHERE order_id=$1", [
          target.id,
        ])
      ).rows;
      expect(
        (
          await call(
            "/api/restaurant/orders/" + target.id + "/items/" + portion.id,
            "DELETE",
            { reason: "Anula la porción movida" },
          )
        ).status,
      ).toBe(204);
      const cancellations = (await resultRows(target.id)).filter(
        (j) => j.kind === "cancel",
      );
      expect(cancellations).toHaveLength(1);
      expect(cancellations[0].snapshot.lines[0].quantity).toBe(1);
    });
    it("el cierre con pago genera un único ticket de Barra sin duplicar Caja en un reintento", async () => {
      await arm();
      const o = await order();
      await ok("/api/restaurant/orders/" + o.id + "/close", "POST", {
        paymentMethod: "efectivo",
      });
      expect(
        (
          await call("/api/restaurant/orders/" + o.id + "/close", "POST", {
            paymentMethod: "efectivo",
          })
        ).status,
      ).toBe(409);
      const jobs = (await resultRows(o.id)).filter((j) => j.kind === "payment");
      expect(jobs).toHaveLength(1);
      expect(jobs[0].destination).toBe("bar");
      expect(jobs[0].created_by).toBe(actor);
      expect(jobs[0].snapshot.total).toBe("300.00");
      expect(
        (
          await pool.query("SELECT id FROM cash_movements WHERE source_id=$1", [
            o.id,
          ])
        ).rowCount,
      ).toBe(1);
    });
    it("la prueba del conector funciona desactivado y no prepara pedidos reales", async () => {
      await ok(root + "/test", "POST", {
        requestId: randomUUID(),
        destination: "bar",
      });
      const { job } = await claim();
      expect(job.destination).toBe("bar");
      expect(job.ticket).toContain("PRUEBA - NO PREPARAR");
      await begin(job);
      await finish(job);
    });
    it("revoca el dispositivo, detiene sus pendientes y permite una vinculación nueva de un solo uso", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const { job } = await claim();
      await ok(root + "/agents/" + agentId + "/revoke", "POST", {});
      expect(
        (
          await call(
            agentRoot + "/jobs/" + job.id + "/begin",
            "POST",
            { requestId: job.claimId },
            "device",
          )
        ).status,
      ).toBe(401);
      expect((await ok(root + "/status")).enabled).toBe(false);
      const pairing = await ok(root + "/pairing", "POST", {});
      const paired = await ok(
        agentRoot + "/pair",
        "POST",
        { code: pairing.code, name: "PC nueva sintética" },
        "",
      );
      expect(paired.id).not.toBe(agentId);
      expect(
        (
          await call(
            agentRoot + "/pair",
            "POST",
            { code: pairing.code, name: "PC repetida" },
            "",
          )
        ).status,
      ).toBe(401);
      token = paired.token;
      expect(
        (await call(root + "/status", "GET", undefined, "device")).status,
      ).toBe(401);
      expect(
        (
          await call(
            "/api/restaurant/orders/" + o.id + "/cancel",
            "POST",
            { reason: "No autorizado" },
            "device",
          )
        ).status,
      ).toBe(401);
    });
  },
);
