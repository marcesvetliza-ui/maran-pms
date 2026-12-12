import type { NoteInput } from "./hr";
import { z } from "zod";
import { addCalendarDays } from "./nightAuditDate";
import { calendarDays } from "./hr-planning";

export const monthPeriod = z
  .string()
  .regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/, "Elegí un mes válido");
export function monthRange(period: string) {
  monthPeriod.parse(period);
  const from = period + "-01";
  const next = new Date(from + "T12:00:00Z");
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: addCalendarDays(next.toISOString().slice(0, 10), -1) };
}
export const monthlyCheckInput = z
  .object({
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    expectedVersion: z.number().int().nonnegative(),
    reviewed: z.boolean(),
    comment: z.string().trim().max(1500).default(""),
    selectedNotes: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            studyText: z.string().trim().max(500).default(""),
          })
          .strict(),
      )
      .max(500),
  })
  .strict()
  .refine(
    (x) =>
      new Set(x.selectedNotes.map((n) => n.id)).size === x.selectedNotes.length,
    "Hay novedades repetidas",
  );
export const monthlySnapshotInput = z
  .object({
    period: monthPeriod,
    requestId: z.string().uuid(),
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    comment: z.string().trim().max(1500).default(""),
  })
  .strict();
export const monthlyDeliveryInput = z
  .object({ note: z.string().trim().max(500).default("") })
  .strict();

export type MonthlyNote = {
  id: string;
  type: string;
  kind: string;
  state: string;
  startOn: string;
  endOn: string;
  description: string;
  confidential: boolean;
  approved: boolean;
  leave?: NoteInput["leave"];
  training?: { participation: "Pendiente" | "Realizada"; durationMinutes: number | null };
  vacation?: { period: number; restBefore: number; restAfter: number };
};
export function isMonthlyNoteEligible(note: MonthlyNote) {
  return note.training?.participation !== "Pendiente" &&
    ["registrada", "aprobada", "cerrada"].includes(note.state);
}
export type MonthlyDay = {
  date: string;
  minutes: number;
  punchCount: number;
  plannedMinutes: number;
  anomalies: string[];
};
export type MonthlyCheck = {
  version: number;
  sourceHash: string;
  reviewed: boolean;
  comment: string;
  selectedNotes: Array<{ id: string; studyText: string }>;
  reviewer: string;
  reviewedAt: string;
};
export type MonthlyPerson = {
  id: string;
  name: string;
  fileNumber: string;
  sector: string;
  modality: string | null;
  hiredOn: string | null;
  endedOn: string | null;
  sourceHash: string;
  days: MonthlyDay[];
  notes: MonthlyNote[];
  pendingCorrections: number;
  check: MonthlyCheck | null;
};
export type MonthlyData = {
  period: string;
  from: string;
  to: string;
  generatedAt: string;
  people: MonthlyPerson[];
  fingerprint: string;
};
export type MonthlyVersion = {
  id: string;
  period: string;
  revision: number;
  fingerprint: string;
  createdAt: string;
  createdBy: string;
  comment: string;
  reviewed: number;
  people: number;
  delivered: { at: string; by: string; note: string } | null;
};
export function canonicalMonthly(value: unknown): string {
  const sorted = (v: any): any =>
    v instanceof Date
      ? v.toISOString()
      : Array.isArray(v)
        ? v.map(sorted)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, sorted(v[k])]),
            )
          : v;
  return JSON.stringify(sorted(value));
}
export const isReviewed = (p: MonthlyPerson) =>
  !!p.check?.reviewed && p.check.sourceHash === p.sourceHash;
export function studyNotes(p: MonthlyPerson) {
  const selected = isReviewed(p) ? p.check!.selectedNotes : [];
  return p.notes
    .filter(
      (n) =>
        isMonthlyNoteEligible(n) &&
        (n.approved || selected.some((s) => s.id === n.id)),
    )
    .map((n) => ({
      ...n,
      studyText:
        selected.find((s) => s.id === n.id)?.studyText ||
        (n.confidential ? n.type : n.description),
      validation: n.approved
        ? "Solicitud aprobada"
        : "Validada en revisión mensual",
    }));
}
export function noteDaysInMonth(n: MonthlyNote, from: string, to: string) {
  const start = n.startOn > from ? n.startOn : from,
    end = n.endOn < to ? n.endOn : to;
  const absence = start > end ? 0 : calendarDays(start, end);
  if (!n.vacation) return { absence, vacation: null };
  const vStart = addCalendarDays(n.startOn, n.vacation.restBefore),
    vEnd = addCalendarDays(n.endOn, -n.vacation.restAfter);
  const a = vStart > start ? vStart : start,
    b = vEnd < end ? vEnd : end;
  return { absence, vacation: a > b ? 0 : calendarDays(a, b) };
}
export function monthlyDifferences(before: MonthlyData, after: MonthlyData) {
  const old = new Map(before.people.map((p) => [p.id, p]));
  const current = new Map(after.people.map((p) => [p.id, p]));
  return [...new Set([...old.keys(), ...current.keys()])].flatMap((id) => {
    const a = old.get(id),
      b = current.get(id),
      changes: string[] = [];
    if (!a) changes.push("Incorporado al período");
    else if (!b) changes.push("Ya no figura en el período");
    else {
      if (a.sourceHash !== b.sourceHash)
        changes.push("Cambios en datos, asistencia o novedades");
      if (canonicalMonthly(a.check) !== canonicalMonthly(b.check))
        changes.push("Cambios en la revisión mensual");
    }
    return changes.length ? [{ id, name: (b ?? a)!.name, changes }] : [];
  });
}
const csvCell = (value: unknown) =>
  '"' +
  String(value ?? "")
    .replace(/^(?:\s*[=+@-]|[\t\r\n])/, "'$&")
    .replaceAll('"', '""') +
  '"';
export function monthlyCsv(
  data: MonthlyData,
  kind: "summary" | "notes" | "attendance",
  revision: number,
) {
  let lines: unknown[][];
  const common = ["Período", "Versión", "Legajo", "Colaborador", "Sector"];
  const prefix = (p: MonthlyPerson) => [
    data.period,
    revision,
    p.fileNumber,
    p.name,
    p.sector,
  ];
  if (kind === "notes") {
    lines = [
      [
        ...common,
        "Tipo",
        "Desde original",
        "Hasta original inclusive",
        "Desde en el mes",
        "Hasta en el mes",
        "Días comprendidos en el mes",
        "Días de ausencia o licencia declarada (no liquidados)",
        "Días de vacaciones en el mes",
        "Período de vacaciones",
        "Validación",
        "Detalle administrativo para el estudio",
      ],
    ];
    for (const p of data.people)
      for (const n of studyNotes(p)) {
        const days = noteDaysInMonth(n, data.from, data.to);
        lines.push([
          ...prefix(p),
          n.type,
          n.startOn,
          n.endOn,
          n.startOn > data.from ? n.startOn : data.from,
          n.endOn < data.to ? n.endOn : data.to,
          days.absence,
          ["Ausencia", "Licencia", "Vacaciones"].includes(n.type)
            ? days.absence
            : null,
          days.vacation,
          n.vacation?.period,
          n.validation,
          n.studyText,
        ]);
      }
  } else if (kind === "attendance") {
    lines = [
      [
        ...common,
        "Fecha",
        "Minutos registrados (no liquidados)",
        "Fichadas",
        "Minutos programados (referencia)",
        "Observaciones",
      ],
    ];
    for (const p of data.people)
      for (const d of p.days)
        lines.push([
          ...prefix(p),
          d.date,
          d.minutes,
          d.punchCount,
          d.plannedMinutes,
          [
            ...d.anomalies,
            ...(d.punchCount === 0 && d.minutes === 0
              ? ["Sin fichadas: no implica ausencia"]
              : []),
          ].join("; "),
        ]);
  } else {
    lines = [
      [
        ...common,
        "Modalidad",
        "Ingreso",
        "Baja",
        "Minutos registrados (no liquidados)",
        "Horas registradas decimales",
        "Minutos programados (referencia)",
        "Días con registros",
        "Días sin fichadas (no implica ausencia)",
        "Días con inconsistencias",
        "Correcciones pendientes",
        "Revisión",
        "Revisó",
        "Fecha de revisión",
        "Observaciones de RRHH",
        "Novedades validadas",
        "Solicitudes pendientes",
      ],
    ];
    for (const p of data.people) {
      const minutes = p.days.reduce((s, d) => s + d.minutes, 0);
      lines.push([
        ...prefix(p),
        p.modality,
        p.hiredOn,
        p.endedOn,
        minutes,
        (minutes / 60).toFixed(2).replace(".", ","),
        p.days.reduce((s, d) => s + d.plannedMinutes, 0),
        p.days.filter((d) => d.punchCount || d.minutes).length,
        p.days.filter((d) => !d.punchCount && !d.minutes).length,
        p.days.filter((d) => d.anomalies.length).length,
        p.pendingCorrections,
        isReviewed(p)
          ? "Revisado"
          : p.check?.reviewed
            ? "Revisar cambios posteriores"
            : "Pendiente",
        p.check?.reviewer,
        p.check?.reviewedAt,
        p.check?.comment,
        studyNotes(p).length,
        p.notes.filter((n) => n.state === "pendiente").length,
      ]);
    }
  }
  return "\ufeff" + lines.map((row) => row.map(csvCell).join(";")).join("\r\n");
}
