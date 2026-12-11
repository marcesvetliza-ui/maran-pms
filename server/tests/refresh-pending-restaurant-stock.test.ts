import { it, expect, vi } from "vitest";
import { refreshPendingRestaurantStock as refresh } from "../refreshPendingRestaurantStock";
const missing = { itemId: null, quantity: 1, name: "Plato sin receta: Agua" };
const old = { itemId: "other", quantity: 0.25, unit: "litro", name: "Aceite" };
const menu = [
  { id: "water", name: "Agua" },
  { id: "new", name: "Postre" },
];
it("actualiza sólo el vínculo pendiente con su cantidad histórica y conserva los ingredientes ya resueltos", async () => {
  const plan = vi.fn(async () => [
    { itemId: "bottle", quantity: 1, unit: "unidad" },
  ]);
  const result = await refresh(
    [missing, old],
    [
      { menuItemId: "water", quantity: 3 },
      { menuItemId: "new", quantity: 4 },
    ],
    menu,
    plan,
  );
  expect(plan).toHaveBeenCalledExactlyOnceWith([
    { menuItemId: "water", quantity: 1 },
  ]);
  expect(result).toEqual([
    { itemId: "bottle", quantity: 1, unit: "unidad" },
    old,
  ]);
});
it("rechaza nombres ambiguos, anulaciones y cantidades que exceden el pedido", async () => {
  const plan = vi.fn();
  await expect(
    refresh(
      [missing],
      [
        { menuItemId: "water", quantity: 1 },
        { menuItemId: "same", quantity: 1 },
      ],
      [...menu, { id: "same", name: "Agua" }],
      plan,
    ),
  ).rejects.toThrow(/única/);
  await expect(
    refresh(
      [missing],
      [{ menuItemId: "water", quantity: 1, status: "cancelled" }],
      menu,
      plan,
    ),
  ).rejects.toThrow();
  await expect(
    refresh(
      [missing, missing],
      [{ menuItemId: "water", quantity: 1 }],
      menu,
      plan.mockResolvedValue([{ itemId: "x", quantity: 1 }]),
    ),
  ).rejects.toThrow(/cantidad original/);
});
it("no interpreta la cantidad de un ingrediente como cantidad de platos ni consume recetas sin resolver", async () => {
  const plan = vi.fn();
  await expect(
    refresh(
      [{ itemId: null, name: "Sal", quantity: 10 }],
      [{ menuItemId: "water", quantity: 1 }],
      menu,
      plan,
    ),
  ).rejects.toThrow(/ingrediente/);
  expect(plan).not.toHaveBeenCalled();
  plan.mockResolvedValue([missing]);
  await expect(
    refresh([missing], [{ menuItemId: "water", quantity: 1 }], menu, plan),
  ).rejects.toThrow(/insumos sin vincular/);
});
