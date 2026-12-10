import { describe, it, expect } from "vitest";
import {
  closePeriod,
  closeRange,
  canonicalClose,
  compareFinancialClose,
  type ClosePayload,
} from "./monthlyFinancialClose";
const payload = (): ClosePayload => ({
  schemaVersion: 1,
  period: "2026-11",
  from: "2026-11-01",
  to: "2026-11-30",
  currency: "ARS",
  provisional: false,
  managementReport: {},
  sections: [
    {
      id: "sales",
      label: "Facturación",
      criterion: "Por emisión",
      warnings: [],
      metrics: [
        { key: "total", label: "Total", value: "100.00", unit: "money" },
      ],
      evidence: [
        {
          id: "1",
          label: "FA 1",
          date: "2026-11-05",
          amount: "100.00",
          status: "emitida",
          fingerprint: "a".repeat(64),
        },
      ],
    },
  ],
});
describe("Versiones mensuales: períodos y diferencias trazables", () => {
  it.each([
    ["2024-02", "2024-02-29"],
    ["2026-02", "2026-02-28"],
    ["2026-11", "2026-11-30"],
    ["2026-12", "2026-12-31"],
  ])("calcula el mes civil %s sin depender de zona horaria", (month, last) =>
    expect(closeRange(month).to).toBe(last),
  );
  it.each(["2026-00", "2026-13", "26-11", "2026-2", "2026-11-01", "../2026"])(
    "rechaza un período inválido %s",
    (period) => expect(closePeriod.safeParse(period).success).toBe(false),
  );
  it("normaliza el orden de objetos y conserva el orden de filas", () => {
    expect(canonicalClose({ b: 2, a: 1 })).toBe(canonicalClose({ a: 1, b: 2 }));
    expect(canonicalClose([1, 2])).not.toBe(canonicalClose([2, 1]));
  });
  it("no considera cambios el orden de claves que PostgreSQL JSONB reescribe", () => {
    const a = payload(),
      b = JSON.parse(JSON.stringify(a));
    b.sections[0].metrics[0] = {
      unit: "money",
      value: "100.00",
      label: "Total",
      key: "total",
    };
    expect(compareFinancialClose(a, b)).toEqual([]);
  });
  it("detecta una modificación de origen aunque el total se compense", () => {
    const a = payload(),
      b = payload();
    b.sections[0].evidence[0].fingerprint = "b".repeat(64);
    const [diff] = compareFinancialClose(a, b);
    expect(diff.metrics).toHaveLength(0);
    expect(diff.records[0]).toMatchObject({
      id: "1",
      change: "changed",
      before: "100.00",
      after: "100.00",
    });
  });
  it("identifica documentos retirados y reemplazos del mismo importe por ID", () => {
    const a = payload(),
      b = payload();
    b.sections[0].evidence = [
      {
        ...b.sections[0].evidence[0],
        id: "2",
        label: "FA 2",
        fingerprint: "b".repeat(64),
      },
    ];
    expect(compareFinancialClose(a, b)[0].records.map((r) => r.change)).toEqual(
      ["removed", "added"],
    );
  });
  it("conserva por separado cambios de cifras, criterios y observaciones", () => {
    const a = payload(),
      b = payload();
    b.sections[0].metrics[0].value = "120.00";
    b.sections[0].criterion = "Nuevo criterio";
    b.sections[0].warnings = ["Pendiente"];
    expect(compareFinancialClose(a, b)[0]).toMatchObject({
      metrics: [{ before: "100.00", after: "120.00" }],
      criterionChanged: true,
      warningsChanged: true,
    });
  });
});
