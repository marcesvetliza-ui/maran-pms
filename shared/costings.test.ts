import { describe, it, expect } from "vitest";
import {
  calculateCosting,
  emptyCosting,
  costingDocumentSchema,
  type CostingDocument,
  type CostingLine,
} from "./costings";
const row = (patch: Partial<CostingLine> = {}): CostingLine => ({
  key: crypto.randomUUID(),
  categoryId: "food",
  categoryName: "Cocina",
  catalogItemId: null,
  name: "Menú",
  mode: "per_person",
  quantity: "1",
  multiplier: "1",
  unit: "unidad",
  unitCost: "100",
  taxTreatment: "effective",
  costVatPercent: "21",
  ...patch,
});
const document = (patch: Partial<CostingDocument> = {}): CostingDocument => ({
  ...emptyCosting(),
  title: "Cena",
  people: 120,
  lines: [row()],
  ...patch,
});
describe("independent costings: exact money and distinct pricing bases", () => {
  it("multiplies staff and days, prorates fixed costs and keeps category totals", () => {
    const d = document({
      lines: [
        row({ unitCost: "16050" }),
        row({
          categoryId: "staff",
          categoryName: "Personal",
          mode: "quantity",
          quantity: "5",
          multiplier: "2",
          unitCost: "52200",
        }),
        row({
          categoryId: "venue",
          categoryName: "Salón",
          mode: "fixed",
          unitCost: "1000000",
        }),
      ],
    });
    const result = calculateCosting(d);
    expect(result.costCents).toBe(344800000);
    expect(result.categories.find((c) => c.id === "staff")).toMatchObject({
      costCents: 52200000,
      perPersonCents: 435000,
    });
    expect(result.costPerPersonCents).toBe(2873333);
  });
  it("reproduces the agreed Christmas scenario, corrected staff and manual final price", () => {
    const personnel = [
      ["5", "52200"],
      ["4", "55000"],
      ["3", "55000"],
      ["2", "52200"],
      ["2", "49800"],
    ].map(([quantity, unitCost]) =>
      row({
        mode: "quantity",
        quantity,
        unitCost,
        categoryId: "staff",
        categoryName: "Personal",
      }),
    );
    const result = calculateCosting(
      document({
        lines: [
          row({ unitCost: "28300" }),
          ...personnel,
          row({ mode: "fixed", unitCost: "3125000" }),
        ],
        target: "40000",
        manualFinalPrice: "115000",
      }),
    );
    expect(result).toMatchObject({
      costCents: 737100000,
      costPerPersonCents: 6142500,
      suggestedPriceCents: 12272425,
      finalPriceCents: 11500000,
      grossSaleCents: 1380000000,
      netSaleCents: 1140495868,
      profitCents: 403395868,
    });
  });
  it("distinguishes percentage markup from a margin on net selling price", () => {
    const base = document({ people: 1, saleVatPercent: "0", target: "25" });
    expect(
      calculateCosting({ ...base, pricingMode: "markup" }).suggestedPriceCents,
    ).toBe(12500);
    expect(
      calculateCosting({ ...base, pricingMode: "margin" }).suggestedPriceCents,
    ).toBe(13333);
    expect(
      costingDocumentSchema.safeParse({
        ...base,
        pricingMode: "margin",
        target: "100",
      }).success,
    ).toBe(false);
  });
  it("deducts recoverable included VAT once, and applies selling VAT once", () => {
    const d = document({
      people: 1,
      lines: [row({ unitCost: "121", taxTreatment: "recoverable" })],
      pricingMode: "markup",
      target: "50",
    });
    expect(calculateCosting(d)).toMatchObject({
      enteredCostCents: 12100,
      costCents: 10000,
      suggestedPriceCents: 18150,
      netSaleCents: 15000,
      profitCents: 5000,
      saleVatCents: 3150,
    });
    expect(
      calculateCosting({ ...d, lines: [row({ unitCost: "121" })] }).costCents,
    ).toBe(12100);
  });
  it("preserves unknown costs, allows explicit zero and never calls a partial result complete", () => {
    expect(
      calculateCosting(document({ lines: [row({ unitCost: null })] })),
    ).toMatchObject({ complete: false, pending: 1 });
    expect(
      calculateCosting(document({ lines: [row({ unitCost: "0" })] })),
    ).toMatchObject({ complete: true, pending: 0, costCents: 0 });
    expect(calculateCosting(document({ lines: [] })).complete).toBe(false);
  });
  it("prices independent packages without dividing their selling price by the guest count", () => {
    expect(
      calculateCosting(
        document({
          people: 20,
          saleUnit: "package",
          saleQuantity: 10,
          target: "120000",
          lines: [
            row({
              mode: "quantity",
              quantity: "10",
              multiplier: "2",
              unitCost: "90000",
            }),
            row({ unitCost: "43500" }),
          ],
        }),
      ),
    ).toMatchObject({
      costCents: 267000000,
      costPerSaleUnitCents: 26700000,
      saleUnits: 10,
      suggestedPriceCents: 46827000,
    });
  });
  it("keeps zero selling prices and losses explicit", () => {
    expect(
      calculateCosting(document({ people: 1, manualFinalPrice: "0" })),
    ).toMatchObject({
      finalPriceCents: 0,
      profitCents: -10000,
      marginPercent: null,
    });
  });
  it("handles decimal quantities and recovery rounding at line level", () => {
    expect(
      calculateCosting(
        document({
          people: 1,
          lines: [
            row({
              mode: "quantity",
              quantity: "0.125",
              multiplier: "3",
              unitCost: "12.34",
            }),
          ],
        }),
      ).costCents,
    ).toBe(463);
    expect(
      calculateCosting(
        document({
          people: 1,
          lines: [
            row({
              mode: "quantity",
              quantity: "3",
              unitCost: "0.01",
              taxTreatment: "recoverable",
            }),
          ],
        }),
      ).costCents,
    ).toBe(2);
  });
  it("rejects invalid inputs, overflow and accidental duplicate row identities", () => {
    const r = row();
    for (const patch of [
      { people: 0 },
      { saleQuantity: 0 },
      { lines: [r, r] },
      { lines: [row({ unitCost: "-1" })] },
      { saleVatPercent: "101" },
      { lines: [row({ mode: "fixed", quantity: "2" })] },
    ])
      expect(
        costingDocumentSchema.safeParse(document(patch as any)).success,
      ).toBe(false);
    expect(() =>
      calculateCosting(
        document({
          lines: [
            row({
              quantity: "999999",
              multiplier: "999999",
              unitCost: "999999999",
            }),
          ],
        }),
      ),
    ).toThrow(/máximo/);
    expect(
      costingDocumentSchema.safeParse({
        ...document(),
        quoteId: "not-accepted",
      }).success,
    ).toBe(false);
  });
});
