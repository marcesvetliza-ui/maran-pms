export const DIRECT_STOCK_RECIPE_NAME = "Venta directa";
export function isDirectStockRecipe(
  recipe:
    | {
        name?: string | null;
        isBase?: boolean | null;
        ingredients: Array<{
          inventoryItemId?: string | null;
          subRecipeId?: string | null;
          quantity: string | number;
          merma?: string | number | null;
        }>;
      }
    | null
    | undefined,
) {
  const ingredient = recipe?.ingredients[0];
  return (
    !!recipe &&
    !recipe.isBase &&
    recipe.name === DIRECT_STOCK_RECIPE_NAME &&
    recipe.ingredients.length === 1 &&
    !!ingredient?.inventoryItemId &&
    !ingredient.subRecipeId &&
    Number(ingredient.quantity) === 1 &&
    Number(ingredient.merma || 0) === 0
  );
}
