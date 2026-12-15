import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { inventoryItems, recipes, recipeIngredients, menuItems, type InsertRecipeIngredient } from "@shared/schema";
import { inventoryUnitFactor, convertInventoryQuantity, canonicalInventoryUnit } from "./inventoryUnits";
import { unitFactor } from "./inventoryStockEngine";
import { recipeLoadingReview, type RecipeLoadingIssue, type RecipeSaveOptions } from "@shared/recipeLoadingReview";
import { computeBaseRecipeCostPerUnit, reviewInventoryRecipeCosts } from "./recipeCostCascade";

type Executor = Omit<typeof db, "$client">;
const fail = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode });

/** Only explicitly requested first-load saves can retain an unresolved unit. */
export async function recipeLoadingCost(executor: Executor, ingredient: InsertRecipeIngredient, options: RecipeSaveOptions = {}) {
  const allowPending = recipeLoadingReview.enabled && options.allowPendingCost === true;
  if (!allowPending && !ingredient.inventoryItemId && options.allowPendingCost !== true) return ingredient;
  if (allowPending && (!/^\d{1,7}(?:\.\d{1,3})?$/.test(String(ingredient.quantity)) || Number(ingredient.quantity) <= 0 || !Number.isFinite(Number(ingredient.merma || 0)) || Number(ingredient.merma || 0) < 0 || Number(ingredient.merma || 0) >= 100)) throw fail("Revisá cantidad y merma del ingrediente.", 400);
  if (allowPending && (typeof ingredient.unit !== "string" || !ingredient.unit.trim() || ingredient.unit.length > 40)) throw fail("Elegí una unidad válida para el ingrediente.", 400);
  if (allowPending && ingredient.inventoryItemId && ingredient.subRecipeId) throw fail("Elegí un artículo o una elaboración, no ambos.", 400);
  try {
    let itemId = ingredient.inventoryItemId;
    if (ingredient.subRecipeId && options.allowPendingCost === true) {
      const [source] = await executor.select().from(recipes).where(eq(recipes.id, ingredient.subRecipeId));
      if (!source || source.isActive === "false") throw fail("La elaboración está inactiva o no existe.");
      itemId = source.outputInventoryItemId;
      if (!itemId) {
        const factor = inventoryUnitFactor(ingredient.unit, source.productionUnit || ingredient.unit);
        const cost = await computeBaseRecipeCostPerUnit(executor, source.id);
        return { ...ingredient, unitCost: (cost * factor).toFixed(4) };
      }
    }
    if (!itemId) return ingredient;
    const [item] = await executor.select().from(inventoryItems).where(eq(inventoryItems.id, itemId)).for("share");
    if (!item || item.isActive === "false") throw fail("El artículo está inactivo o no existe.");
    const factor = await unitFactor(executor, item.id, ingredient.unit, item.unit);
    convertInventoryQuantity(Number(ingredient.quantity), factor);
    return { ...ingredient, unitCost: (Number(item.costPrice || 0) * factor).toFixed(4) };
  } catch (error: any) {
    if (!allowPending || error?.code !== "INVENTORY_UNIT_EQUIVALENCE_REQUIRED") throw error;
    // Zero here means unknown, and is shown as Costo pendiente by recipeCostStatus.
    // Neither quantities nor stock movements are changed or inferred.
    return { ...ingredient, unitCost: "0" };
  }
}

export async function recipeLoadingIssues(executor: Executor = db): Promise<RecipeLoadingIssue[]> {
  const [allRecipes, ingredients, items, menus, conversions] = await Promise.all([
    executor.select().from(recipes), executor.select().from(recipeIngredients),
    executor.select().from(inventoryItems), executor.select().from(menuItems),
    executor.execute(sql`SELECT item_id,from_unit,factor FROM inventory_unit_conversions`),
  ]);
  const recipeMap = new Map(allRecipes.map(row => [row.id, row]));
  const itemMap = new Map(items.map(row => [row.id, row]));
  const menuMap = new Map(menus.map(row => [row.id, row]));
  const issues: RecipeLoadingIssue[] = [];
  for (const ingredient of ingredients.filter(row => !recipeMap.has(row.recipeId))) {
    const item = ingredient.inventoryItemId ? itemMap.get(ingredient.inventoryItemId) : null;
    issues.push({ recipeId: ingredient.recipeId, recipeName: `Receta no encontrada (${ingredient.recipeId})`, recipeActive: false,
      ingredientId: ingredient.id, ingredientName: ingredient.ingredientName, quantity: String(ingredient.quantity), inventoryItemId: ingredient.inventoryItemId, subRecipeId: ingredient.subRecipeId,
      sourceName: item?.name || ingredient.ingredientName, sourceType: ingredient.subRecipeId ? "elaboracion" : ingredient.inventoryItemId ? "articulo" : "sin_vinculo", fromUnit: ingredient.unit, toUnit: item?.unit || "",
      reason: "Ingrediente de una receta antigua sin registro", guidance: "Conservá este identificador para revisar el dato anterior. No lo reasignes ni lo borres por coincidencia de nombre." });
  }
  for (const recipe of allRecipes) {
    const menu = recipe.menuItemId ? menuMap.get(recipe.menuItemId) : null;
    const own = ingredients.filter(row => row.recipeId === recipe.id);
    const base = { recipeId: recipe.id, recipeName: recipe.name || menu?.name || "Receta sin nombre", recipeActive: recipe.isActive !== "false" && menu?.isActive !== "false" };
    for (const ingredient of own) {
      const sub = ingredient.subRecipeId ? recipeMap.get(ingredient.subRecipeId) : null;
      const item = ingredient.inventoryItemId ? itemMap.get(ingredient.inventoryItemId) : sub?.outputInventoryItemId ? itemMap.get(sub.outputInventoryItemId) : null;
      const sourceType = ingredient.subRecipeId ? sub?.outputInventoryItemId ? "preparacion" : "elaboracion" : ingredient.inventoryItemId ? "articulo" : "sin_vinculo";
      const sourceName = sub?.name || item?.name || ingredient.ingredientName;
      const sourceUnit = item?.unit || sub?.productionUnit || "";
      const issue = { ...base, ingredientId: ingredient.id, ingredientName: ingredient.ingredientName, quantity: String(ingredient.quantity), inventoryItemId: ingredient.inventoryItemId, subRecipeId: ingredient.subRecipeId, sourceName, sourceType, fromUnit: ingredient.unit, toUnit: sourceUnit } as Omit<RecipeLoadingIssue, "reason" | "guidance">;
      const add = (reason: string, guidance: string) => issues.push({ ...issue, reason, guidance });
      if (ingredient.inventoryItemId && ingredient.subRecipeId) { add("Vínculo ambiguo", "Este renglón tiene artículo y elaboración a la vez. Confirmá un único origen."); continue; }
      if (ingredient.subRecipeId && !sub || (ingredient.inventoryItemId || sub?.outputInventoryItemId) && !item) { add("Origen no encontrado", "Revisá el vínculo por identificador. No borres ni reemplaces por coincidencia de nombre."); continue; }
      if (sub?.isActive === "false" || item?.isActive === "false") add("Origen inactivo", "Buscá el registro en Inactivos o Todos. Confirmá el vínculo correcto antes de reactivarlo o reemplazarlo.");
      if (sourceUnit) {
        try {
          const canonical = canonicalInventoryUnit(ingredient.unit);
          const configured = conversions.rows.find((row: any) => row.item_id === item?.id && row.from_unit === canonical) || conversions.rows.find((row: any) => row.item_id === item?.id && row.from_unit === ingredient.unit);
          inventoryUnitFactor(ingredient.unit, sourceUnit, configured ? Number(configured.factor) : undefined);
        } catch (error: any) {
          if (error?.code !== "INVENTORY_UNIT_EQUIVALENCE_REQUIRED") throw error;
          add(`Falta equivalencia: ${ingredient.unit} → ${sourceUnit}`, sourceType === "elaboracion" ? `La diferencia está entre esta receta y el rendimiento de ${sourceName}; no se corrige cambiando la leche u otro insumo. Confirmá la cantidad y unidad usadas, o el rendimiento real de la elaboración.` : `Corregí cantidad/unidad o cargá el contenido real del envase en ${sourceName}. No supongas que un kilo equivale a un litro.`);
          continue;
        }
      }
      if (sub && !sub.outputInventoryItemId && !(Number(sub.productionYield) > 0)) add("Falta rendimiento de la elaboración", `Completá cuánto produce ${sourceName} y en qué unidad.`);
      if (!(Number(ingredient.quantity) > 0) || !Number.isFinite(Number(ingredient.quantity))) add("Cantidad pendiente", "Confirmá la cantidad real en la unidad elegida.");
      if (!Number.isFinite(Number(ingredient.merma || 0)) || Number(ingredient.merma || 0) < 0 || Number(ingredient.merma || 0) >= 100) add("Merma pendiente", "Indicá una merma desde cero y menor que 100%.");
      if (!(Number(ingredient.unitCost) > 0) || !Number.isFinite(Number(ingredient.unitCost))) add("Costo pendiente", item ? `Completá el costo de ${sourceName} y actualizá la revisión.` : "Revisá los ingredientes y el rendimiento de la elaboración.");
      if (item?.unitCorrectionPending) add("Recálculo pendiente", "La unidad está guardada y se conservaron costos anteriores. Usá Recalcular costos y revisar; si otro vínculo lo impide, aparecerá identificado en esta lista.");
      if (!ingredient.inventoryItemId && !ingredient.subRecipeId) add("Ingrediente sin vínculo", "La carga se conserva. Vinculalo al artículo o elaboración correctos para utilizar stock.");
    }
  }
  return issues;
}

/** Explicit review only: savepoints retain previous costs for unresolved cascades. */
export async function recalculateRecipeLoadingCosts(executor: Executor, sourceRecipeId?: string) {
  const scope = sourceRecipeId ? sql`WITH RECURSIVE scope(id) AS (SELECT ${sourceRecipeId}::varchar UNION SELECT ri.sub_recipe_id FROM recipe_ingredients ri JOIN scope s ON s.id=ri.recipe_id WHERE ri.sub_recipe_id IS NOT NULL) SELECT id FROM scope` : sql`SELECT id FROM recipes`;
  const linked = await executor.execute(sql`SELECT DISTINCT i.id,i.cost_price FROM inventory_items i WHERE i.id IN (SELECT inventory_item_id FROM recipe_ingredients WHERE inventory_item_id IS NOT NULL AND recipe_id IN (${scope})) OR i.id IN (SELECT output_inventory_item_id FROM recipes WHERE id IN (${scope})) ORDER BY i.id`);
  for (const item of linked.rows) await reviewInventoryRecipeCosts(executor, String(item.id), Number(item.cost_price || 0), true);
}
