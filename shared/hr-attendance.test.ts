import { describe, it, expect } from "vitest";
import {
  attendanceSummary,
  effectivePunches,
  parseClockCsv,
  contractInput,
  shiftInput,
} from "./hr-attendance";
const p = (id: string, at: string, direction: "in" | "out") => ({
  id,
  employeeId: "one",
  at,
  direction,
});
const start = Date.parse("2026-12-01T00:00:00-03:00"),
  end = start + 86400000,
  now = start + 12 * 3600000;
describe("Asistencia RRHH", () => {
  it("cuenta turnos nocturnos dentro de cada día y múltiples tramos", () => {
    const punches = [
      p("a", "2026-11-30T22:00:00-03:00", "in"),
      p("b", "2026-12-01T06:00:00-03:00", "out"),
      p("c", "2026-12-01T08:00:00-03:00", "in"),
      p("d", "2026-12-01T10:00:00-03:00", "out"),
    ];
    expect(attendanceSummary(punches, start, end, now)).toMatchObject({
      minutes: 480,
      present: false,
      anomalies: [],
    });
    expect(
      attendanceSummary(punches, start - 86400000, start, now).minutes,
    ).toBe(120);
  });
  it("no inventa salidas ni presencia ante entradas repetidas", () => {
    const s = attendanceSummary(
      [
        p("a", "2026-12-01T08:00:00-03:00", "in"),
        p("b", "2026-12-01T09:00:00-03:00", "in"),
      ],
      start,
      end,
      now,
    );
    expect(s.present).toBe(false);
    expect(s.anomalies).toContain("Ingreso repetido sin salida");
    expect(s.minutes).toBe(0);
  });
  it("marca ingresos viejos, salidas huérfanas y no procesa el futuro", () => {
    expect(
      attendanceSummary(
        [p("old", "2026-11-29T08:00:00-03:00", "in")],
        start,
        end,
        now,
      ).present,
    ).toBe(false);
    expect(
      attendanceSummary(
        [p("out", "2026-12-01T08:00:00-03:00", "out")],
        start,
        end,
        now,
      ).anomalies,
    ).toHaveLength(1);
    expect(
      attendanceSummary(
        [p("future", "2026-12-01T13:00:00-03:00", "in")],
        start,
        end,
        now,
      ).minutes,
    ).toBe(0);
  });
  it("conserva originales y aplica sólo correcciones aprobadas", () => {
    const original = [p("a", "2026-12-01T08:00:00-03:00", "in")];
    const correction = {
      id: "b",
      employeeId: "one",
      targetId: "a",
      at: "2026-12-01T09:00:00-03:00",
      direction: "in" as const,
      state: "pendiente",
    };
    expect(effectivePunches(original, [correction])).toEqual(original);
    expect(
      effectivePunches(original, [{ ...correction, state: "aprobada" }])[0].id,
    ).toBe("b");
    expect(original[0].id).toBe("a");
    expect(
      effectivePunches(original, [{ ...correction, state: "revocada" }]),
    ).toEqual(original);
  });
  it("no termina contratos ni acepta períodos invertidos", () => {
    expect(
      contractInput.safeParse({
        kind: "Extra",
        startsOn: "2027-01-01",
        endsOn: "2026-12-31",
        position: "",
      }).success,
    ).toBe(false);
    expect(
      shiftInput.safeParse({
        startsAt: "2026-12-01T22:00:00-03:00",
        endsAt: "2026-12-02T06:00:00-03:00",
      }).success,
    ).toBe(true);
  });
});
const config = {
  delimiter: ";" as const,
  code: "codigo",
  at: "fecha_hora",
  direction: "movimiento",
  inValue: "Entrada",
  outValue: "Salida",
  dateFormat: "ymd" as const,
};
describe("CSV del fichador", () => {
  it("lee BOM, campos entre comillas, CRLF y normaliza códigos sin perder ceros", () => {
    const parsed = parseClockCsv(
      '\ufeffcodigo;fecha_hora;movimiento;nota\r\n"001";"2026-12-01 08:00:00";Entrada;"Una nota; con\ncontinuación"',
      config,
    );
    expect(parsed[0]).toMatchObject({
      code: "001",
      direction: "in",
      at: "2026-12-01T08:00:00-03:00",
    });
    expect(parsed[0].externalId).toBe("001|2026-12-01T11:00:00.000Z|in");
  });
  it("rechaza encabezados repetidos, fechas imposibles y dirección ambigua", () => {
    for (const text of [
      "codigo;codigo;movimiento\n1;2;Entrada",
      "codigo;fecha_hora;movimiento\n1;2026-02-30 08:00:00;Entrada",
      "codigo;fecha_hora;movimiento\n1;2026-12-01 08:00:00;X",
    ])
      expect(() => parseClockCsv(text, config)).toThrow();
    expect(() =>
      parseClockCsv(
        "codigo;fecha_hora;movimiento\n1;2026-12-01 08:00:00;Entrada",
        { ...config, inValue: "Entrada", outValue: "Entrada" },
      ),
    ).toThrow();
  });
  it("la clave de importación es estable aunque se reordenen las filas", () => {
    const header = "codigo;fecha_hora;movimiento\n",
      a = "1;2026-12-01 08:00:00;Entrada",
      b = "1;2026-12-01 12:00:00;Salida";
    expect(
      parseClockCsv(header + a + "\n" + b, config)
        .map((r) => r.externalId)
        .sort(),
    ).toEqual(
      parseClockCsv(header + b + "\n" + a, config)
        .map((r) => r.externalId)
        .sort(),
    );
  });
});
