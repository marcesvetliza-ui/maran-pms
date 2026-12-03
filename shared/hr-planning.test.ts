import { describe, expect, it } from "vitest";
import {
  calendarDays,
  compensationCost,
  compensationInput,
  parseMoney,
  planningImportInput,
  vacationAccountInput,
  vacationDays,
  vacationTotals,
} from "./hr-planning";

const meta = { period: 2026, restBefore: 1, restAfter: 1 };
const account = { assignedDays: 14, carriedDays: 0, openingUsedDays: 0 };
const note = { startOn: "2027-03-08", endOn: "2027-03-23", vacation: meta };
describe("Vacaciones: período, corridos y francos anexos", () => {
  it("cuenta ambos extremos y descuenta sólo los francos explícitos", () => {
    expect(calendarDays(note.startOn, note.endOn)).toBe(16);
    expect(vacationDays(note.startOn, note.endOn, meta)).toBe(14);
    expect(
      vacationDays(note.startOn, note.endOn, { restBefore: 0, restAfter: 0 }),
    ).toBe(16);
    expect(calendarDays("2028-02-28", "2028-03-01")).toBe(3);
  });
  it("reserva saldo 2026 para una ausencia en 2027, sin marcarla tomada anticipadamente", () => {
    expect(
      vacationTotals(account, [{ ...note, state: "registrada" }], "2026-12-03"),
    ).toMatchObject({ taken: 0, planned: 14, available: 0 });
    expect(
      vacationTotals(account, [{ ...note, state: "aprobada" }], "2027-04-01"),
    ).toMatchObject({ taken: 14, planned: 0, available: 0 });
  });
  it("solicitar no descuenta; aprobar descuenta y anular libera sin eliminar historial", () => {
    expect(
      vacationTotals(account, [{ ...note, state: "pendiente" }], "2026-12-03"),
    ).toMatchObject({ requested: 14, available: 14 });
    expect(
      vacationTotals(account, [{ ...note, state: "anulada" }], "2026-12-03"),
    ).toMatchObject({ planned: 0, available: 14 });
    expect(
      vacationTotals(account, [{ ...note, state: "cerrada" }], "2026-12-03")
        .available,
    ).toBe(0);
  });
  it("conserva ajustes y muestra exceso sin impedir registrar la operación", () => {
    expect(
      vacationAccountInput.parse({
        period: 2026,
        ...account,
        reason: "Según planilla",
      }).assignedDays,
    ).toBe(14);
    expect(
      vacationTotals(
        { ...account, carriedDays: 2, openingUsedDays: 4 },
        [{ ...note, state: "registrada" }],
        "2026-12-03",
      ).available,
    ).toBe(-2);
  });
});
const level = {
  level: 1,
  basic: "1000.00",
  service: "120.00",
  attendance: "100.00",
  food: "90.00",
  gross: "1310.00",
  employeeDeductions: "210.00",
  net: "1100.00",
  commonHour: "6.25",
  eventHour: "8.50",
};
describe("Escalas: referencia y costo declarado", () => {
  it("mantiene independiente la hora de la escala y nunca suma los aportes del trabajador", () => {
    const monthly = compensationInput.parse({
      effectiveOn: "2026-11-01",
      level: 1,
      basis: "monthly",
      reason: "Asignación",
    });
    expect(compensationCost(level, monthly)).toEqual({
      rate: "1310.00",
      base: "1310.00",
      withExtras: "1310.00",
      estimatedCost: null,
    });
    expect(
      compensationCost(level, {
        ...monthly,
        extra: "10.00",
        employerCharges: "100.00",
      }).estimatedCost,
    ).toBe("1420.00");
    expect(
      compensationCost(level, {
        ...monthly,
        basis: "common_hour",
        hours: "2.50",
      }).base,
    ).toBe("15.63");
    expect(
      compensationCost(level, { ...monthly, basis: "event_hour", hours: null })
        .base,
    ).toBeNull();
  });
  it("interpreta importes argentinos y evita deriva de coma flotante", () => {
    expect(parseMoney("1.234.567,89")).toBe("1234567.89");
    expect(parseMoney("6.25")).toBe("6.25");
    expect(() => parseMoney("1,2,3")).toThrow();
    expect(
      compensationCost(
        { ...level, commonHour: "0.01" },
        compensationInput.parse({
          effectiveOn: "2026-11-01",
          level: 1,
          basis: "common_hour",
          hours: "0.50",
          reason: "Prueba",
        }),
      ).base,
    ).toBe("0.01");
  });
  it("rechaza legajos duplicados y ausencias compuestas sólo por francos en la carga", () => {
    const person = {
      fileNumber: "T1",
      firstName: "Persona",
      lastName: "Sintética",
      sector: "Spa",
      assignedDays: 14,
      bookings: [],
    };
    expect(
      planningImportInput.safeParse({
        period: 2026,
        source: "Sintético",
        employees: [person, person],
      }).success,
    ).toBe(false);
    expect(
      planningImportInput.safeParse({
        period: 2026,
        source: "Sintético",
        employees: [
          {
            ...person,
            bookings: [
              {
                startOn: "2027-01-01",
                endOn: "2027-01-02",
                restBefore: 1,
                restAfter: 1,
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });
});
