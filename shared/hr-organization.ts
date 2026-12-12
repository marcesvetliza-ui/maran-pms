import { z } from "zod";
import { addCalendarDays } from "./nightAuditDate";
import { hrDate, leaveRules } from "./hr";

export type OrgPerson = {
  id: string;
  name: string;
  fileNumber: string;
  sector: string;
  position: string | null;
  supervisorId: string | null;
  version: number;
};

export const dependencyInput = z.object({
  supervisorId: z.string().uuid().nullable(),
  expectedVersion: z.number().int().nonnegative(),
  effectiveOn: hrDate,
}).strict();

const trainingDuration = z.number().int().min(0).max(60000).nullable();
export const trainingInput = z.object({
  name: z.string().trim().min(1).max(180),
  startOn: hrDate,
  endOn: hrDate.nullable(),
  durationMinutes: trainingDuration,
  provider: z.string().trim().max(180).nullable(),
  participation: z.enum(["Pendiente", "Realizada"]),
  observations: z.string().trim().max(2000).nullable(),
}).strict().refine(input => !input.endOn || input.endOn >= input.startOn, {
  path: ["endOn"], message: "El fin debe ser posterior o igual al inicio",
});

export const trainingBatchInput = z.object({
  requestId: z.string().uuid(),
  employeeIds: z.array(z.string().uuid()).min(1).max(100),
  training: trainingInput,
}).strict();

export type TrainingDetails = z.output<typeof trainingInput>;
export type TrainingRow = {
  id: string; employeeId: string; name: string; sector: string;
  startOn: string; endOn: string | null; topic: string; durationMinutes: number | null;
  provider: string | null; participation: "Pendiente" | "Realizada" | "Sin informar";
  observations: string | null; version: number; editable: boolean;
};

export function countLeaveDays(from: string, to: string, rule: typeof leaveRules[number], countedDates: string[] = []) {
  if (rule === "Sin definir") return null;
  if (rule === "Manual") return new Set(countedDates.filter(date => date >= from && date <= to)).size;
  let result = 0;
  for (let date = from; date <= to; date = addCalendarDays(date, 1)) {
    const day = new Date(date + "T00:00:00Z").getUTCDay();
    if (rule === "Corridos" || (day > 0 && day < 6)) result++;
  }
  return result;
}
