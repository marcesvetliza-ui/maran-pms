/** Legacy categories often predate the explicit Beverage Cost flag. */
export function isBeverageCategory(category: {
  name?: string | null;
  isBeverage?: boolean | null;
}): boolean {
  if (category.isBeverage === true) return true;
  const name = (category.name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return (
    /^(bebidas?|cervezas?|vinos?|espumantes?|tragos?|cocktails?|cocteles?|gaseosas?|jugos?|aguas?)(?: |$)/.test(
      name,
    ) || /^(cafeteria|cafes?|infusiones)(?: e infusiones| y cafes)?$/.test(name)
  );
}
