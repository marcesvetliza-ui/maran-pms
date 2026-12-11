import { describe, it, expect } from "vitest";
import {
  chargeUnits,
  chargeUnitsForDisplay,
  expandChargeUnitCoverage,
  groupedChargeCoverage,
} from "./chargeUnits";
const c = {
  id: "parking",
  description: "Cochera (x2)",
  amount: "15000.00",
  category: "otros",
};
describe("folio charge units", () => {
  it("preserves the exact total and provides stable independent identities", () => {
    const rows = chargeUnits(c);
    expect(rows.map((r) => r.amount)).toEqual([7500, 7500]);
    expect(rows.map((r) => r.id)).toEqual([
      "charge-unit:parking:1",
      "charge-unit:parking:2",
    ]);
    expect(rows[0].description).toBe("Cochera · unidad 1 de 2");
    expect(
      chargeUnits({ ...c, description: "Agua (x3)", amount: "100" }).map(
        (r) => r.amount,
      ),
    ).toEqual([33.34, 33.33, 33.33]);
  });
  it("does not infer quantity from an amount or expand financial adjustments", () => {
    for (const description of [
      "Cochera",
      "Cena para dos",
      "Cochera (x0)",
      "Cochera (x99999)",
    ])
      expect(chargeUnits({ ...c, description })).toHaveLength(1);
    expect(chargeUnits({ ...c, category: "adjustment" })).toHaveLength(1);
  });
  it("uses the sold unit count for linked Hospitality charges even if the description is edited", () => {
    const rows = chargeUnits({
      ...c,
      description: "Media pensión corregida",
      amount: "100.00",
      hospitalityUnits: 3,
    });
    expect(rows.map((r) => r.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(rows[0].description).toBe("Media pensión corregida · unidad 1 de 3");
  });
  it("removes only the transferred unit from fiscal selection and preserves it in display history", () => {
    const transferred = {
      ...c,
      billingTransfers: [
        {
          unit: 2,
          amountCents: 750000,
          requestId: "request",
          targetChargeId: "target",
        },
      ],
    };
    expect(chargeUnits(transferred)).toMatchObject([
      { id: "charge-unit:parking:1", amount: 7500 },
    ]);
    expect(chargeUnitsForDisplay(transferred)).toMatchObject([
      { id: "charge-unit:parking:1", amount: 7500 },
      { id: "charge-unit:parking:2", amount: 7500, billingTransferred: true },
    ]);
  });
  it("preserves cents and exhausts fiscal capacity when all units were transferred", () => {
    const transfers = [
      { unit: 1, amountCents: 3334, requestId: "r", targetChargeId: "t1" },
      { unit: 3, amountCents: 3333, requestId: "r", targetChargeId: "t3" },
    ];
    expect(
      chargeUnits({
        ...c,
        description: "Cochera (x3)",
        amount: "100.00",
        billingTransfers: transfers,
      }),
    ).toMatchObject([{ id: "charge-unit:parking:2", amount: 33.33 }]);
    expect(
      chargeUnits({
        ...c,
        billingTransfers: [
          { ...transfers[0], amountCents: 750000 },
          { ...transfers[1], unit: 2, amountCents: 750000 },
        ],
      }),
    ).toEqual([]);
  });
  it("reserves historical grouped coverage after direct unit coverage and never loses excess", () => {
    const rows = chargeUnits(c);
    expect(
      expandChargeUnitCoverage(
        { parking: 7500, "charge-unit:parking:2": 7500 },
        rows,
      ),
    ).toEqual({ "charge-unit:parking:1": 7500, "charge-unit:parking:2": 7500 });
    expect(
      groupedChargeCoverage({ "charge-unit:parking:1": 7500 }, "parking"),
    ).toBe(7500);
    expect(
      Object.values(expandChargeUnitCoverage({ parking: 16000 }, rows)).reduce(
        (a, b) => a + b,
        0,
      ),
    ).toBe(16000);
  });
});
