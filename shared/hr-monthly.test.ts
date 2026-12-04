import { expect, it } from "vitest";
import {
  canonicalMonthly,
  isReviewed,
  monthlyCsv,
  monthlyDifferences,
  monthRange,
  noteDaysInMonth,
  studyNotes,
  type MonthlyPerson,
  type MonthlyData,
} from "./hr-monthly";
const p: MonthlyPerson = {
  id: "e",
  name: "=Ejemplo",
  fileNumber: "0001",
  sector: "Spa",
  modality: null,
  hiredOn: null,
  endedOn: null,
  sourceHash: "hash",
  days: [
    {
      date: "2026-11-01",
      minutes: 90,
      punchCount: 2,
      plannedMinutes: 120,
      anomalies: [],
    },
  ],
  notes: [
    {
      id: "n",
      type: "Licencia",
      kind: "solicitud",
      state: "aprobada",
      startOn: "2026-10-30",
      endOn: "2026-11-04",
      description: "Motivo privado",
      confidential: true,
      approved: true,
      vacation: { period: 2026, restBefore: 1, restAfter: 1 },
    },
  ],
  pendingCorrections: 0,
  check: null,
};
const month: MonthlyData = {
  period: "2026-11",
  from: "2026-11-01",
  to: "2026-11-30",
  generatedAt: "2026-12-01T00:00:00Z",
  people: [p],
  fingerprint: "f",
};
it("delimita meses y francos en los extremos al distribuir vacaciones entre períodos", () => {
  expect(monthRange("2024-02")).toEqual({
    from: "2024-02-01",
    to: "2024-02-29",
  });
  expect(monthRange("2026-12").to).toBe("2026-12-31");
  expect(() => monthRange("2026-13")).toThrow();
  expect(noteDaysInMonth(p.notes[0], month.from, month.to)).toEqual({
    absence: 4,
    vacation: 3,
  });
  expect(noteDaysInMonth(p.notes[0], "2026-12-01", "2026-12-31")).toEqual({
    absence: 0,
    vacation: 0,
  });
});
it("excluye pendientes y anotaciones no validadas, y deja de usar una revisión desactualizada", () => {
  const x = structuredClone(p);
  x.notes.push(
    { ...x.notes[0], id: "r", state: "registrada", approved: false },
    { ...x.notes[0], id: "pending", state: "pendiente", approved: false },
  );
  expect(studyNotes(x).map((n) => n.id)).toEqual(["n"]);
  x.check = {
    sourceHash: "hash",
    version: 1,
    reviewed: true,
    comment: "",
    selectedNotes: [
      { id: "r", studyText: "Referencia administrativa" },
      { id: "pending", studyText: "No incluir" },
    ],
    reviewer: "RRHH",
    reviewedAt: "2026-12-01",
  };
  expect(isReviewed(x)).toBe(true);
  expect(studyNotes(x).map((n) => n.id)).toEqual(["n", "r"]);
  x.sourceHash = "cambio";
  expect(isReviewed(x)).toBe(false);
  expect(studyNotes(x).map((n) => n.id)).toEqual(["n"]);
});
it("exporta una versión reproducible con separador de Excel, fórmulas neutralizadas y sin motivos médicos automáticos", () => {
  const notes = monthlyCsv(month, "notes", 2);
  expect(notes).toContain("Licencia");
  expect(notes).not.toContain("Motivo privado");
  expect(notes).toContain("' =Ejemplo".replace("' ", "'"));
  const summary = monthlyCsv(month, "summary", 2);
  expect(summary.startsWith("\ufeff")).toBe(true);
  expect(summary).toContain('"1,50"');
  expect(summary).toContain('"2026-11";"2"');
  expect(monthlyCsv(month, "attendance", 2)).toContain('"90";"2";"120"');
});
it("compara versiones sin falsos cambios por el orden de claves de JSONB", () => {
  const next = JSON.parse(canonicalMonthly(month));
  expect(monthlyDifferences(month, next)).toEqual([]);
  next.people[0].sourceHash = "changed";
  expect(monthlyDifferences(month, next)[0].changes).toContain(
    "Cambios en datos, asistencia o novedades",
  );
  expect(
    monthlyDifferences({ ...month, people: [] }, month)[0].changes,
  ).toEqual(["Incorporado al período"]);
});

it("una anotación de horario o un certificado no se convierte en días de ausencia", () => {
  const m = structuredClone(month);
  m.people[0].notes[0] = {
    ...m.people[0].notes[0],
    type: "Cambio de horario",
    vacation: undefined,
    confidential: false,
  };
  const csv = monthlyCsv(m, "notes", 1);
  expect(csv).toContain('"2026-11-01";"2026-11-04";"4";"";"";""');
});
