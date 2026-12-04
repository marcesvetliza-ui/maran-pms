import { z } from "zod";
import { hrDate, sectors } from "./hr";

export const vacationYear = z.number().int().min(1900).max(2200);
export const vacationMeta = z
  .object({
    period: vacationYear,
    restBefore: z.number().int().min(0).max(366).default(0),
    restAfter: z.number().int().min(0).max(366).default(0),
    sourceRef: z.string().max(150).optional(),
  })
  .strict();
export type VacationMeta = z.infer<typeof vacationMeta>;
export function calendarDays(start: string, end: string): number {
  return (
    Math.round(
      (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) /
        86400000,
    ) + 1
  );
}
export function vacationDays(
  start: string,
  end: string,
  meta: Pick<VacationMeta, "restBefore" | "restAfter">,
): number {
  return calendarDays(start, end) - meta.restBefore - meta.restAfter;
}
export const vacationAccountInput = z
  .object({
    period: vacationYear,
    assignedDays: z.number().int().min(0).max(366),
    carriedDays: z.number().int().min(0).max(366).default(0),
    openingUsedDays: z.number().int().min(0).max(366).default(0),
    reason: z.string().trim().min(1).max(500),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict();
export type VacationAccountInput = z.infer<typeof vacationAccountInput>;
export function consumesVacation(state: string) {
  return ["registrada", "aprobada", "cerrada"].includes(state);
}
export function vacationTotals(
  account: Pick<
    VacationAccountInput,
    "assignedDays" | "carriedDays" | "openingUsedDays"
  >,
  notes: Array<{
    state: string;
    startOn: string;
    endOn: string;
    vacation: VacationMeta;
  }>,
  today: string,
) {
  let taken = account.openingUsedDays,
    planned = 0,
    requested = 0;
  for (const note of notes) {
    const days = vacationDays(note.startOn, note.endOn, note.vacation);
    if (note.state === "pendiente") requested += days;
    if (!consumesVacation(note.state)) continue;
    if (note.endOn < today) taken += days;
    else planned += days;
  }
  return {
    assigned: account.assignedDays,
    carried: account.carriedDays,
    taken,
    planned,
    requested,
    available: account.assignedDays + account.carriedDays - taken - planned,
  };
}
export const money = z
  .string()
  .regex(/^[0-9]{1,10}[.][0-9]{2}$/, "Ingresá un importe con dos decimales");
export function cents(value: string) {
  const [whole, fraction] = value.split(".");
  return Number(whole) * 100 + Number(fraction);
}
export function amount(value: number | bigint) {
  const digits = BigInt(value).toString().padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2);
}
export function parseMoney(value: string): string {
  const cleaned = value
    .trim()
    .replaceAll("$", "")
    .replace(/[\s\u00a0]/g, "");
  const normalized = cleaned.includes(",")
    ? cleaned.replaceAll(".", "").replace(",", ".")
    : cleaned;
  if (!/^[0-9]+([.][0-9]{1,2})?$/.test(normalized))
    throw new Error("Revisá el importe ingresado");
  const [whole, decimals = ""] = normalized.split(".");
  return money.parse(
    whole.replace(/^0+(?=[0-9])/, "") + "." + decimals.padEnd(2, "0"),
  );
}
export const scaleLevelInput = z
  .object({
    level: z.number().int().min(1).max(7),
    basic: money,
    service: money,
    attendance: money,
    food: money,
    gross: money,
    employeeDeductions: money,
    net: money,
    commonHour: money,
    eventHour: money,
  })
  .strict();
export const scaleInput = z
  .object({
    effectiveOn: hrDate,
    name: z.string().trim().min(1).max(120),
    notes: z.string().max(3000).default(""),
    levels: z.array(scaleLevelInput).min(1).max(7),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine(
    (data) =>
      new Set(data.levels.map((row) => row.level)).size === data.levels.length,
    "Hay niveles repetidos",
  );
export type ScaleInput = z.infer<typeof scaleInput>;
export type ScaleLevel = z.infer<typeof scaleLevelInput>;
export const compensationInput = z
  .object({
    effectiveOn: hrDate,
    level: z.number().int().min(1).max(7),
    basis: z.enum(["monthly", "common_hour", "event_hour"]),
    hours: z
      .string()
      .regex(/^[0-9]{1,4}[.][0-9]{2}$/)
      .nullable()
      .default(null),
    extra: money.default("0.00"),
    employerCharges: money.nullable().default(null),
    reason: z.string().trim().min(1).max(500),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict();
export type CompensationInput = z.infer<typeof compensationInput>;
export function compensationCost(
  level: ScaleLevel,
  personal: CompensationInput,
) {
  const rate =
    personal.basis === "monthly"
      ? level.gross
      : personal.basis === "common_hour"
        ? level.commonHour
        : level.eventHour;
  const base =
    personal.basis === "monthly"
      ? BigInt(cents(rate))
      : personal.hours === null
        ? null
        : (BigInt(cents(rate)) * BigInt(cents(personal.hours)) + 50n) / 100n;
  const withExtras =
    base === null ? null : base + BigInt(cents(personal.extra));
  return {
    rate,
    base: base === null ? null : amount(base),
    withExtras: withExtras === null ? null : amount(withExtras),
    estimatedCost:
      withExtras === null || personal.employerCharges === null
        ? null
        : amount(withExtras + BigInt(cents(personal.employerCharges))),
  };
}
export const planningImportInput = z
  .object({
    period: vacationYear,
    source: z.string().trim().min(1).max(150),
    employees: z
      .array(
        z
          .object({
            fileNumber: z
              .string()
              .trim()
              .min(1)
              .max(40)
              .transform((value) => value.toUpperCase()),
            firstName: z.string().trim().min(1).max(100),
            lastName: z.string().trim().min(1).max(100),
            sector: z.enum(sectors),
            hiredOn: hrDate.nullable().default(null),
            assignedDays: z.number().int().min(0).max(366),
            bookings: z
              .array(
                z
                  .object({
                    startOn: hrDate,
                    endOn: hrDate,
                    restBefore: z.number().int().min(0).default(0),
                    restAfter: z.number().int().min(0).default(0),
                    description: z.string().max(2000).default(""),
                  })
                  .strict()
                  .refine(
                    (row) =>
                      row.endOn >= row.startOn &&
                      vacationDays(row.startOn, row.endOn, row) > 0,
                    "Revisá las fechas y francos de la ausencia",
                  ),
              )
              .max(50)
              .default([]),
          })
          .strict(),
      )
      .max(500),
    scale: scaleInput.optional(),
  })
  .strict()
  .refine(
    (data) =>
      new Set(
        data.employees.map((row) =>
          /^[0-9]+$/.test(row.fileNumber)
            ? BigInt(row.fileNumber).toString()
            : row.fileNumber,
        ),
      ).size === data.employees.length,
    "Hay legajos repetidos en la importación",
  );
export type PlanningImport = z.infer<typeof planningImportInput>;
