import { it, expect } from "vitest";
import { recipeCostStatus } from "./recipeCostStatus";
const known = {
  ingredientName: "Huevo",
  quantity: "1",
  unitCost: "149.22",
  merma: "12",
  inventoryItemId: "huevo",
};
it("muestra subtotal conocido y nombra el ingrediente vinculado sin costo", () => {
  const r = recipeCostStatus({
    ingredients: [
      known,
      {
        ingredientName: "Mix de semillas",
        quantity: "10",
        unitCost: "0",
        inventoryItemId: "semillas",
      },
    ],
  });
  expect(r.ready).toBe(false);
  expect(r.issues).toEqual(["Mix de semillas: falta costo"]);
  expect(r.unlinked).toEqual([]);
  expect(r.knownSubtotal).toBeCloseTo(169.56818);
});
it("separa el costeo completo de los vínculos de stock", () => {
  const r = recipeCostStatus({
    ingredients: [{ ...known, inventoryItemId: null }],
  });
  expect(r.ready).toBe(true);
  expect(r.unlinked).toEqual(["Huevo"]);
});
it("no trata un costo de una unidad pendiente de corrección como definitivo", () => {
  const r = recipeCostStatus({ ingredients: [known] }, new Set(["huevo"]));
  expect(r.ready).toBe(false);
  expect(r.knownSubtotal).toBe(0);
  expect(r.issues[0]).toMatch(/cambio de unidad/);
});
it("no informa margen completo sin receta o con cantidades o merma inválidas", () => {
  expect(recipeCostStatus(null).ready).toBe(false);
  for (const patch of [
    { quantity: NaN },
    { quantity: 0 },
    { merma: 100 },
    { unitCost: -1 },
  ])
    expect(
      recipeCostStatus({ ingredients: [{ ...known, ...patch }] }).ready,
    ).toBe(false);
});
it("detecta costos faltantes en elaboraciones aunque el padre conserve un costo parcial positivo", () => {
  const parent = {
    ingredients: [
      {
        ingredientName: "Salsa",
        quantity: 1,
        unitCost: 100,
        subRecipeId: "base",
      },
    ],
  };
  const base = {
    ingredients: [
      known,
      { ingredientName: "Semillas", quantity: 10, unitCost: 0 },
    ],
  };
  const r = recipeCostStatus(parent, new Set(), new Map([["base", base]]));
  expect(r.ready).toBe(false);
  expect(r.issues).toContain("Salsa / Semillas: falta costo");
  expect(r.knownSubtotal).toBe(0);
});

it("no cuenta como subtotal conocido un costo histórico con equivalencia pendiente",()=>{
 const result=recipeCostStatus({ingredients:[known,{...known,ingredientName:'Salsa panna',unitCost:500,costReviewIssues:['Falta equivalencia: kg → L']}]});
 expect(result.ready).toBe(false);
 expect(result.knownSubtotal).toBeCloseTo(169.56818);
 expect(result.issues).toContain('Salsa panna: Falta equivalencia: kg → L');
});
