import { describe, expect, it } from "vitest";
import {
  normalizeGroupPaymentRows,
  groupRetentionItems,
  splitGroupRetentions,
  GROUP_RETENTION_LABELS,
  groupRetentionTotals,
  groupRetentionLabel,
} from "./groupRetentions";

describe("Group payment retention detail", () => {
  it("uses the six labels and preserves unknown historical labels as plain text", () => {
    expect(groupRetentionLabel("thispys")).toBe("THISPYS");
    expect(groupRetentionLabel("constructor")).toBe("constructor");
  });
  it("reads every tax from detailed room notes and the parent's remainder without counting summaries twice", () => {
    const notes = {
      retencion: {
        tipo: "varias",
        monto: 12,
        detalle: [
          { tipo: "iibb", monto: 3 },
          { tipo: "suss", monto: 4 },
          { tipo: "thispys", monto: 5 },
        ],
      },
    };
    expect(
      groupRetentionTotals(
        [{ notes: JSON.stringify(notes) }, { notes: "Historical free text" }],
        [
          { tipo: "ganancias", monto: 6 },
          { tipo: "iva", monto: 7 },
          { tipo: "otros", monto: 8 },
        ],
      ),
    ).toEqual({ iibb: 3, suss: 4, thispys: 5, ganancias: 6, iva: 7, otros: 8 });
    expect(
      groupRetentionTotals([
        { notes: JSON.stringify({ retencion: { tipo: "iibb", monto: 10 } }) },
      ])?.iibb,
    ).toBe(10);
  });
  it("keeps all six taxes on one tender and preserves the legacy single-retention shape", () => {
    const items = Object.keys(GROUP_RETENTION_LABELS).map((tipo) => ({
      tipo,
      monto: 5,
    }));
    const input = [{ method: "transfer", amount: "70.00", retentions: items }];
    const rows = normalizeGroupPaymentRows(input);
    expect(rows[0].retention).toEqual({
      tipo: "varias",
      monto: 30,
      detalle: items,
    });
    expect(normalizeGroupPaymentRows(rows)).toEqual(rows);
    expect(input[0].retentions).toEqual(items);
    expect(groupRetentionItems(rows[0].retention)).toEqual(items);
    expect(
      normalizeGroupPaymentRows([
        {
          method: "cash",
          amount: "90",
          retention: { tipo: "iibb", monto: 10 },
        },
      ])[0].retention,
    ).toEqual({ tipo: "iibb", monto: 10 });
  });
  it("rejects unsupported taxes, invalid amounts, duplicate sources and mismatched aggregate snapshots", () => {
    for (const retentions of [
      [{ tipo: "unknown", monto: 5 }],
      [{ tipo: "iva", monto: -5 }],
      [{ tipo: "iva", monto: 0.001 }],
      [{ tipo: "iva", monto: true }],
      null,
    ]) {
      if (retentions === null) continue;
      expect(() =>
        normalizeGroupPaymentRows([
          { method: "cash", amount: "10", retentions },
        ]),
      ).toThrow();
    }
    expect(() =>
      normalizeGroupPaymentRows([
        {
          method: "cash",
          amount: "10",
          retention: { tipo: "iibb", monto: 1 },
          retentions: [],
        },
      ]),
    ).toThrow(/una sola vez/);
    expect(() =>
      normalizeGroupPaymentRows([
        {
          method: "cash",
          amount: "10",
          retention: {
            tipo: "varias",
            monto: 50,
            detalle: [{ tipo: "iva", monto: 1 }],
          },
        },
      ]),
    ).toThrow(/no coincide/);
    expect(() =>
      normalizeGroupPaymentRows([
        {
          method: "cuenta_corriente",
          amount: "10",
          retentions: [{ tipo: "suss", monto: 1 }],
        },
      ]),
    ).toThrow(/Cuenta Corriente/);
  });
  it("preserves each type and destination's cents without negative net amounts", () => {
    for (let size = 1; size <= 8; size++) {
      const gross = Array.from({ length: size }, (_, i) => i + 1);
      const items = [
        { tipo: "iva", monto: 0.01 },
        ...(size > 1 ? [{ tipo: "suss", monto: 0.01 }] : []),
      ];
      const retention = normalizeGroupPaymentRows([
        { method: "cash", amount: "0", retentions: items },
      ])[0].retention;
      const shares = splitGroupRetentions(retention, gross);
      for (const item of items)
        expect(
          shares
            .flat()
            .filter((r) => r.tipo === item.tipo)
            .reduce((s, r) => s + Math.round(r.monto * 100), 0),
        ).toBe(Math.round(item.monto * 100));
      shares.forEach((share, i) =>
        expect(
          share.reduce((s, r) => s + Math.round(r.monto * 100), 0),
        ).toBeLessThanOrEqual(gross[i]),
      );
    }
  });
});
