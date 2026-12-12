import { z } from "zod";

export const HR_ACCESS = {
  view: "sidebar:/rrhh",
  edit: "api:hr:edit",
  approve: "api:hr:approve",
  export: "api:hr:export",
  confidential: "api:hr:confidential",
  global: "api:hr:global",
  configure: "api:hr:configure",
  backup: "api:hr:backup",
  attendance: "api:hr:attendance",
  attendanceWrite: "api:hr:attendance-write",
  attendanceApprove: "api:hr:attendance-approve",
} as const;

export const sectors = ["Recepción", "Housekeeping", "Mantenimiento", "Restaurante", "Spa", "Administración", "Eventos", "Comercial", "Cocina", "AA y BB / Eventos", "Seguridad", "Almacén / Depósito", "Otros"] as const;
export const workSchedules = ["Completa", "Mínima", "Reducida", "Sin informar"] as const;
export const modalities = ["Permanente", "Temporal", "Extra", "Pasantía", "Otra"] as const;
export const noteTypes = ["Ausencia", "Licencia", "Vacaciones", "Certificado", "Documentación", "Cambio de horario", "Cambio de sector", "Capacitación", "Uniforme o elemento", "Observación", "Seguimiento"] as const;
export const noteStates = ["pendiente", "aprobada", "rechazada", "registrada", "cerrada", "anulada"] as const;

const text = (max: number) => z.string().trim().min(1, "Completá el campo requerido").max(max);
const optional = (max: number) => text(max).nullable().default(null);
export const hrDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value >= "1900-01-01";
}, "Fecha inválida");

const dni = z.string().trim().regex(/^\d{7,8}$/, "Ingresá el DNI con 7 u 8 dígitos")
  .transform(value => value.padStart(8, "0"))
  .refine(value => value !== "00000000", "DNI inválido");
const cuil = z.string().trim().regex(/^(?:\d{11}|\d{2}-\d{8}-\d)$/, "Formato de CUIL inválido")
  .transform(value => value.replaceAll("-", ""))
  .refine(value => {
    const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const checksum = weights.reduce((sum, weight, index) => sum + weight * Number(value[index]), 0);
    return /^(20|23|24|27)/.test(value) && value.slice(2, 10) !== "00000000" &&
      (11 - checksum % 11) % 11 === Number(value[10]);
  }, "CUIL inválido");

export const employeeInput = z.object({
  fileNumber: text(40).transform(value => value.toUpperCase()),
  firstName: text(100),
  lastName: text(100),
  sector: z.enum(sectors),
  employer: optional(150),
  position: optional(120),
  category: optional(120),
  modality: z.enum(modalities).nullable().default(null),
  schedule: optional(120),
  workSchedule: z.enum(workSchedules).optional(),
  hiringReason: text(200).nullable().optional(),
  hiredOn: hrDate.nullable().default(null),
  endedOn: hrDate.nullable().default(null),
  responsibleId: optional(80),
  effectiveOn: hrDate,
  expectedVersion: z.number().int().nonnegative().optional(),
  privateData: z.object({
    dni: dni.nullable().optional(),
    cuil: cuil.nullable().optional(),
    bornOn: hrDate.nullable().optional(),
    address: text(240).nullable().optional(),
    phone: text(80).nullable().optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    emergencyName: text(150).nullable().optional(),
    emergencyPhone: text(80).nullable().optional(),
    educationLevel: text(120).nullable().optional(),
    educationProgram: text(200).nullable().optional(),
    educationInstitution: text(200).nullable().optional(),
    educationStatus: text(100).nullable().optional(),
    childrenCount: z.number().int().min(0).max(100).nullable().optional(),
    childrenDetail: text(1000).nullable().optional(),
    maritalStatus: text(100).nullable().optional(),
    healthInsurance: text(150).nullable().optional(),
    healthInsuranceNumber: text(100).nullable().optional(),
    unionMembership: z.enum(["Sí", "No", "Sin informar"]).nullable().optional(),
    unionName: text(150).nullable().optional(),
    unionNumber: text(100).nullable().optional(),
    declaredHealth: text(2000).nullable().optional(),
  }).strict().superRefine((data, ctx) => {
    if (data.dni && data.cuil && data.dni !== data.cuil.slice(2, 10)) {
      ctx.addIssue({ code: "custom", path: ["cuil"], message: "El CUIL no coincide con el DNI informado" });
    }
  }).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.hiredOn && data.endedOn && data.endedOn < data.hiredOn) {
    ctx.addIssue({ code: "custom", path: ["endedOn"], message: "La baja debe ser posterior o igual al ingreso" });
  }
});

export const leaveTypes = ["Médica", "Matrimonio", "Duelo / fallecimiento", "Otra"] as const;
export const leaveRules = ["Sin definir", "Corridos", "Lunes a viernes", "Manual"] as const;
export const leaveDetails = z.object({
  kind: z.enum(leaveTypes),
  rule: z.enum(leaveRules),
  countedDates: z.array(hrDate).max(366).default([]),
  returnOn: hrDate.nullable().default(null),
}).strict();

export const noteInput = z.object({
  leave: leaveDetails.optional(),
  requestId: z.string().uuid().optional(),
  requestFingerprint: z.string().length(64).optional(),
  vacation: z.object({ period: z.number().int().min(1900).max(2200), restBefore: z.number().int().min(0).max(366).default(0), restAfter: z.number().int().min(0).max(366).default(0), sourceRef: z.string().max(150).optional() }).strict().optional(),
  type: z.enum(noteTypes),
  kind: z.enum(["anotacion", "solicitud"]),
  startOn: hrDate,
  endOn: hrDate.nullable().default(null),
  reviewOn: hrDate.nullable().default(null),
  description: text(2000),
  responsibleId: text(80),
  confidential: z.boolean().default(false),
}).strict().refine(data => !data.endOn || data.endOn >= data.startOn, {
  path: ["endOn"], message: "El fin del período debe ser posterior o igual al inicio",
}).superRefine((input, ctx) => {
  if (!input.leave) return;
  const end = input.endOn ?? input.startOn;
  const invalid = (field: string, message: string) => ctx.addIssue({code:"custom", path:["leave",field], message});
  if (input.type !== "Licencia" || input.kind !== "solicitud") invalid("kind", "La licencia debe registrarse como solicitud");
  if (input.leave.returnOn && input.leave.returnOn <= end) invalid("returnOn", "El regreso debe ser posterior al último día");
  if (Date.parse(end) - Date.parse(input.startOn) > 366 * 86400000) invalid("rule", "Ingresá un período de hasta 367 días");
  if (input.leave.rule === "Manual" && (!input.leave.countedDates.length || input.leave.countedDates.some(date => date < input.startOn || date > end))) invalid("countedDates", "Ingresá fechas computadas dentro del período");
});

export const decisionInput = z.object({
  state: z.enum(noteStates),
  reason: optional(500),
}).strict();

export const requirementInput = z.object({
  name: text(150),
  sector: z.enum(sectors).nullable().default(null),
  modality: z.enum(modalities).nullable().default(null),
  confidential: z.boolean(),
}).strict();

export const submissionInput = z.object({
  presentedOn: hrDate,
  expiresOn: hrDate.nullable().default(null),
  reference: optional(240),
}).strict().refine(data => !data.expiresOn || data.expiresOn >= data.presentedOn, {
  path: ["expiresOn"], message: "El vencimiento no puede ser anterior a la presentación",
});

export const linkInput = z.object({
  kind: z.enum(["usuario", "housekeeping", "mantenimiento"]),
  targetId: text(80).nullable(),
}).strict();

export const scopeInput = z.object({
  userId: text(80),
  sectors: z.array(z.enum(sectors)).max(sectors.length),
  employeeIds: z.array(z.string().uuid()).max(500),
}).strict();

export type EmployeeInput = z.output<typeof employeeInput>;
export type NoteInput = z.output<typeof noteInput>;
export type RequirementInput = z.output<typeof requirementInput>;
export type SubmissionInput = z.output<typeof submissionInput>;
export type HrScope = z.output<typeof scopeInput>;
export type HrNoteState = typeof noteStates[number];

export function mayAccessEmployee(scope: HrScope | null, employee: { id: string; sector: string }) {
  return scope === null || scope.employeeIds.includes(employee.id) || scope.sectors.some(sector => sector === employee.sector);
}

export function mayMoveEmployee(scope: HrScope | null, employee: { sector: string }, nextSector: string) {
  return scope === null || (employee.sector === nextSector || scope.sectors.some(sector => sector === nextSector));
}

export function mayTransitionNote(current: HrNoteState, next: HrNoteState, permissions: { edit: boolean; approve: boolean }) {
  if (next === "anulada") return permissions.edit && permissions.approve && ["pendiente", "registrada", "aprobada", "cerrada"].includes(current);
  if (current === "pendiente") return permissions.approve && (next === "aprobada" || next === "rechazada");
  return permissions.edit && (current === "registrada" || current === "aprobada") && next === "cerrada";
}
