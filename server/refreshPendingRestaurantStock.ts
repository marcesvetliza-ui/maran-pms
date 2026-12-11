import type { ConsumptionLine } from "./inventoryStockEngine";
type OrderLine = { menuItemId: string; quantity: number; status?: string };
const prefix = "Plato sin receta: ";
const review = (message: string) =>
  Object.assign(new Error(message), { statusCode: 409 });
/** Refresh only unresolved whole-sale lines. Resolved ingredient quantities are historical snapshots. */
export async function refreshPendingRestaurantStock(
  lines: ConsumptionLine[],
  orderItems: OrderLine[],
  menuItems: Array<{ id: string; name: string }>,
  plan: (
    items: Array<{ menuItemId: string; quantity: number }>,
  ) => Promise<ConsumptionLine[]>,
) {
  const active = orderItems.filter((i) => i.status !== "cancelled");
  const requested = new Map<string, number>();
  const result: ConsumptionLine[] = [];
  for (const line of lines) {
    if (line.itemId) {
      result.push(line);
      continue;
    }
    if (!line.name?.startsWith(prefix))
      throw review(
        "El pendiente incluye un ingrediente sin vínculo. Revisá su cantidad original antes de reintentar.",
      );
    const matches = menuItems.filter(
      (m) =>
        m.name === line.name!.slice(prefix.length) &&
        active.some((i) => i.menuItemId === m.id),
    );
    if (matches.length !== 1)
      throw review(
        "No se puede identificar de forma única el artículo original del pendiente. Requiere revisión en Inventario.",
      );
    const menuItemId = matches[0].id,
      quantity = Number(line.quantity);
    const total = (requested.get(menuItemId) || 0) + quantity;
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      total >
        active
          .filter((i) => i.menuItemId === menuItemId)
          .reduce((sum, i) => sum + Number(i.quantity), 0)
    )
      throw review(
        "La cantidad original ya no coincide con el pedido. Revisá las anulaciones antes de consumir.",
      );
    requested.set(menuItemId, total);
    const replacement = await plan([{ menuItemId, quantity }]);
    if (!replacement.length || replacement.some((l) => !l.itemId))
      throw review(
        "La receta o el vínculo de venta directa todavía tiene insumos sin vincular con Inventario.",
      );
    result.push(...replacement);
  }
  if (!result.length)
    throw review(
      "El pendiente no conserva sus renglones originales. Requiere revisión en Inventario.",
    );
  return result;
}
