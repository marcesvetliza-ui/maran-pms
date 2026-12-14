export type CostIngredient = {
  ingredientName: string;
  quantity: string | number;
  unitCost: string | number;
  merma?: string | number | null;
  inventoryItemId?: string | null;
  subRecipeId?: string | null;
  costReviewIssues?: string[];
};
type CostRecipe = { ingredients: CostIngredient[] };
export function recipeCostStatus(
  recipe: CostRecipe | null | undefined,
  reviewItemIds = new Set<string>(),
  recipeIndex?: Map<string, CostRecipe>,
  visited = new Set<string>(),
) {
  const issues: string[] = [];
  const unlinked: string[] = [];
  let knownSubtotal = 0;
  if (!recipe?.ingredients.length)
    issues.push(
      recipe
        ? "La receta no tiene ingredientes"
        : "Falta configurar receta o vínculo de venta directa",
    );
  for (const ingredient of recipe?.ingredients || []) {
    const name = ingredient.ingredientName || "Ingrediente";
    const quantity = Number(ingredient.quantity),
      cost = Number(ingredient.unitCost),
      waste = Number(ingredient.merma || 0);
    if (!ingredient.inventoryItemId && !ingredient.subRecipeId)
      unlinked.push(name);
    if (ingredient.costReviewIssues?.length) {
      issues.push(...ingredient.costReviewIssues.map(issue => `${name}: ${issue}`));
      continue;
    }
    if (ingredient.subRecipeId && recipeIndex) {
      if (visited.has(ingredient.subRecipeId)) {
        issues.push(`${name}: revisar ciclo de elaboraciones`);
        continue;
      }
      const child = recipeCostStatus(
        recipeIndex.get(ingredient.subRecipeId),
        reviewItemIds,
        recipeIndex,
        new Set([...visited, ingredient.subRecipeId]),
      );
      unlinked.push(...child.unlinked.map((item) => `${name} / ${item}`));
      if (!child.ready) {
        issues.push(...child.issues.map((issue) => `${name} / ${issue}`));
        continue;
      }
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      issues.push(`${name}: revisar cantidad`);
      continue;
    }
    if (!Number.isFinite(waste) || waste < 0 || waste >= 100) {
      issues.push(`${name}: revisar merma`);
      continue;
    }
    if (
      ingredient.inventoryItemId &&
      reviewItemIds.has(ingredient.inventoryItemId)
    ) {
      issues.push(`${name}: revisar costo por cambio de unidad`);
      continue;
    }
    if (!Number.isFinite(cost) || cost <= 0) {
      issues.push(`${name}: falta costo`);
      continue;
    }
    knownSubtotal += (quantity / (1 - waste / 100)) * cost;
  }
  return { ready: issues.length === 0, knownSubtotal, issues, unlinked };
}
