import {inventoryUnitCorrectionWindow} from "./inventoryUnitCorrection";
import {inventoryUnitFactor} from "./inventoryUnits";
import {unitFactor} from "./inventoryStockEngine";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { recipes, recipeIngredients, inventoryItems, menuItems } from "@shared/schema";

type Executor = Omit<typeof db, "$client">;

async function recipeUnitFactor(executor:Executor,ingredient:any,from:string,to:string,calculate:()=>number|Promise<number>,origin:"articulo"|"elaboracion"="articulo"):Promise<number> {
  try { return await calculate(); }
  catch(error:any) {
    if(error?.statusCode!==409)throw error;
    const [recipe]=await executor.select({name:recipes.name,menuName:menuItems.name}).from(recipes).leftJoin(menuItems,eq(menuItems.id,recipes.menuItemId)).where(eq(recipes.id,ingredient.recipeId));
    const recipeName=recipe?.name || recipe?.menuName || 'Receta sin nombre';
    const guidance=origin==='elaboracion'?'Corregí la cantidad y unidad con que este plato usa la elaboración, o verificá su rendimiento real. Este conflicto no se corrige cambiando las equivalencias de la leche u otro insumo.':'Corregí la cantidad y unidad de ese ingrediente, o definí una equivalencia real en su artículo de Inventario.';
    error.message=`Revisá la receta "${recipeName}": "${ingredient.ingredientName || 'Ingrediente'}" usa ${from} y su origen está en ${to}. ${error.message}. ${guidance} No hace falta borrar la receta.`;
    error.recipeUnitIssue={recipeId:ingredient.recipeId,recipeName,ingredientId:ingredient.id,ingredientName:ingredient.ingredientName,fromUnit:from,toUnit:to};
    throw error;
  }
}

/**
 * Costo total de los ingredientes de una receta, aplicando merma (la
 * cantidad bruta real = cantidad / (1 - merma/100)) — misma fórmula que usa
 * el cliente en recetas-costos.tsx.
 */
export async function computeRecipeTotalCost(executor: Executor, recipeId: string): Promise<number> {
  const ingredients = await executor
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, recipeId));

  return ingredients.reduce((sum, ing) => {
    const qty = parseFloat(String(ing.quantity));
    const cost = parseFloat(String(ing.unitCost || "0"));
    const merma = parseFloat(String(ing.merma || "0"));
    const grossQty = merma > 0 ? qty / (1 - merma / 100) : qty;
    return sum + grossQty * cost;
  }, 0);
}

/**
 * Costo por unidad producida de una Elaboración Base (isBase=true): costo
 * total de sus ingredientes dividido su rinde (productionYield). Devuelve 0
 * si la receta no existe, no es una Elaboración Base, o no tiene rinde
 * cargado.
 */
export async function computeBaseRecipeCostPerUnit(executor: Executor, recipeId: string): Promise<number> {
  const [recipe] = await executor.select().from(recipes).where(eq(recipes.id, recipeId));
  if (!recipe || !recipe.isBase) return 0;
  const yieldQty = parseFloat(String(recipe.productionYield || "0"));
  if (yieldQty <= 0) return 0;
  const totalCost = await computeRecipeTotalCost(executor, recipeId);
  return totalCost / yieldQty;
}

/**
 * El costo de un ingrediente de receta (recipeIngredients.unitCost) es una
 * foto del costo del artículo/elaboración al momento de agregarlo — igual
 * que el costo de una Elaboración Base es una foto de sus ingredientes al
 * momento de armarla. Sin esto, cuando Compras carga un remito con un costo
 * nuevo, ese costo nunca llega a las recetas que ya existían: quedan
 * mostrando un costo viejo para siempre, en silencio.
 *
 * Esta función recorre en cascada todo lo que depende, directa o
 * transitivamente, del costo de un artículo de inventario:
 *   artículo → ingredientes que lo usan directo → Elaboraciones Base
 *   afectadas → ingredientes que usan esas elaboraciones → ... (recursivo,
 *   porque una Elaboración Base puede tener como ingrediente a otra)
 * y deja el unitCost de cada recipeIngredient afectado al día.
 *
 * Debe llamarse con el mismo executor (db o una tx) que acaba de escribir
 * el nuevo costPrice del artículo, para que todo quede atómico junto con
 * esa escritura.
 */
export async function cascadeRecipeCostsFromInventoryItem(
  executor: Executor,
  inventoryItemId: string,
  newCost: number,
): Promise<void> {
  if (!Number.isFinite(newCost) || newCost < 0) return;

  const [stockItem]=await executor.select().from(inventoryItems).where(eq(inventoryItems.id,inventoryItemId));
  if(!stockItem)return;
  const ingredients=await executor.select().from(recipeIngredients).where(eq(recipeIngredients.inventoryItemId,inventoryItemId));
  for(const ingredient of ingredients){
    const factor=await recipeUnitFactor(executor,ingredient,ingredient.unit,stockItem.unit,()=>unitFactor(executor,inventoryItemId,ingredient.unit,stockItem.unit));
    await executor.update(recipeIngredients).set({unitCost:(newCost*factor).toFixed(4)}).where(eq(recipeIngredients.id,ingredient.id));
  }

  const producedRecipes=await executor.select({id:recipes.id}).from(recipes).where(eq(recipes.outputInventoryItemId,inventoryItemId));
  const producedDependents=producedRecipes.length ? await executor.select().from(recipeIngredients).where(inArray(recipeIngredients.subRecipeId,producedRecipes.map(r=>r.id))) : [];
  for(const dependent of producedDependents){const factor=await recipeUnitFactor(executor,dependent,dependent.unit,stockItem.unit,()=>unitFactor(executor,inventoryItemId,dependent.unit,stockItem.unit));await executor.update(recipeIngredients).set({unitCost:(newCost*factor).toFixed(4)}).where(eq(recipeIngredients.id,dependent.id));}
  const directRows = await executor
    .select({ recipeId: recipeIngredients.recipeId })
    .from(recipeIngredients)
    .where(eq(recipeIngredients.inventoryItemId, inventoryItemId));

  const dirty = new Set([...directRows.map((r) => r.recipeId),...producedDependents.map(r=>r.recipeId)]);
  const processed = new Set<string>();

  while (dirty.size > 0) {
    const recipeId = dirty.values().next().value as string;
    dirty.delete(recipeId);
    if (processed.has(recipeId)) continue;
    processed.add(recipeId);

    const [recipe] = await executor.select().from(recipes).where(eq(recipes.id, recipeId));
    // Solo una Elaboración Base (isBase) tiene un "costo por unidad producida"
    // que otras recetas puedan tomar como ingrediente — un plato de menú no
    // se usa nunca como sub-receta, así que no hay nada más que propagar.
    if (!recipe || !recipe.isBase) continue;

    const yieldQty = parseFloat(String(recipe.productionYield || "0"));
    if (yieldQty <= 0) continue;

    const newCostPerUnit = await computeBaseRecipeCostPerUnit(executor, recipeId);
    const [producedItem]=recipe.outputInventoryItemId ? await executor.select().from(inventoryItems).where(eq(inventoryItems.id,recipe.outputInventoryItemId)) : [];

    const dependents = await executor
      .select()
      .from(recipeIngredients)
      .where(eq(recipeIngredients.subRecipeId, recipeId));

    for (const dep of dependents) {
      const perDependentUnit=await recipeUnitFactor(executor,dep,dep.unit,producedItem?.unit || recipe.productionUnit || dep.unit,async()=>producedItem ? Number(producedItem.costPrice || 0)*await unitFactor(executor,producedItem.id,dep.unit,producedItem.unit) : newCostPerUnit*inventoryUnitFactor(dep.unit,recipe.productionUnit || dep.unit),producedItem?'articulo':'elaboracion');
      const prevCost = parseFloat(String(dep.unitCost || "0"));
      // Comparar redondeado a centavos: la columna es numeric(10,2), así que
      // una diferencia menor nunca se refleja y seguir propagando no aporta
      // nada (y en un ciclo mal armado, podría no terminar nunca).
      if (Math.round(prevCost * 100) === Math.round(perDependentUnit * 100)) continue;
      await executor
        .update(recipeIngredients)
        .set({ unitCost: perDependentUnit.toFixed(4) })
        .where(eq(recipeIngredients.id, dep.id));
      dirty.add(dep.recipeId);
    }
  }
  await executor.update(inventoryItems).set({unitCorrectionPending:false,unitCorrectionNote:null}).where(eq(inventoryItems.id,inventoryItemId));

}

/** Operational entries must remain usable during authorised catalogue cleanup.
 * A savepoint preserves ALL previous recipe costs if any legacy unit is missing.
 * SQL errors and errors other than missing equivalences still abort the caller.
 */
export async function refreshRecipeCostsForInventoryEntry(executor:Executor,inventoryItemId:string,newCost:number):Promise<void> {
  try {
    await executor.transaction(inner=>cascadeRecipeCostsFromInventoryItem(inner,inventoryItemId,newCost));
  } catch(error:any) {
    if(!inventoryUnitCorrectionWindow.enabled || error?.code!=='INVENTORY_UNIT_EQUIVALENCE_REQUIRED')throw error;
    await executor.update(inventoryItems).set({unitCorrectionPending:true,unitCorrectionNote:String(error.message)}).where(eq(inventoryItems.id,inventoryItemId));
  }
}

/** Catalogue repair can span several independent ingredients. Save valid
 * equivalences without partially publishing a failed cost cascade. Normal
 * edits remain strict unless the item was already marked for unit review. */
export async function reviewInventoryRecipeCosts(executor:Executor,inventoryItemId:string,newCost:number,allowPending:boolean) {
  if(!Number.isFinite(newCost)||newCost<0)throw Object.assign(new Error('Costo de artículo inválido'),{statusCode:400});
  try {
    await executor.transaction(inner=>cascadeRecipeCostsFromInventoryItem(inner,inventoryItemId,newCost));
    return {unitCorrectionPending:false,unitCorrectionNote:null,recipeUnitIssue:null};
  } catch(error:any) {
    if(!allowPending || error?.code!=='INVENTORY_UNIT_EQUIVALENCE_REQUIRED')throw error;
    const note=String(error.message);
    await executor.update(inventoryItems).set({unitCorrectionPending:true,unitCorrectionNote:note}).where(eq(inventoryItems.id,inventoryItemId));
    return {unitCorrectionPending:true,unitCorrectionNote:note,recipeUnitIssue:error.recipeUnitIssue || null};
  }
}
