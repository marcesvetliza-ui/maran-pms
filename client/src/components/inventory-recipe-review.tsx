import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "@/App";
import {
  apiRequest,
  queryClient,
  parseApiErrorPayload,
} from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  canonicalInventoryUnit,
  INVENTORY_UNITS,
} from "@shared/inventoryUnits";
import { useToast } from "@/hooks/use-toast";
import { recipeLoadingReview } from "@shared/recipeLoadingReview";

type ReviewResult = {
  unitCorrectionPending: boolean;
  unitCorrectionNote: string | null;
  recipeUnitIssue?: {
    recipeName: string;
    ingredientName: string;
    fromUnit: string;
    toUnit: string;
  } | null;
};
export function inventoryReviewError(error: unknown) {
  return (
    (parseApiErrorPayload(error) as { error?: string } | null)?.error ||
    (error instanceof Error
      ? error.message
      : "No se pudo completar la revisión.")
  );
}
export async function refreshRecipeReviewViews() {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["/api/inventory/recipe-loading-review"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/restaurant/recipes"] }),
    queryClient.invalidateQueries({
      predicate: (q) =>
        typeof q.queryKey[0] === "string" &&
        /^\/api\/inventory\/items(?:\?|$)/.test(q.queryKey[0]),
    }),
  ]);
}
export function InventoryRecipeReviewButton({ itemId }: { itemId: string }) {
  const { hasPermission } = useAuth();
  return hasPermission("api:inventory:catalog") ? (
    <ReviewButton itemId={itemId} />
  ) : null;
}
function ReviewButton({ itemId }: { itemId: string }) {
  const [result, setResult] = useState<ReviewResult | null>(null);
  const { toast } = useToast();
  const review = useMutation({
    mutationFn: async () =>
      (
        await apiRequest(
          "POST",
          `/api/inventory/items/${itemId}/recheck-recipe-costs`,
          {},
        )
      ).json(),
    onSuccess: async (data: ReviewResult) => {
      setResult(data);
      await refreshRecipeReviewViews();
      toast({
        title: data.unitCorrectionPending
          ? "Todavía hay una unidad por revisar"
          : "Costos de recetas actualizados",
        description: data.unitCorrectionPending
          ? data.unitCorrectionNote || undefined
          : undefined,
      });
    },
  });
  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={review.isPending}
        onClick={() => review.mutate()}
      >
        {review.isPending ? "Revisando…" : "Revisar y recalcular costos"}
      </Button>
      {review.error && (
        <p role="alert" className="text-destructive">
          {inventoryReviewError(review.error)}
        </p>
      )}
      {result?.unitCorrectionPending && (
        <p className="text-sm">{result.unitCorrectionNote}</p>
      )}
    </div>
  );
}
type Ingredient = {
  id: string;
  ingredientName: string;
  quantity: string;
  unit: string;
  inventoryItemId?: string | null;
  subRecipeId?: string | null;
};
export function RecipeIngredientUnitCorrection({
  ingredient,
  allowSubRecipeCorrection = false,
}: {
  ingredient: Ingredient;
  allowSubRecipeCorrection?: boolean;
}) {
  const { hasPermission } = useAuth();
  return (ingredient.inventoryItemId && !ingredient.subRecipeId || allowSubRecipeCorrection && recipeLoadingReview.enabled && !ingredient.inventoryItemId && ingredient.subRecipeId) &&
    hasPermission("api:inventory:catalog") ? (
    <UnitCorrection ingredient={ingredient} />
  ) : null;
}
function UnitCorrection({ ingredient }: { ingredient: Ingredient }) {
  const [open, setOpen] = useState(false),
    [quantity, setQuantity] = useState(ingredient.quantity),
    [unit, setUnit] = useState(canonicalInventoryUnit(ingredient.unit));
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: async () =>
      (
        await apiRequest(
          "PATCH",
          `/api/inventory/recipe-ingredients/${ingredient.id}/unit`,
          { unit, quantity: quantity.replace(",", ".") },
        )
      ).json(),
    onSuccess: async (result: ReviewResult) => {
      await refreshRecipeReviewViews();
      setOpen(false);
      toast({
        title: "Ingrediente corregido",
        description: result.unitCorrectionPending
          ? result.unitCorrectionNote || "Quedan otras unidades pendientes."
          : "Los costos vinculados se recalcularon.",
      });
    },
  });
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setQuantity(ingredient.quantity);
          setUnit(canonicalInventoryUnit(ingredient.unit));
          save.reset();
          setOpen(true);
        }}
        aria-label={`Corregir unidad de ${ingredient.ingredientName}`}
      >
        Corregir unidad
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!save.isPending) setOpen(v);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Corregir cantidad y unidad</DialogTitle>
            <DialogDescription>
              {ingredient.ingredientName}: actualmente {ingredient.quantity}{" "}
              {ingredient.unit}. Confirmá cuánto usa realmente esta receta.
              Cambiar la unidad no convierte automáticamente la cantidad.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`ingredient-quantity-${ingredient.id}`}>
              Cantidad en la unidad elegida
            </Label>
            <Input
              id={`ingredient-quantity-${ingredient.id}`}
              inputMode="decimal"
              value={quantity.replace(".", ",")}
              onChange={(e) => setQuantity(e.target.value)}
            />
            <Label htmlFor={`ingredient-unit-${ingredient.id}`}>
              Unidad del ingrediente
            </Label>
            <select
              id={`ingredient-unit-${ingredient.id}`}
              className="w-full rounded-md border bg-background p-2"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            >
              {INVENTORY_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">
              Se conserva el ingrediente y se recalcula su costo desde
              Inventario. No cambia el stock ni los consumos anteriores.
            </p>
            {save.error && (
              <p role="alert" className="text-sm text-destructive">
                {inventoryReviewError(save.error)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => setOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={
                save.isPending ||
                !quantity ||
                !INVENTORY_UNITS.includes(unit as any)
              }
              onClick={() => save.mutate()}
            >
              {save.isPending ? "Guardando…" : "Guardar corrección"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
