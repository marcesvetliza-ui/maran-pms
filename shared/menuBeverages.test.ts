import { describe, it, expect } from "vitest";
import { isBeverageCategory, isBeverageForKitchen } from "./menuBeverages";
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

describe("Cafetería separa alimentos de bebidas para cocina",()=>{
  it.each(["Tostado vegetariano","Tostado de jamón y queso en pan ÁRABE","Tostado en pan de miga","Tostada con mermelada, DDL o queso crema","Medialuna","Especial de la casa","Café con tostadas"])("envía el alimento %s aunque la categoría esté marcada bebida",name=>{
    for(const isBeverage of [false,true])expect(isBeverageForKitchen({name,categoryName:"Cafetería",isBeverage})).toBe(false);
  });
  it.each(["Café chico","Café con leche","Cortado doble","Lágrima","Té negro","Mate cocido","Submarino","Capuchino","Cappuccino","Flat white","Latte","Licuado de banana","Agua mineral","Jugo de naranja"])("mantiene %s fuera de la comanda a cocina",name=>{
    for(const isBeverage of [false,true])expect(isBeverageForKitchen({name,categoryName:"Cafetería",isBeverage})).toBe(true);
  });
  it("prioriza la decisión explícita por artículo y conserva otras categorías",()=>{
    expect(isBeverageForKitchen({name:'Café',categoryName:'Cafetería',printInKitchen:true})).toBe(false);
    expect(isBeverageForKitchen({name:'Tostado',categoryName:'Cafetería',printInKitchen:false})).toBe(true);
    expect(isBeverageForKitchen({name:'Especial',categoryName:'Vinos',isBeverage:false})).toBe(true);
    expect(isBeverageForKitchen({name:'Plato',categoryName:'Comidas',isBeverage:false})).toBe(false);
  });
});
