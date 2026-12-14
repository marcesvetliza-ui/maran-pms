import express from "express";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import type { Server } from "node:http";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { printerDestinations } from "@shared/printer-tests";
vi.mock("../billing/invoiceService", () => ({
  emitirFactura: vi.fn(async () => ({ id: 987654321 })),
}));
vi.mock("../billing/restaurantInvoiceReconciliation", () => ({
  requestRestaurantInvoiceReconciliation: vi.fn(),
}));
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
let roomFixture: {
  reservation: string;
  room: string;
  type: string;
  guest: string;
};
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
      const { storage } = await import("../db-storage");
      const guest = (
        await storage.createGuest({ firstName: "Impresión", lastName: prefix })
      ).id;
      const type = (
        await storage.createRoomType({
          code: randomUUID().slice(0, 8),
          name: prefix,
        })
      ).id;
      const room = (
        await storage.createRoom({
          roomNumber: randomUUID().slice(0, 8),
          roomTypeId: type,
          status: "occupied",
        })
      ).id;
      const reservation = (
        await storage.createReservation({
          reservationCode: prefix,
          guestId: guest,
          roomTypeId: type,
          roomId: room,
          checkInDate: "2026-12-11",
          checkOutDate: "2026-12-12",
          status: "checked_in",
          createdAt: new Date(),
        })
      ).id;
      roomFixture = { reservation, room, type, guest };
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
      await pool.query("DELETE FROM inventory_items WHERE id IN(SELECT inventory_item_id FROM menu_items WHERE id IN($1,$2))",[food,drink]);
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
      if (roomFixture) {
        await pool.query("DELETE FROM charges WHERE reservation_id=$1", [
          roomFixture.reservation,
        ]);
        await pool.query(
          "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=$1)",
          [roomFixture.reservation],
        );
        await pool.query(
          "DELETE FROM folios WHERE entity_type='reservation' AND entity_id=$1",
          [roomFixture.reservation],
        );
        await pool.query("DELETE FROM reservations WHERE id=$1", [
          roomFixture.reservation,
        ]);
        await pool.query("DELETE FROM rooms WHERE id=$1", [roomFixture.room]);
        await pool.query("DELETE FROM room_types WHERE id=$1", [
          roomFixture.type,
        ]);
        await pool.query("DELETE FROM guests WHERE id=$1", [roomFixture.guest]);
      }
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
    it.each(["Bebidas sin Alcohol", "Cafetería", "Vinos de Ríos"])("excluye %s sin flag en todos los avisos de cocina y conserva la cuenta de barra", async name => {
      await arm();
      await pool.query("UPDATE menu_categories SET name=$1,is_beverage=false WHERE id=$2",[name,category+"-drink"]);
      if(name==='Cafetería')await pool.query("UPDATE menu_items SET name='Café chico' WHERE id=$1",[drink]);
      try {
        const o=await order();
        const beverage=randomUUID();
        await pool.query("INSERT INTO order_items(id,order_id,menu_item_id,quantity,unit_price,subtotal,status) VALUES($1,$2,$3,1,100,100,'pending')",[beverage,o.id,drink]);
        const {itemSnapshots,enqueuePrint}=await import("../printing/queue");
        const lines=await itemSnapshots(o.id);
        for(const kind of ["order","addition","sale","change","cancel"] as const){
          await enqueuePrint(o.id,'legacy-beverage:'+randomUUID(),kind,{number:o.id,table:'11',area:'Prueba',waiter:'Prueba',at:new Date().toISOString(),lines},actor,["cold","hot","bar"]);
        }
        const jobs=await resultRows(o.id);
        expect(jobs.filter(j=>j.destination!=="bar")).toHaveLength(10);
        expect(jobs.filter(j=>j.destination!=="bar").every(j=>(j.kind==="sale" ? j.item_ids.length===0 : j.item_ids.length===1&&j.item_ids[0]===o.ids[0]))).toBe(true);
        expect(jobs.filter(j=>j.destination==="bar").every(j=>(j.kind==="sale" ? j.item_ids.length===0 : j.item_ids.includes(beverage)&&j.item_ids.includes(o.ids[0])))).toBe(true);
        const only=await order(0);
        await pool.query("INSERT INTO order_items(order_id,menu_item_id,quantity,unit_price,subtotal,status) VALUES($1,$2,1,100,100,'pending')",[only.id,drink]);
        await confirmKitchen(only.id,actor);
        expect(await resultRows(only.id)).toHaveLength(0);
      }finally{await pool.query("UPDATE menu_categories SET name='Bebida sintética',is_beverage=true WHERE id=$1",[category+"-drink"]);await pool.query("UPDATE menu_items SET name='Bebida sintética' WHERE id=$1",[drink]);}
    });
    it.each(['Tostado vegetariano','Tostado de jamón y queso en pan ÁRABE','Tostado en pan de miga','Tostada con mermelada, DDL o queso crema'])("imprime %s de Cafetería y conserva el café sólo en la cuenta",async name=>{
      await arm();
      await pool.query("UPDATE menu_categories SET name='Cafetería',is_beverage=true WHERE id=$1",[category]);
      await pool.query("UPDATE menu_items SET name=$2,print_in_kitchen=null WHERE id=$1",[food,name]);
      await pool.query("UPDATE menu_items SET name='Café chico',category_id=$2,print_in_kitchen=null WHERE id=$1",[drink,category]);
      try{
        const o=await order();const coffee=randomUUID();
        await pool.query("INSERT INTO order_items(id,order_id,menu_item_id,quantity,unit_price,subtotal,status)VALUES($1,$2,$3,2,100,200,'pending')",[coffee,o.id,drink]);
        const before=(await pool.query('SELECT total,subtotal,tax FROM restaurant_orders WHERE id=$1',[o.id])).rows[0];
        await confirmKitchen(o.id,actor);await confirmKitchen(o.id,actor);
        const jobs=await resultRows(o.id);expect(jobs).toHaveLength(2);
        for(const job of jobs){expect(job.item_ids).toEqual(o.ids);expect(job.snapshot.lines.map((line:any)=>line.name)).toEqual([name]);}
        const {itemSnapshots,enqueuePrint}=await import('../printing/queue');
        const lines=await itemSnapshots(o.id);
        for(const kind of ['addition','change','cancel','bill'] as const)await enqueuePrint(o.id,'cafeteria:'+randomUUID(),kind,{number:o.id,table:'18',area:'Prueba',waiter:'Prueba',at:new Date().toISOString(),lines},actor,kind==='bill'?['bar']:['hot']);
        const all=await resultRows(o.id);
        expect(all.filter(job=>job.destination!=='bar').every(job=>!job.item_ids.includes(coffee))).toBe(true);
        const bill=all.find(job=>job.kind==='bill');expect(bill.item_ids).toEqual(expect.arrayContaining([coffee,...o.ids]));
        expect((await pool.query('SELECT total,subtotal,tax FROM restaurant_orders WHERE id=$1',[o.id])).rows[0]).toEqual(before);
      }finally{
        await pool.query("UPDATE menu_categories SET name='Comida sintética',is_beverage=false WHERE id=$1",[category]);
        await pool.query("UPDATE menu_items SET name='Plato sintético',print_in_kitchen=null WHERE id=$1",[food]);
        await pool.query("UPDATE menu_items SET name='Bebida sintética',category_id=$2,print_in_kitchen=null WHERE id=$1",[drink,category+'-drink']);
      }
    });
    it('permite excepciones por artículo, rechaza valores inválidos y conserva la decisión al repetir la migración',async()=>{
      const {storage}=await import('../db-storage');
      try{
        await storage.updateMenuItem(food,{printInKitchen:false});
        await (await import('../printing/schema')).ensureRestaurantPrintingSchema();
        await (await import('../printing/schema')).ensureRestaurantPrintingSchema();
        expect((await storage.getMenuItem(food))?.printInKitchen).toBe(false);
        await arm();const o=await order();await confirmKitchen(o.id,actor);expect(await resultRows(o.id)).toHaveLength(0);
        await expect(storage.updateMenuItem(food,{printInKitchen:'false'} as any)).rejects.toMatchObject({statusCode:400});
        await storage.updateMenuItem(drink,{printInKitchen:true});
        const second=await order(0);await pool.query("INSERT INTO order_items(order_id,menu_item_id,quantity,unit_price,subtotal,status)VALUES($1,$2,1,100,100,'pending')",[second.id,drink]);
        await confirmKitchen(second.id,actor);expect(await resultRows(second.id)).toHaveLength(2);
      }finally{await pool.query('UPDATE menu_items SET print_in_kitchen=null WHERE id=ANY($1::text[])',[[food,drink]]);}
    });
    it('clasifica copias históricas sin artículo actual usando el nombre del renglón y la categoría conservados',async()=>{
      await arm();const o=await order(0);
      const {enqueuePrint}=await import('../printing/queue');
      const toast=randomUUID(),coffee=randomUUID();
      await enqueuePrint(o.id,'legacy-cafe:'+randomUUID(),'change',{number:o.id,table:'18',area:'Prueba',waiter:'Prueba',at:new Date().toISOString(),lines:[{id:toast,name:'Tostado vegetariano',quantity:1,categoryName:'Cafetería',isBeverage:true},{id:coffee,name:'Café chico',quantity:2,categoryName:'Cafetería',isBeverage:true}]},actor,['hot','bar']);
      const jobs=await resultRows(o.id);expect(jobs.find(job=>job.destination==='hot').item_ids).toEqual([toast]);expect(jobs.find(job=>job.destination==='bar').item_ids).toEqual([toast,coffee]);
    });
    it("confirma todos los pasos y SALE activa solo el principal, sin repetir platos ni generar agregados", async () => {
      await arm();
      const o = await order(3);
      for (let n = 1; n < 3; n++)
        await pool.query(
          "UPDATE order_items SET course=$1,status='waiting_course' WHERE id=$2",
          [n + 1, o.ids[n]],
        );
      await ok(`/api/restaurant/orders/${o.id}/send-kitchen`, "POST", {});
      const original = await resultRows(o.id);
      expect(original).toHaveLength(2);
      expect(
        original.every(
          (job) => job.kind === "order" && job.item_ids.length === 3,
        ),
      ).toBe(true);
      let state = (
        await pool.query(
          "SELECT id,status,sent_at FROM order_items WHERE order_id=$1",
          [o.id],
        )
      ).rows;
      expect(state.every((item) => item.sent_at)).toBe(true);
      expect(state.find((item) => item.id === o.ids[1]).status).toBe(
        "waiting_course",
      );
      const body = { requestId: randomUUID(), course: 2 };
      await Promise.all([
        ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", body),
        ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
          ...body,
          requestId: randomUUID(),
        }),
      ]);
      await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", body);
      await confirmKitchen(o.id, actor);
      let jobs = await resultRows(o.id);
      expect(jobs.filter((job) => job.kind === "addition")).toHaveLength(0);
      const sale = jobs.filter((job) => job.kind === "sale");
      expect(sale).toHaveLength(1);
      expect(sale[0]).toMatchObject({
        destination: "hot",
        item_ids: [],
        snapshot: { lines: [], saleCourse: 2 },
      });
      expect(jobs.filter((job) => job.kind === "order")).toEqual(original);
      state = (
        await pool.query(
          "SELECT id,status FROM order_items WHERE order_id=$1",
          [o.id],
        )
      ).rows;
      expect(state.find((item) => item.id === o.ids[1]).status).toBe(
        "preparing",
      );
      expect(state.find((item) => item.id === o.ids[2]).status).toBe(
        "waiting_course",
      );
      const hot = [
        printerDestinations.find((d) => d.id === "hot")!.windowsName,
      ];
      const first = (await claim(randomUUID(), hot)).job;
      expect(first.id).toBe(
        original.find((job) => job.destination === "hot").id,
      );
      await begin(first);
      await finish(first);
      const notice = (await claim(randomUUID(), hot)).job;
      expect(notice.id).toBe(sale[0].id);
      expect(notice.ticket).not.toContain("Plato sintetico");
      expect(notice.ticket).toContain("MESA Prueba");
      await begin(notice);
      await finish(notice);
      const copy = await ok(`${root}/jobs/${notice.id}/copy`, "POST", {
        requestId: randomUUID(),
        reason: "Papel revisado, copia solicitada",
      });
      expect(copy.ids).toHaveLength(1);
      expect(
        (await resultRows(o.id)).find((job) => job.copy_of === notice.id)
          .snapshot.lines,
      ).toEqual([]);
      await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
        requestId: randomUUID(),
        course: 3,
      });
      jobs = await resultRows(o.id);
      expect(
        jobs
          .filter((job) => job.kind === "sale" && !job.copy_of)
          .map((job) => job.snapshot.saleCourse)
          .sort(),
      ).toEqual([2, 3]);
    });
    it("permite confirmar solo un postre nuevo y dar SALE omitiendo un principal vacío", async () => {
      await arm();
      const o = await order();
      await confirmKitchen(o.id, actor);
      const dessert = randomUUID();
      await pool.query(
        "INSERT INTO order_items(id,order_id,menu_item_id,quantity,unit_price,subtotal,status,course) VALUES($1,$2,$3,1,150,150,'waiting_course',3)",
        [dessert, o.id, food],
      );
      expect(
        (
          await call(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
            requestId: randomUUID(),
            course: 3,
          })
        ).status,
      ).toBe(409);
      await ok(`/api/restaurant/orders/${o.id}/send-kitchen`, "POST", {});
      const jobs = (await resultRows(o.id)).filter(
        (job) => job.kind === "addition",
      );
      expect(jobs).toHaveLength(2);
      expect(
        jobs.every(
          (job) => job.item_ids.length === 1 && job.item_ids[0] === dessert,
        ),
      ).toBe(true);
      await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
        requestId: randomUUID(),
        course: 3,
      });
      expect(
        (await resultRows(o.id)).filter((job) => job.kind === "sale"),
      ).toHaveLength(1);
    });
    it("avanza un paso de bebidas sin generar papel de cocina", async () => {
      await arm();
      const o = await order(2);
      await pool.query(
        "UPDATE order_items SET menu_item_id=$1,course=2,status='waiting_course' WHERE id=$2",
        [drink, o.ids[1]],
      );
      await confirmKitchen(o.id, actor);
      const result = await ok(
        `/api/restaurant/orders/${o.id}/advance-course`,
        "POST",
        { requestId: randomUUID(), course: 2 },
      );
      expect(result).toMatchObject({ activeCourse: 2, jobs: [] });
      expect(
        (await resultRows(o.id)).every(
          (job) => job.item_ids.length === 1 && job.item_ids[0] === o.ids[0],
        ),
      ).toBe(true);
    });
    it("no recupera platos antiguos al habilitar ni repite un paso confirmado con impresión apagada", async () => {
      const o = await order(2);
      await pool.query(
        "UPDATE order_items SET course=2,status='waiting_course' WHERE id=$1",
        [o.ids[1]],
      );
      await confirmKitchen(o.id, actor);
      expect(await resultRows(o.id)).toEqual([]);
      await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
        requestId: randomUUID(),
        course: 2,
      });
      await arm();
      await confirmKitchen(o.id, actor);
      await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", {
        requestId: randomUUID(),
        course: 2,
      });
      expect(await resultRows(o.id)).toEqual([]);
    });
    it("conserva el avance operativo sin recuperar un paso confirmado antes de habilitar captura", async () => {
      const o = await order(2);
      await pool.query("UPDATE order_items SET course=2,status='waiting_course' WHERE id=$1", [o.ids[1]]);
      await confirmKitchen(o.id, actor);
      await arm();
      const result = await ok(`/api/restaurant/orders/${o.id}/advance-course`, "POST", { requestId: randomUUID(), course: 2 });
      expect(result).toMatchObject({ activeCourse: 2, jobs: [] });
      expect(await resultRows(o.id)).toEqual([]);
    });
    it("rechaza SALE antes de confirmar, al saltear un paso con platos o sin permiso y conserva la transacción si falla la cola", async () => {
      await arm();
      const o = await order(3);
      for (let n = 1; n < 3; n++)
        await pool.query(
          "UPDATE order_items SET course=$1,status='waiting_course' WHERE id=$2",
          [n + 1, o.ids[n]],
        );
      const path = `/api/restaurant/orders/${o.id}/advance-course`;
      const body = { requestId: randomUUID(), course: 2 };
      expect((await call(path, "POST", body)).status).toBe(409);
      expect((await call(path, "POST", body, "reception")).status).toBe(403);
      expect((await call(path, "POST", body, "")).status).toBe(401);
      await confirmKitchen(o.id, actor);
      expect((await call(path, "POST", { ...body, course: 3 })).status).toBe(
        409,
      );
      const { advanceKitchenCourse } = await import("../printing/queue");
      await expect(
        withDatabaseTransaction(async () => {
          await advanceKitchenCourse(o.id, actor, body.requestId, 2);
          throw Error("synthetic rollback");
        }),
      ).rejects.toThrow("synthetic rollback");
      expect(
        (await resultRows(o.id)).filter((job) => job.kind === "sale"),
      ).toHaveLength(0);
      expect(
        (
          await pool.query(
            "SELECT active_course FROM restaurant_orders WHERE id=$1",
            [o.id],
          )
        ).rows[0].active_course,
      ).toBe(1);
      expect(
        (
          await pool.query("SELECT status FROM order_items WHERE id=$1", [
            o.ids[1],
          ])
        ).rows[0].status,
      ).toBe("waiting_course");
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
      expect(jobs[0].snapshot.lines).toEqual([]);
      expect(jobs[0].item_ids).toEqual([]);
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
    it.each([
      ["ticket", "efectivo", "Efectivo", "income"],
      ["voucher", "consumo_interno", "Consumo interno", "informational"],
      ["voucher_pedidos_ya", "pedidos_ya", "Pedidos Ya", "informational"],
      ["voucher", "gift_voucher", "Voucher de regalo", "informational"],
      ["factura_a", "cuenta_corriente", "Cuenta corriente", "income"],
    ])(
      "el cierre %s / %s imprime el detalle sin cambiar su clasificación en Caja",
      async (receiptType, paymentMethod, label, movementType) => {
        await arm();
        const o = await order();
        const result = await ok(
          `/api/restaurant/orders/${o.id}/close`,
          "POST",
          { receiptType, paymentMethod, comments: "Mesa de prueba" },
        );
        expect(result.status).toBe("closed");
        const jobs = await resultRows(o.id);
        expect(jobs).toHaveLength(1);
        expect(jobs[0]).toMatchObject({
          destination: "bar",
          kind: "payment",
          event_key: "settlement:close:" + o.id,
        });
        expect(jobs[0].snapshot).toMatchObject({
          total: "300.00",
          settlement: {
            methods: [{ method: label, amount: "300.00" }],
            comments: "Mesa de prueba",
            subtotal: "300.00",
          },
        });
        expect(jobs[0].snapshot.lines).toMatchObject([
          { name: "Plato sintético", quantity: 2, amount: "300.00" },
        ]);
        const cash = (
          await pool.query(
            "SELECT movement_type,amount FROM cash_movements WHERE source_id=$1",
            [o.id],
          )
        ).rows;
        expect(cash).toEqual([
          { movement_type: movementType, amount: "300.00" },
        ]);
        const retry = await call(
          `/api/restaurant/orders/${o.id}/close`,
          "POST",
          { receiptType, paymentMethod },
        );
        expect(retry.status).toBe(409);
        expect(await resultRows(o.id)).toHaveLength(1);
        const { job } = await claim(randomUUID(), [
          printerDestinations.find((d) => d.id === "bar")!.windowsName,
        ]);
        expect(job.id).toBe(jobs[0].id);
        await begin(job);
        await finish(job);
      },
    );
    it.each(["factura_a", "factura_b", "factura_c"])(
      "el cierre con %s emite además un comprobante NO FISCAL con detalle",
      async (receiptType) => {
        await arm();
        const o = await order();
        const result = await ok(
          `/api/restaurant/orders/${o.id}/close`,
          "POST",
          {
            receiptType,
            paymentMethod: "efectivo",
            emitInvoice: true,
            customerCuit: "20301234567",
            customerRazonSocial: "Cliente sintético",
            discount: 10,
            discountType: "percent",
            comments: "Observación de cierre",
          },
        );
        expect(result.invoiceId).toBe(987654321);
        const jobs = await resultRows(o.id);
        expect(jobs).toHaveLength(1);
        const snapshot = jobs[0].snapshot;
        expect(snapshot.settlement).toMatchObject({
          document: "Factura " + receiptType.slice(-1).toUpperCase(),
          subtotal: "300.00",
          discount: "30.00",
          customer: "Cliente sintético",
        });
        expect(snapshot.total).toBe("270.00");
        const { renderRestaurantTicket } =
          await import("../../shared/restaurantPrinting");
        const text = renderRestaurantTicket(
          jobs[0].id,
          "bar",
          "payment",
          snapshot,
        );
        expect(text).toContain("COMPROBANTE DE CIERRE - NO FISCAL");
        expect(text).toContain("2 x Plato sintetico");
        expect(text).toContain("Efectivo: $ 270,00");
        expect(text).toContain("NO VALIDO COMO FACTURA");
      },
    );
    it.each(["close", "split", "items"])(
      "el cargo a habitación por %s imprime sin convertirlo en ingreso de dinero",
      async (path) => {
        await arm();
        const o = await order();
        const body = {
          method: "cuenta_habitacion",
          paymentMethod: "cuenta_habitacion",
          receiptType: "voucher_room_service",
          roomReservationId: roomFixture.reservation,
          roomNumber: "ETIQUETA-INCORRECTA-DEL-NAVEGADOR",
        };
        if (path === "close")
          await ok(`/api/restaurant/orders/${o.id}/close`, "POST", body);
        else if (path === "items")
          await ok(`/api/restaurant/orders/${o.id}/pay-items`, "POST", {
            ...body,
            itemIds: o.ids,
          });
        else {
          const response = await call(
            `/api/restaurant/orders/${o.id}/split`,
            "POST",
            { parts: 2 },
          );
          expect(response.status).toBe(201);
          for (const part of await response.json())
            await ok(
              `/api/restaurant/orders/${o.id}/split/${part.id}`,
              "PATCH",
              body,
            );
        }
        const jobs = await resultRows(o.id);
        expect(jobs).toHaveLength(path === "split" ? 2 : 1);
        const expectedRoom=(await pool.query('SELECT room_number FROM rooms WHERE id=$1',[roomFixture.room])).rows[0].room_number;
        const {renderRestaurantTicket}=await import('../../shared/restaurantPrinting');
        for(const job of jobs) {
          expect(job.snapshot.settlement.methods[0].roomNumber).toBe(expectedRoom);
          const paper=renderRestaurantTicket(job.id,'bar','payment',job.snapshot);
          expect(paper).toContain('Habitacion de cargo: '+expectedRoom);
          expect(paper).not.toContain('ETIQUETA-INCORRECTA-DEL-NAVEGADOR');
        }
        expect(
          jobs.every(
            (j) =>
              j.destination === "bar" &&
              j.snapshot.settlement.methods[0].method === "Cargo a habitación",
          ),
        ).toBe(true);
        const movements = (
          await pool.query(
            "SELECT payment_method,movement_type,amount FROM cash_movements WHERE source_id=$1",
            [o.id],
          )
        ).rows;
        expect(
          movements.every(
            (m) =>
              m.payment_method === "room_charge" &&
              m.movement_type === "informational",
          ),
        ).toBe(true);
        expect(movements.reduce((sum, m) => sum + Number(m.amount), 0)).toBe(
          300,
        );
      },
    );
    it("un cierre combinado conserva el destino real de cada cargo e ignora etiquetas del navegador",async()=>{
      await arm();const o=await order();const {storage}=await import('../db-storage');
      const secondRoom=await storage.createRoom({roomNumber:randomUUID().slice(0,8),roomTypeId:roomFixture.type,status:'occupied'});
      let secondReservation:string|undefined;
      try {
        secondReservation=(await storage.createReservation({reservationCode:prefix+'-room2',guestId:roomFixture.guest,roomTypeId:roomFixture.type,roomId:secondRoom.id,checkInDate:'2026-12-11',checkOutDate:'2026-12-12',status:'checked_in',createdAt:new Date()})).id;
        await ok(`/api/restaurant/orders/${o.id}/close`,'POST',{receiptType:'factura_b',roomNumber:'ETIQUETA-FALSA',paymentSplits:[
          {method:'efectivo',amount:100},
          {method:'cuenta_habitacion',amount:100,roomReservationId:roomFixture.reservation},
          {method:'cuenta_habitacion',amount:100,roomReservationId:secondReservation},
        ]});
        const jobs=await resultRows(o.id);expect(jobs).toHaveLength(1);
        const firstRoom=(await pool.query('SELECT room_number FROM rooms WHERE id=$1',[roomFixture.room])).rows[0].room_number;
        expect(jobs[0].snapshot.settlement.methods).toEqual([
          {method:'Efectivo',amount:'100.00'},
          {method:'Cargo a habitación',amount:'100.00',roomNumber:firstRoom},
          {method:'Cargo a habitación',amount:'100.00',roomNumber:secondRoom.roomNumber},
        ]);
        await pool.query("UPDATE rooms SET room_number=$1 WHERE id=$2",['changed-'+secondRoom.roomNumber,secondRoom.id]);
        const {renderRestaurantTicket}=await import('../../shared/restaurantPrinting');
        const copy=renderRestaurantTicket('copy','bar','payment',jobs[0].snapshot,jobs[0].id);
        expect(copy).toContain('Habitacion de cargo: '+secondRoom.roomNumber);expect(copy).not.toContain('changed-');expect(copy).not.toContain('ETIQUETA-FALSA');
        await pool.query("UPDATE kitchen_print_jobs SET status='spooled' WHERE id=$1",[jobs[0].id]);
        await ok(root+'/jobs/'+jobs[0].id+'/copy','POST',{requestId:randomUUID(),reason:'Verificar destino original del cargo'});
        const reprint=(await resultRows(o.id)).find(job=>job.copy_of===jobs[0].id);
        expect(reprint.snapshot.settlement.methods).toEqual(jobs[0].snapshot.settlement.methods);
      }finally{
        if(secondReservation){
          await pool.query('DELETE FROM charges WHERE reservation_id=$1',[secondReservation]);
          await pool.query("DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='reservation' AND entity_id=$1)",[secondReservation]);
          await pool.query("DELETE FROM folios WHERE entity_type='reservation' AND entity_id=$1",[secondReservation]);
          await pool.query('DELETE FROM reservations WHERE id=$1',[secondReservation]);
        }
        await pool.query('DELETE FROM rooms WHERE id=$1',[secondRoom.id]);
      }
    });
    it("un cierre combinado imprime una operación con todos los medios y no un ticket por medio", async () => {
      await arm();
      const o = await order();
      await ok(`/api/restaurant/orders/${o.id}/close`, "POST", {
        receiptType: "ticket",
        paymentSplits: [
          { method: "efectivo", amount: 100 },
          { method: "consumo_interno", amount: 200 },
        ],
      });
      const jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].snapshot.settlement.methods).toEqual([
        { method: "Efectivo", amount: "100.00" },
        { method: "Consumo interno", amount: "200.00" },
      ]);
      expect(
        (
          await pool.query(
            "SELECT movement_type,amount FROM cash_movements WHERE source_id=$1 ORDER BY amount",
            [o.id],
          )
        ).rows,
      ).toEqual([
        { movement_type: "income", amount: "100.00" },
        { movement_type: "informational", amount: "200.00" },
      ]);
    });
    it("un cierre con descuento total también genera comprobante y la concurrencia no duplica", async () => {
      await arm();
      const o = await order();
      const body = {
        receiptType: "voucher",
        paymentMethod: "consumo_interno",
        discount: 100,
        discountType: "percent",
      };
      const responses = await Promise.all([
        call(`/api/restaurant/orders/${o.id}/close`, "POST", body),
        call(`/api/restaurant/orders/${o.id}/close`, "POST", body),
      ]);
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      const jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].snapshot).toMatchObject({
        total: "0.00",
        settlement: { discount: "300.00", subtotal: "300.00" },
      });
    });
    it("cada parte genera su comprobante no fiscal con importe propio y detalle de referencia", async () => {
      await arm();
      const o = await order();
      const response = await call(
        `/api/restaurant/orders/${o.id}/split`,
        "POST",
        { parts: 2 },
      );
      expect(response.status).toBe(201);
      const parts = await response.json();
      for (const part of parts)
        await ok(`/api/restaurant/orders/${o.id}/split/${part.id}`, "PATCH", {
          method: "consumo_interno",
          receiptType: "voucher",
        });
      const jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(2);
      expect(
        jobs.every(
          (j) =>
            j.destination === "bar" &&
            j.snapshot.total === "150.00" &&
            j.snapshot.lines.length === 1,
        ),
      ).toBe(true);
      expect(
        jobs.every((j) =>
          j.snapshot.settlement.scope.includes("sin prorratear"),
        ),
      ).toBe(true);
      expect(new Set(jobs.map((j) => j.event_key)).size).toBe(2);
    });
    it("el cierre por artículos imprime sólo lo seleccionado, incluso al cerrar la última parte", async () => {
      await arm();
      const o = await order(2);
      await pool.query("UPDATE restaurant_orders SET total=600 WHERE id=$1", [
        o.id,
      ]);
      for (const id of o.ids)
        await ok(`/api/restaurant/orders/${o.id}/pay-items`, "POST", {
          itemIds: [id],
          method: "consumo_interno",
          receiptType: "voucher",
          itemDescriptions: { [id]: "Nombre en el comprobante" },
        });
      const jobs = await resultRows(o.id);
      expect(jobs).toHaveLength(2);
      expect(
        jobs.every(
          (j) =>
            j.snapshot.total === "300.00" &&
            j.snapshot.lines.length === 1 &&
            j.snapshot.lines[0].name === "Nombre en el comprobante",
        ),
      ).toBe(true);
      expect(new Set(jobs.map((j) => j.snapshot.lines[0].id))).toEqual(
        new Set(o.ids),
      );
      expect(
        jobs.some((j) => j.snapshot.settlement.scope.includes("última")),
      ).toBe(true);
    });
    it("si falla la cola se revierten juntos el cierre y sus movimientos, y reintentar imprime una vez", async () => {
      await arm();
      const o = await order();
      const queue = await import("../printing/queue");
      const mocked = vi
        .spyOn(queue, "queueSettlementReceipt")
        .mockRejectedValueOnce(new Error("Fallo sintético de cola"));
      try {
        const response = await call(
          `/api/restaurant/orders/${o.id}/close`,
          "POST",
          { receiptType: "voucher", paymentMethod: "consumo_interno" },
        );
        expect(response.status).toBe(500);
        expect(
          (
            await pool.query(
              "SELECT status FROM restaurant_orders WHERE id=$1",
              [o.id],
            )
          ).rows[0].status,
        ).toBe("open");
        expect(
          (
            await pool.query(
              "SELECT id FROM cash_movements WHERE source_id=$1",
              [o.id],
            )
          ).rows,
        ).toEqual([]);
        expect(await resultRows(o.id)).toEqual([]);
      } finally {
        mocked.mockRestore();
      }
      await ok(`/api/restaurant/orders/${o.id}/close`, "POST", {
        receiptType: "voucher",
        paymentMethod: "consumo_interno",
      });
      expect(await resultRows(o.id)).toHaveLength(1);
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
