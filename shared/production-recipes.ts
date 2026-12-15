import { z } from "zod";

export interface ProductionRecipeOption {
  recipeId: string;
  name: string;
  kind: "stock" | "base" | "dish";
  unit: string;
  productionYield: number | null;
}
export const dailyProductionSchema = z.object({
  requestId: z.string().uuid(),
  recipeId: z.string().min(1).max(100),
  unit: z.string().min(1).max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(value + "T12:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Fecha inválida"),
  quantity: z.number().finite().min(0.001).max(999999999).refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.0001, "Usá hasta tres decimales"),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type DailyProductionInput = z.infer<typeof dailyProductionSchema>;
export function productionSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-AR").trim();
}
