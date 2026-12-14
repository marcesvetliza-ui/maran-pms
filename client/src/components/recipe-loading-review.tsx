import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { recipeLoadingReview, type RecipeLoadingIssue } from "@shared/recipeLoadingReview";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";
import { InventoryRecipeCostWarning } from "./inventory-recipe-cost-warning";
import { RecipeIngredientUnitCorrection, inventoryReviewError, refreshRecipeReviewViews } from "./inventory-recipe-review";

const key = ["/api/inventory/recipe-loading-review"];
type Item = { id: string; name: string; unitCorrectionPending?: boolean; unitCorrectionNote?: string | null };
export function RecipeLoadingReview({ items }: { items: Item[] }) {
  const { hasPermission } = useAuth();
  const [open, setOpen] = useState(false), [search, setSearch] = useState("");
  const { data = [], isLoading, isError, refetch } = useQuery<RecipeLoadingIssue[]>({ queryKey: key, enabled: open });
  const recalculate = useMutation({
    mutationFn: async () => (await apiRequest("POST", key[0] + "/recalculate", {})).json() as Promise<RecipeLoadingIssue[]>,
    onSuccess: async result => { queryClient.setQueryData(key, result); await refreshRecipeReviewViews(); },
  });
  if (!recipeLoadingReview.enabled) return <InventoryRecipeCostWarning items={items} />;
  if (!hasPermission("api:inventory:catalog") || !hasPermission("api:inventory:cost")) return <InventoryRecipeCostWarning items={items} />;
  const words = search.toLocaleLowerCase("es-AR").trim().split(/\s+/).filter(Boolean);
  const filtered = data.filter(issue => words.every(word => `${issue.recipeName} ${issue.ingredientName} ${issue.sourceName}`.toLocaleLowerCase("es-AR").includes(word)));
  return <details className="rounded-md border px-3 py-2" data-testid="recipe-loading-assistance">
    <summary className="cursor-pointer text-sm font-medium">Carga inicial · Ayudas temporales</summary>
    <div className="space-y-3 pt-3">
      <p className="text-sm text-muted-foreground">Podés cargar ingredientes con equivalencias pendientes. La receta se conserva y su costo queda pendiente hasta corregir y recalcular. Estas ayudas se retirarán cuando terminemos la depuración.</p>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Revisar recetas</Button>
      <InventoryRecipeCostWarning items={items} />
    </div>
    <Dialog open={open} onOpenChange={value => { setOpen(value); if (!value) { setSearch(""); recalculate.reset(); } }}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>Revisión temporal de recetas</DialogTitle><DialogDescription>Incluye registros activos e inactivos. Cada pendiente identifica la receta y el origen que hay que revisar. No cambia cantidades ni stock.</DialogDescription></DialogHeader>
        <Input aria-label="Buscar receta, ingrediente u origen" placeholder="Buscar receta, ingrediente u origen…" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={recalculate.isPending} onClick={() => void refetch()}>Actualizar lista</Button>
          <Button type="button" disabled={recalculate.isPending || isLoading || isError} onClick={() => recalculate.mutate()}>{recalculate.isPending ? "Recalculando…" : "Recalcular costos y revisar"}</Button>
        </div>
        {isLoading && <p>Cargando revisión…</p>}
        {isError && <p role="alert">No se pudo cargar la revisión. Reintentá con Actualizar lista.</p>}
        {recalculate.error && <p role="alert">{inventoryReviewError(recalculate.error)}</p>}
        {!isLoading && !isError && <p className="text-sm">{filtered.length} pendientes{filtered.length > 80 ? "; se muestran los primeros 80, usá la búsqueda para encontrar los demás" : ""}.</p>}
        {!isLoading && !isError && !data.length && <p>No quedan pendientes en esta revisión.</p>}
        <ul className="space-y-3">{filtered.slice(0, 80).map((issue, index) => <li key={`${issue.ingredientId}-${issue.reason}-${index}`} className="space-y-1 rounded-md border p-3 text-sm">
          <p className="font-semibold">{issue.recipeName} · {issue.recipeActive ? "Activa" : "Inactiva / archivada"}</p>
          <p>Ingrediente: {issue.ingredientName} · {issue.quantity} {issue.fromUnit}</p>
          <p>Origen: {issue.sourceName} · {issue.sourceType}{issue.toUnit ? ` · ${issue.toUnit}` : ""}</p>
          <p className="font-medium text-amber-700">{issue.reason}</p><p>{issue.guidance}</p>
          {issue.ingredientId && issue.recipeActive && (issue.reason.startsWith("Falta equivalencia") || issue.reason === "Cantidad pendiente") && <RecipeIngredientUnitCorrection allowSubRecipeCorrection ingredient={{ id: issue.ingredientId, ingredientName: issue.ingredientName, quantity: issue.quantity, unit: issue.fromUnit, inventoryItemId: issue.inventoryItemId, subRecipeId: issue.subRecipeId }} />}
        </li>)}</ul>
      </DialogContent>
    </Dialog>
  </details>;
}
