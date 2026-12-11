import express from "express";
import http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  describe,
  it,
  expect,
} from "vitest";
const url = process.env.DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !/test/.test(new URL(url).pathname))
)
  throw new Error("Sólo base local descartable");
const suite = url ? describe : describe.skip,
  pool = url ? new pg.Pool({ connectionString: url }) : null;
let base = "",
  server: http.Server,
  role = "admin",
  id: string,
  item: string,
  menu: string,
  recipe: string,
  warehouse: string;
let storage: typeof import("../db-storage").storage;
const call = (method: string, path: string, body?: object) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
const link = () =>
  call("PUT", `/api/restaurant/menu/items/${menu}/direct-stock`, {
    inventoryItemId: item,
  });
suite("Venta directa y revisión histórica de consumos", () => {
  beforeAll(async () => {
    ({ storage } = await import("../db-storage"));
    await (await import("../permissions")).loadRolePermissionsCache();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: "direct-stock-test", username: "Test", role } as any;
      req.isAuthenticated = () => true;
      next();
    });
    (await import("../restaurantDirectStock")).registerRestaurantDirectStock(
      app,
    );
    (await import("../inventoryStage2Routes")).registerInventoryStage2Routes(
      app,
    );
    server = http.createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(async () => {
    id = randomUUID();
    item = id + "-stock";
    menu = id + "-menu";
    recipe = id + "-recipe";
    warehouse = id + "-warehouse";
    role = "admin";
    await pool!.query(
      "INSERT INTO inventory_items(id,name,unit,cost_price,current_stock,item_kind) VALUES($1,'Agua','unidad',1200,10,'venta_directa')",
      [item],
    );
    await pool!.query(
      "INSERT INTO menu_items(id,category_id,name,price,inventory_item_id) VALUES($1,'test','Agua',4000,'mirror-unchanged')",
      [menu],
    );
  });
  afterEach(async () => {
    await pool!.query("DELETE FROM audit_logs WHERE user_id=$1", [
      "direct-stock-test",
    ]);
    await pool!.query("DELETE FROM stock_movements WHERE item_id=$1", [item]);
    await pool!.query("DELETE FROM warehouse_stock WHERE item_id=$1", [item]);
    await pool!.query("DELETE FROM inventory_warehouses WHERE id=$1", [
      warehouse,
    ]);
    await pool!.query(
      "DELETE FROM inventory_consumption_jobs WHERE source_id=$1",
      [id],
    );
    await pool!.query("DELETE FROM order_items WHERE order_id=$1", [id]);
    await pool!.query(
      "DELETE FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE menu_item_id=$1)",
      [menu],
    );
    await pool!.query("DELETE FROM recipes WHERE menu_item_id=$1", [menu]);
    await pool!.query("DELETE FROM menu_items WHERE id=$1", [menu]);
    await pool!.query("DELETE FROM inventory_items WHERE id=$1", [item]);
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool!.end();
  });
  it("vincula una unidad con costo de inventario, conserva el espejo y no mueve stock al guardar ni al repetir", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await link();
      expect(r.status).toBe(200);
      expect((await r.json()).ingredients[0]).toMatchObject({
        inventoryItemId: item,
        quantity: "1.000",
        unitCost: "1200.00",
      });
    }
    expect(
      (
        await pool!.query("SELECT id FROM recipes WHERE menu_item_id=$1", [
          menu,
        ])
      ).rows,
    ).toHaveLength(1);
    expect(
      Number(
        (
          await pool!.query(
            "SELECT current_stock FROM inventory_items WHERE id=$1",
            [item],
          )
        ).rows[0].current_stock,
      ),
    ).toBe(10);
    expect(
      (
        await pool!.query(
          "SELECT inventory_item_id FROM menu_items WHERE id=$1",
          [menu],
        )
      ).rows[0].inventory_item_id,
    ).toBe("mirror-unchanged");
    expect(
      (
        await pool!.query("SELECT id FROM stock_movements WHERE item_id=$1", [
          item,
        ])
      ).rows,
    ).toHaveLength(0);
    expect(
      await storage.planStockFromOrder([{ menuItemId: menu, quantity: 2 }]),
    ).toMatchObject([{ itemId: item, quantity: 2 }]);
  });
  it("conserva una receta de porciones y no la reemplaza por venta directa", async () => {
    await pool!.query(
      "INSERT INTO recipes(id,menu_item_id,is_base,name) VALUES($1,$2,false,'Bocha')",
      [recipe, menu],
    );
    await pool!.query(
      "INSERT INTO recipe_ingredients(recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,'Helado',0.05,'kg',1200)",
      [recipe, item],
    );
    expect((await link()).status).toBe(409);
    expect(
      Number((await storage.getRecipe(recipe))!.ingredients[0].quantity),
    ).toBe(0.05);
  });
  it("usa la receta activa anterior con is_base vacío y descarta una receta desactivada", async () => {
    await pool!.query(
      "INSERT INTO recipes(id,menu_item_id,is_base,is_active) VALUES($1,$2,false,'false'),($3,$2,NULL,'true')",
      [recipe, menu, recipe + "-active"],
    );
    await pool!.query(
      "INSERT INTO recipe_ingredients(recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost) VALUES($1,$2,'Agua',1,'unidad',1200)",
      [recipe + "-active", item],
    );
    expect((await storage.getRecipeByMenuItem(menu))?.id).toBe(
      recipe + "-active",
    );
    expect(
      await storage.planStockFromOrder([{ menuItemId: menu, quantity: 2 }]),
    ).toMatchObject([{ itemId: item, quantity: 2 }]);
  });
  it("exige permiso de catálogo y rechaza productos inactivos y campos de costo o stock enviados por el cliente", async () => {
    role = "reception";
    expect((await link()).status).toBe(403);
    role = "admin";
    expect(
      (
        await call("PUT", `/api/restaurant/menu/items/${menu}/direct-stock`, {
          inventoryItemId: item,
          currentStock: 999,
        })
      ).status,
    ).toBe(400);
    await pool!.query(
      "UPDATE inventory_items SET is_active='false' WHERE id=$1",
      [item],
    );
    expect((await link()).status).toBe(409);
    expect(
      (
        await pool!.query("SELECT id FROM recipes WHERE menu_item_id=$1", [
          menu,
        ])
      ).rows,
    ).toHaveLength(0);
  });
  it("la alerta muestra la configuración actual sin modificar el pendiente; al revisar conserva una venta histórica y no las tres actuales", async () => {
    expect((await link()).status).toBe(200);
    await pool!.query(
      "INSERT INTO inventory_warehouses(id,name) VALUES($1,'Barra')",
      [warehouse],
    );
    await pool!.query(
      "INSERT INTO warehouse_stock(item_id,warehouse_id,current_stock) VALUES($1,$2,10)",
      [item, warehouse],
    );
    await pool!.query(
      "INSERT INTO stock_movements(item_id,movement_type,quantity,previous_stock,new_stock,to_warehouse_id,warehouse_id,created_at) VALUES($1,'transferencia',10,0,10,$2,$2,now())",
      [item, warehouse],
    );
    await pool!.query(
      "INSERT INTO order_items(order_id,menu_item_id,quantity,unit_price,subtotal) VALUES($1,$2,3,4000,12000)",
      [id, menu],
    );
    const job = (
      await pool!.query(
        "INSERT INTO inventory_consumption_jobs(source_type,source_id,lines,error) VALUES('restaurant_order',$1,$2,'Falta vincular Plato sin receta: Agua con Inventario') RETURNING id",
        [
          id,
          JSON.stringify([
            { itemId: null, name: "Plato sin receta: Agua", quantity: 1 },
          ]),
        ],
      )
    ).rows[0].id;
    const alert = (
      await (
        await call("GET", "/api/inventory/pending-consumptions?area=restaurant")
      ).json()
    ).find((j: any) => j.id === job);
    expect(alert.currentMenuItems).toEqual([
      { menuItemId: menu, name: "Agua", hasRecipe: true },
    ]);
    expect(alert.error).toMatch(/sin receta/);
    expect(
      (
        await pool!.query(
          "SELECT status FROM inventory_consumption_jobs WHERE id=$1",
          [job],
        )
      ).rows[0].status,
    ).toBe("pending");
    const retry = () =>
      call("POST", `/api/inventory/pending-consumptions/${job}/retry`, {
        refreshRecipe: true,
      });
    expect((await (await retry()).json()).status).toBe("completed");
    expect((await (await retry()).json()).status).toBe("completed");
    expect(
      Number(
        (
          await pool!.query(
            "SELECT current_stock FROM inventory_items WHERE id=$1",
            [item],
          )
        ).rows[0].current_stock,
      ),
    ).toBe(9);
    expect(
      (
        await pool!.query(
          "SELECT id FROM stock_movements WHERE source_id=$1 AND movement_type='consumo'",
          [id],
        )
      ).rows,
    ).toHaveLength(1);
  });
});
