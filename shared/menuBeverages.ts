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

/** Kitchen dispatch differs from Beverage Cost: Cafetería also sells food. */
export function isBeverageForKitchen(item: {
  name?: string | null;
  categoryName?: string | null;
  isBeverage?: boolean | null;
  printInKitchen?: boolean | null;
}): boolean {
  if (typeof item.printInKitchen === "boolean") return !item.printInKitchen;
  const normalize = (value?: string | null) => (value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const category = normalize(item.categoryName);
  if (/^(cafeteria|cafes?|infusiones)(?: |$)/.test(category)) {
    const name = normalize(item.name);
    // A combined item containing food needs a preparation ticket as well.
    if (/\b(tostad[oa]s?|sandwich(?:es)?|medialunas?|croissants?|tortas?|tartas?|budin(?:es)?|alfajores?|pan(?:es)?|gallet(?:as|itas)|waffles?|pancakes?|huevos?)\b/.test(name)) return false;
    return isBeverageCategory({ name: item.name }) || /^(cafes?|cortados?|lagrimas?|te|tes|infusion(?:es)?|mate cocido|submarinos?|capu(?:c|cc|ch)inos?|cappuccinos?|expresos?|espressos?|lattes?|flat white|americanos?|macchiatos?|mocaccinos?|mochas?|frappes?|frappuccinos?|licuados?|batidos?|smoothies?|chocolatada|chocolate caliente)(?: |$)/.test(name);
  }
  return isBeverageCategory({ name: item.categoryName, isBeverage: item.isBeverage });
}
