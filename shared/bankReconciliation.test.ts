import { describe, it, expect } from "vitest";
import {
  cents,
  money,
  parseBankAmount,
  parseBankCsv,
  normalizedStatement,
  type BankImportInput,
} from "./bankReconciliation";
const input = (csv: string): BankImportInput => ({
  requestId: "23bafc87-9fca-4144-8643-3b59a6e941c7",
  account: "Banco prueba",
  currency: "ARS",
  filename: "prueba.csv",
  csv,
  delimiter: ";",
  decimal: ",",
  dateFormat: "dmy",
  columns: {
    date: 0,
    description: 1,
    reference: 2,
    amount: 3,
    credit: null,
    debit: null,
  },
});
describe("Extractos: formato explícito, fechas civiles y centavos", () => {
  it.each([
    ["1.234,56", ",", "1234.56"],
    ["1,234.56", ".", "1234.56"],
    ["(12,30)", ",", "-12.30"],
    ["$ 1.000", ",", "1000.00"],
    ["-0.01", ".", "-0.01"],
  ])("interpreta %s con decimal %s", (s, d, expected) =>
    expect(parseBankAmount(s, d as any)).toBe(expected),
  );
  it.each(["1.23,45", "1,234", "12.1234", "1e3", "NaN", "1.000.00"])(
    "rechaza un importe ambiguo %s",
    (s) => expect(() => parseBankAmount(s, ",")).toThrow(),
  );
  it("conserva centavos negativos sin aritmética de punto flotante", () => {
    expect(cents("12.30") + cents("-0.01")).toBe(1229);
    expect(money(-1)).toBe("-0.01");
  });
  it("admite BOM, celdas entre comillas, comillas escapadas y saltos internos", () =>
    expect(
      parseBankCsv('\uFEFFA;B\r\n"uno;dos";"otra ""cita""\nacá"\r\n', ";"),
    ).toEqual([
      ["A", "B"],
      ["uno;dos", 'otra "cita"\nacá'],
    ]));
  it("no acepta comillas mal cerradas ni columnas excedidas", () => {
    expect(() => parseBankCsv('A;B\n"uno;dos', ";")).toThrow();
    expect(() => parseBankCsv('A;B\n"uno"resto;2', ";")).toThrow();
  });
  it("señala fechas imposibles y filas desalineadas sin importar parcialmente", () => {
    const r = normalizedStatement(
      input(
        "Fecha;Detalle;Ref;Importe\n31/02/2026;mal;1;1,00\n01/11/2026;bien;2;2,50\n03/11/2026;mal;3",
      ),
    );
    expect(r.rows).toHaveLength(1);
    expect(r.errors).toHaveLength(2);
    expect(r.rows[0].date).toBe("2026-11-01");
  });
  it("interpreta créditos y débitos sin restar signos dos veces", () => {
    const i = input(
      "Fecha;Detalle;Ref;Crédito;Débito\n01/11/2026;Crédito;1;100,50;\n02/11/2026;Débito;2;;20,25\n03/11/2026;Inválido;3;5;7",
    );
    i.columns = { ...i.columns, amount: null, credit: 3, debit: 4 };
    const p = normalizedStatement(i);
    expect(p.rows.map((r) => r.amount)).toEqual(["100.50", "-20.25"]);
    expect(p.errors).toHaveLength(1);
  });
  it("exige columnas distintas y con encabezado", () => {
    const i = input("F;D\n01/11/2026;100");
    i.columns = {
      date: 0,
      description: 1,
      amount: 1,
      reference: null,
      credit: null,
      debit: null,
    };
    expect(() => normalizedStatement(i)).toThrow("distinta");
  });
  it("conserva operaciones idénticas del mismo archivo para distinguir ocurrencias", () =>
    expect(
      normalizedStatement(
        input(
          "Fecha;Detalle;Ref;Importe\n01/11/2026;Crédito;;100,00\n01/11/2026;Crédito;;100,00",
        ),
      ).rows,
    ).toHaveLength(2));
});
