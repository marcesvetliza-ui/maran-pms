import { describe, expect, it } from "vitest";
import { explainArcaRejection } from "./arcaRejection";

describe("ARCA rejection guidance", () => {
  it("preserves the padron rejection and distinguishes homologation from production", () => {
    const original =
      "10015: DocTipo: 80, DocNro no se encuentra registrado en los padrones de AFIP";
    const test = explainArcaRejection(original, "homologacion")!;
    expect(test).toMatchObject({
      code: "10015",
      environment: "homologacion",
      original,
    });
    expect(test.explanation).toContain("no determina su validez en producción");
    expect(test.explanation).toContain("CUIT y la condición IVA reales");
    expect(
      explainArcaRejection(original, "produccion")!.explanation,
    ).not.toContain("homologación");
  });
  it("does not confuse a tax condition error with an absent tax ID", () => {
    expect(
      explainArcaRejection("10243: condición incompatible", "homologacion")!
        .explanation,
    ).toContain("tipo de comprobante");
    expect(explainArcaRejection("Un error nuevo de ARCA")!.original).toBe(
      "Un error nuevo de ARCA",
    );
    expect(explainArcaRejection(null)).toBeNull();
  });
});
