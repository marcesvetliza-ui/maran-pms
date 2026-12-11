import { describe, it, expect } from "vitest";
import { isBeverageCategory } from "./menuBeverages";
describe("Clasificación de bebidas para comandas", () => {
  it.each([
    "Bebidas sin Alcohol",
    "BEBIDAS CON ALCOHOL",
    "Vinos de Ríos",
    "Cervezas",
    "Espumantes",
    "Cafetería",
    "Café e infusiones",
    "Tragos de autor",
    "Gaseosas",
    "Jugos",
  ])("reconoce la categoría antigua %s sin depender del flag", (name) =>
    expect(isBeverageCategory({ name, isBeverage: false })).toBe(true),
  );
  it.each([
    "Platos principales",
    "Entradas",
    "Postres",
    "Helados",
    "Pastas",
    "Salsas con vino",
  ])("conserva alimentos de %s", (name) =>
    expect(isBeverageCategory({ name, isBeverage: false })).toBe(false),
  );
  it("respeta una categoría personalizada marcada como bebida", () =>
    expect(
      isBeverageCategory({ name: "Selección del bar", isBeverage: true }),
    ).toBe(true));
});
