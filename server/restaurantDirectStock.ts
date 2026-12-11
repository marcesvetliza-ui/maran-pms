import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "./db";
import { requireAuth, requirePermission } from "./auth";
import { storage } from "./db-storage";
import { DIRECT_STOCK_RECIPE_NAME } from "@shared/directStockRecipe";
const input = z
  .object({ inventoryItemId: z.string().min(1).max(200) })
  .strict();
const fail = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
export function registerRestaurantDirectStock(app: Express) {
  app.put(
    "/api/restaurant/menu/items/:id/direct-stock",
    requireAuth,
    requirePermission("api:inventory:catalog"),
    async (req, res) => {
      try {
        const data = input.parse(req.body);
        const recipeId = await withDatabaseTransaction(async () => {
          await db.execute(sql`SELECT pg_advisory_xact_lock(173410,4)`);
          const menu = (
            await db.execute(
              sql`SELECT * FROM menu_items WHERE id=${req.params.id} FOR UPDATE`,
            )
          ).rows[0] as any;
          if (!menu || menu.is_active === "false")
            throw fail("Artículo de venta inexistente o inactivo", 404);
          const item = (
            await db.execute(
              sql`SELECT * FROM inventory_items WHERE id=${data.inventoryItemId} FOR SHARE`,
            )
          ).rows[0] as any;
          if (
            !item ||
            item.is_active !== "true" ||
            !["materia_prima", "venta_directa", "semielaborado"].includes(
              item.item_kind,
            )
          )
            throw fail(
              "Elegí un producto activo de Inventario que pueda consumirse",
            );
          const recipeRows = (
            await db.execute(
              sql`SELECT * FROM recipes WHERE menu_item_id=${menu.id} AND COALESCE(is_base,false)=false AND is_active='true' ORDER BY id FOR UPDATE`,
            )
          ).rows as any[];
          if (recipeRows.length > 1)
            throw fail(
              "El artículo tiene más de una receta activa. Revisalo antes de vincular venta directa.",
            );
          const recipe = recipeRows[0];
          const ingredients = recipe
            ? ((
                await db.execute(
                  sql`SELECT * FROM recipe_ingredients WHERE recipe_id=${recipe.id} ORDER BY id FOR UPDATE`,
                )
              ).rows as any[])
            : [];
          const direct =
            recipe?.name === DIRECT_STOCK_RECIPE_NAME &&
            ingredients.length === 1 &&
            ingredients[0].inventory_item_id &&
            !ingredients[0].sub_recipe_id &&
            Number(ingredients[0].quantity) === 1 &&
            Number(ingredients[0].merma || 0) === 0;
          if (ingredients.length && !direct)
            throw fail(
              "El artículo ya tiene una receta con ingredientes. Se conserva esa receta; revisá su configuración.",
            );
          const id = recipe?.id || randomUUID();
          if (!recipe)
            await db.execute(
              sql`INSERT INTO recipes(id,menu_item_id,is_base,is_active,name) VALUES(${id},${menu.id},false,'true',${DIRECT_STOCK_RECIPE_NAME})`,
            );
          else
            await db.execute(
              sql`UPDATE recipes SET name=${DIRECT_STOCK_RECIPE_NAME} WHERE id=${id}`,
            );
          if (direct)
            await db.execute(
              sql`UPDATE recipe_ingredients SET inventory_item_id=${item.id},sub_recipe_id=NULL,ingredient_name=${item.name},quantity=1,unit=${item.unit},unit_cost=${item.cost_price},merma=0,warehouse_id=NULL WHERE id=${ingredients[0].id}`,
            );
          else
            await db.execute(
              sql`INSERT INTO recipe_ingredients(id,recipe_id,inventory_item_id,ingredient_name,quantity,unit,unit_cost,merma) VALUES(${randomUUID()},${id},${item.id},${item.name},1,${item.unit},${item.cost_price},0)`,
            );
          await db.execute(
            sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${req.user!.id},${req.user!.username},'update','restaurant','menu_item',${menu.id},'Vínculo de venta directa actualizado',${JSON.stringify({ before: { recipe, ingredients }, after: { recipeId: id, inventoryItemId: item.id, quantity: 1, unit: item.unit, unitCost: item.cost_price } })},now())`,
          );
          return id;
        });
        res.json(await storage.getRecipe(recipeId));
      } catch (error: any) {
        res
          .status(error instanceof z.ZodError ? 400 : error.statusCode || 500)
          .json({
            error:
              error instanceof z.ZodError
                ? "Elegí un producto de Inventario válido"
                : error.statusCode
                  ? error.message
                  : "No se pudo vincular la venta directa",
          });
      }
    },
  );
}
