/** TEMPORARY first-load assistance. Disable after the catalogue review, not by date. */
export const recipeLoadingReview = { enabled: true };
export type RecipeSaveOptions = { allowPendingCost?: boolean };
export type RecipeLoadingIssue = {
  recipeId: string; recipeName: string; recipeActive: boolean;
  ingredientId: string | null; ingredientName: string; quantity: string;
  inventoryItemId: string | null; subRecipeId: string | null;
  sourceName: string; sourceType: "articulo" | "elaboracion" | "preparacion" | "sin_vinculo";
  fromUnit: string; toUnit: string; reason: string; guidance: string;
};
