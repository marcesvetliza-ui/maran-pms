import { createHash } from "node:crypto";
import { registerHrOrganization } from "./organization";
import type { Express, Request, RequestHandler, Response } from "express";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  HR_ACCESS, decisionInput, employeeInput, linkInput, mayAccessEmployee, mayMoveEmployee,
  mayTransitionNote, modalities, workSchedules, noteInput, requirementInput, scopeInput, sectors, submissionInput,
  type EmployeeInput, type HrNoteState, type HrScope, type NoteInput, type RequirementInput, type SubmissionInput,
} from "@shared/hr";
import { addCalendarDays } from "@shared/nightAuditDate";
import { requireAuth, requirePermission } from "../auth";
import { db, withDatabaseTransaction } from "../db";
import { hasPermission } from "../permissions";
import { hrBackupStatus, runHrBackupNow } from "./backup";
import { registerHrMonthly } from "./monthly";
import { registerHrAttachments } from "./attachments";
import { registerHrOperations, registerClockIngest } from "./operations";
import { registerHrPlanning, registerHrPlanningPreview, validateVacationNote } from "./planning";

type Identity = NonNullable<Request["user"]>;
export type Context = { user: Identity; scope: HrScope | null };
type Employee = {
  id: string; version: number; fileNumber: string; sector: EmployeeInput["sector"]; effectiveOn: string;
  endedOn: string | null; data: Omit<EmployeeInput, "fileNumber" | "sector" | "effectiveOn" | "endedOn" | "privateData" | "expectedVersion">;
  privateData?: EmployeeInput["privateData"];
};
type Note = { id: string; data: NoteInput; confidential: boolean; state: HrNoteState };
type Requirement = { id: string; data: RequirementInput; confidential: boolean; active: boolean };
type Submission = { id: string; employeeId: string; requirementId: string; data: SubmissionInput };

export class HrError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const missing = () => new HrError(404, "Registro no encontrado");
const forbidden = () => new HrError(403, "No tenés permiso para esta acción");
const uuid = (value: unknown) => z.string().uuid().parse(value);
export const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
export const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
export const allowed = (user: Identity, permission: keyof typeof HR_ACCESS) => hasPermission(user.role, HR_ACCESS[permission]);
export const rows = async <T extends Record<string, unknown>>(query: SQL) => (await db.execute<T>(query)).rows;
const employeeColumns = sql`e.id, e.version, e.file_number AS "fileNumber", e.sector, e.effective_on AS "effectiveOn",
  e.ended_on AS "endedOn", (jsonb_build_object('workSchedule','Sin informar') || (e.data - 'supervisorId' - 'supervisorEffectiveOn')) AS data`;

export function scopeFilter(scope: HrScope | null) {
  if (!scope) return sql`true`;
  return sql`(e.id::text IN (SELECT jsonb_array_elements_text(${json(scope.employeeIds)}))
    OR e.sector IN (SELECT jsonb_array_elements_text(${json(scope.sectors)})))`;
}

async function loadContext(req: Request): Promise<Context> {
  const user = req.user!;
  if (allowed(user, "global")) return { user, scope: null };
  const [scope] = await rows<HrScope>(sql`
    SELECT user_id AS "userId", sectors, employee_ids AS "employeeIds" FROM hr_private.scopes WHERE user_id = ${user.id}
  `);
  return { user, scope: scope ?? { userId: user.id, sectors: [], employeeIds: [] } };
}

function handler(action: (ctx: Context, req: Request, res: Response) => Promise<void>): RequestHandler {
  return async (req, res) => {
    try {
      await action(await loadContext(req), req, res);
    } catch (error) {
      if (error instanceof HrError) { res.status(error.status).json({ message: error.message }); return; }
      if (error instanceof ZodError) {
        res.status(400).json({ message: error.issues[0]?.message ?? "Revisá los datos ingresados", field: error.issues[0]?.path.join(".") });
        return;
      }
      const cause = (error as {cause?: {code?: string}; code?: string});
      const code = cause?.cause?.code ?? cause?.code;
      if (code === "23505") {
        res.status(409).json({ message: "Ya existe un legajo con ese número, documento o vínculo" });
        return;
      }
      // No registrar el objeto: una excepción de Drizzle incluye parámetros sensibles.
      res.status(500).json({ message: "No se pudo completar la operación de RRHH" });
    }
  };
}

export async function employee(ctx: Context, id: string, options: { lock?: boolean; privateData?: boolean } = {}) {
  const [record] = await rows<Employee>(sql`
    SELECT ${employeeColumns} ${options.privateData && allowed(ctx.user, "confidential") ? sql`, e.private_data AS "privateData"` : sql``}
    FROM hr_private.employees e WHERE e.id = ${id} AND ${scopeFilter(ctx.scope)} ${options.lock ? sql`FOR UPDATE OF e` : sql``}
  `);
  if (!record) throw missing();
  return record;
}

export async function audit(ctx: Context, action: string, values: {
  employeeId?: string; subjectId?: string; effectiveOn?: string; confidential?: boolean; data?: unknown;
} = {}) {
  await db.execute(sql`INSERT INTO hr_private.events (employee_id, actor_id, action, subject_id, effective_on, confidential, data)
    VALUES (${values.employeeId ?? null}, ${ctx.user.id}, ${action}, ${values.subjectId ?? null},
      ${values.effectiveOn ?? null}, ${values.confidential ?? false}, ${json(values.data ?? {})})`);
}

function active(record: Employee) {
  if (record.endedOn) throw new HrError(409, "El colaborador está de baja");
}

async function validateResponsible(ctx: Context, id: string | null, previous?: string | null) {
  if (!id || id === previous) return;
  if (ctx.scope && id !== ctx.user.id) throw forbidden();
  if (!(await rows(sql`SELECT id FROM system_users WHERE id = ${id} AND is_active = 'true'`)).length) throw missing();
}

function employmentSnapshot(record: Employee) {
  const { firstName: _firstName, lastName: _lastName, ...employment } = record.data;
  return { ...employment, sector: record.sector, endedOn: record.endedOn };
}

export async function saveEmployee(ctx: Context, input: EmployeeInput, id?: string) {
  const { privateData, fileNumber, sector, effectiveOn, endedOn, expectedVersion, ...data } = input;
  if (privateData && !allowed(ctx.user, "confidential")) throw forbidden();
  if ([effectiveOn, endedOn, data.hiredOn, privateData?.bornOn].some(value => value && value > today())) {
    throw new HrError(400, "Las fechas de vigencia, ingreso, baja y nacimiento no pueden estar en el futuro");
  }
  return withDatabaseTransaction(async () => {
    const previous = id ? await employee(ctx, id, { lock: true, privateData: !!privateData }) : undefined;
    if (previous && expectedVersion !== previous.version) throw new HrError(409, "El legajo cambió. Volvé a abrirlo antes de editar");
    if (previous && !mayMoveEmployee(ctx.scope, previous, sector)) throw forbidden();
    if (!previous && !mayAccessEmployee(ctx.scope, { id: "", sector })) throw forbidden();
    if (previous && effectiveOn < previous.effectiveOn) throw new HrError(409, "La vigencia no puede ser anterior al último cambio laboral");
    if (endedOn && endedOn > effectiveOn) throw new HrError(400, "La baja no puede ser posterior a la vigencia");
    if (previous?.endedOn && !endedOn && !allowed(ctx.user, "global")) throw forbidden();
    if (data.hiredOn && data.hiredOn > effectiveOn) throw new HrError(400, "El ingreso no puede ser posterior a la vigencia");
    await validateResponsible(ctx, data.responsibleId, previous?.data.responsibleId);
    const employmentData = {
      ...data,
      workSchedule: data.workSchedule ?? previous?.data.workSchedule ?? "Sin informar",
      hiringReason: data.hiringReason === undefined ? previous?.data.hiringReason ?? null : data.hiringReason,
    };
    const mergedPrivate = privateData ? { ...previous?.privateData, ...privateData } : undefined;
    if (mergedPrivate?.dni && mergedPrivate.cuil && mergedPrivate.dni !== mergedPrivate.cuil.slice(2,10)) {
      throw new ZodError([{code:"custom",path:["privateData","cuil"],message:"El CUIL no coincide con el DNI informado"}]);
    }
    const document = mergedPrivate?.dni ?? mergedPrivate?.cuil?.slice(2, 10) ?? null;
    const recordColumns = sql`id, version, file_number AS "fileNumber", sector, effective_on AS "effectiveOn", ended_on AS "endedOn", (data - 'supervisorId' - 'supervisorEffectiveOn') AS data`;
    const [record] = previous
      ? await rows<Employee>(sql`UPDATE hr_private.employees SET file_number = ${fileNumber}, sector = ${sector}, data = data || ${json(employmentData)},
          effective_on = ${effectiveOn}, ended_on = ${endedOn}, version = version + 1, updated_at = now()
          ${mergedPrivate ? sql`, private_data = ${json(mergedPrivate)}, identity_number = ${document}, cuil = ${mergedPrivate.cuil ?? null}` : sql``}
          WHERE id = ${previous.id} RETURNING ${recordColumns}`)
      : await rows<Employee>(sql`INSERT INTO hr_private.employees (file_number, sector, data, effective_on, ended_on, private_data, identity_number, cuil)
          VALUES (${fileNumber}, ${sector}, ${json(employmentData)}, ${effectiveOn}, ${endedOn}, ${json(mergedPrivate ?? {})}, ${document}, ${mergedPrivate?.cuil ?? null})
          RETURNING ${recordColumns}`);
    const employment = employmentSnapshot(record);
    const previousEmployment = previous && employmentSnapshot(previous);
    const changed = !previousEmployment || Object.keys(employment).some(key => {
      const field = key as keyof typeof employment;
      return employment[field] !== previousEmployment[field];
    });
    await audit(ctx, !previous ? "Alta de legajo" : changed ? "Cambio laboral" : "Edición de legajo", {
      employeeId: record.id, effectiveOn, data: changed ? employment : {},
    });
    if (privateData) await audit(ctx, "Actualización de datos personales", { employeeId: record.id, confidential: true });
    return record;
  });
}

const filters = z.object({
  workSchedule: z.enum(workSchedules).optional(),
  search: z.string().trim().max(120).optional(),
  sector: z.enum(sectors).optional(),
  modality: z.enum(modalities).optional(),
  status: z.enum(["activo", "baja"]).optional(),
});
async function listEmployees(ctx: Context, query: unknown) {
  const filter = filters.parse(query);
  return rows<Employee>(sql`SELECT ${employeeColumns} FROM hr_private.employees e
    WHERE ${scopeFilter(ctx.scope)}
      AND (${filter.sector ?? null}::text IS NULL OR e.sector = ${filter.sector ?? null})
      AND (${filter.workSchedule ?? null}::text IS NULL OR COALESCE(e.data->>'workSchedule', 'Sin informar') = ${filter.workSchedule ?? null})
      AND (${filter.modality ?? null}::text IS NULL OR e.data->>'modality' = ${filter.modality ?? null})
      AND (${filter.status ?? null}::text IS NULL OR (e.ended_on IS NULL) = ${filter.status === "activo"})
      AND (${filter.search ?? null}::text IS NULL OR strpos(lower(concat_ws(' ', e.data->>'lastName', e.data->>'firstName',
        e.data->>'lastName', e.file_number)), lower(${filter.search ?? null})) > 0)
    ORDER BY lower(e.data->>'lastName'), lower(e.data->>'firstName'), e.id`);
}

async function requirements(ctx: Context) {
  return rows<Requirement>(sql`SELECT id, data, confidential, active FROM hr_private.requirements
    WHERE (${allowed(ctx.user, "confidential")} OR NOT confidential)
    ORDER BY data->>'name', id`);
}

function applicable(record: Employee, item: Requirement) {
  return item.active && (!item.data.sector || item.data.sector === record.sector) &&
    (!item.data.modality || item.data.modality === record.data.modality);
}

function documentStatus(submission: Submission | undefined, date = today()) {
  if (!submission) return "pendiente";
  if (submission.data.expiresOn && submission.data.expiresOn < date) return "vencido";
  if (submission.data.expiresOn && submission.data.expiresOn <= addCalendarDays(date, 30)) return "por vencer";
  return "presentado";
}

async function detail(ctx: Context, id: string) {
  return withDatabaseTransaction(async () => {
    const record = await employee(ctx, id, { lock: true, privateData: true });
    const confidential = allowed(ctx.user, "confidential");
    const notes = await rows<Note>(sql`SELECT id, data, confidential, state FROM hr_private.notes WHERE employee_id = ${id}
      AND (${confidential} OR NOT confidential) ORDER BY created_at DESC, id`);
    const submissions = await rows<Submission>(sql`SELECT s.id, s.employee_id AS "employeeId", s.requirement_id AS "requirementId", s.data
      FROM hr_private.submissions s JOIN hr_private.requirements r ON s.requirement_id = r.id
      WHERE s.employee_id = ${id} AND (${confidential} OR NOT r.confidential)
      ORDER BY s.presented_on DESC, s.created_at DESC, s.id`);
    const documents = (await requirements(ctx)).map(item => {
      const history = submissions.filter(submission => submission.requirementId === item.id);
      return { ...item, history, applicable: applicable(record, item), status: documentStatus(history[0]) };
    }).filter(item => item.applicable || item.history.length);
    const history = await rows(sql`SELECT a.id::text, a.action, a.subject_id AS "subjectId", a.effective_on AS "effectiveOn",
      CASE WHEN ${!!ctx.scope} AND a.action='Dependencia jerárquica actualizada' THEN '{}'::jsonb ELSE a.data END AS data,
      a.created_at AS "createdAt", a.actor_id AS "actorId",
      COALESCE(NULLIF(trim(u.full_name), ''), u.username, a.actor_id) AS "actorName"
      FROM hr_private.events a LEFT JOIN system_users u ON u.id = a.actor_id WHERE a.employee_id = ${id} AND a.action <> 'Consulta de legajo confidencial'
        AND (${confidential} OR NOT a.confidential) ORDER BY a.id DESC`);
    const links = await rows(sql`SELECT kind, target_id AS "targetId" FROM hr_private.links WHERE employee_id = ${id} ORDER BY kind`);
    if (confidential) await audit(ctx, "Consulta de legajo confidencial", { employeeId: id, confidential: true });
    return { ...record, notes, documents, history, links };
  });
}

const linkSources = {
  usuario: { table: sql`system_users`, label: sql`COALESCE(NULLIF(trim(full_name), ''), username)` },
  housekeeping: { table: sql`housekeeping_operational_staff`, label: sql`full_name || COALESCE(' · ' || service_date, '')` },
  mantenimiento: { table: sql`maintenance_staff`, label: sql`name` },
};

function csvField(value: string | null | undefined) {
  const raw = value ?? "";
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export type HrOrganizationRoute = (method: "get" | "post" | "put", path: string, permission: keyof typeof HR_ACCESS,
  action: Parameters<typeof handler>[0]) => unknown;

export function registerHrRoutes(app: Express) {
  const base = "/api/hr";
  registerClockIngest(app);
  const route = (method: "get" | "post" | "put", path: string, permission: keyof typeof HR_ACCESS, action: Parameters<typeof handler>[0], ...middleware: RequestHandler[]) =>
    app[method](base + path, requirePermission(HR_ACCESS[permission]), ...middleware, handler(action));
  app.use(base, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, requireAuth, requirePermission(HR_ACCESS.view));

  route("get", "/backup-status", "view", async (_ctx, _req, res) => { res.json(hrBackupStatus()); });
  route("post", "/backup/run", "backup", async (ctx, _req, res) => {
    if (ctx.scope || !allowed(ctx.user, "confidential")) throw forbidden();
    await runHrBackupNow();
    await audit(ctx, "Respaldo privado verificado", {confidential:true});
    res.json(hrBackupStatus());
  });
  // The preview validates a payload and reads existing records, without persisting anything.
  registerHrPlanningPreview(route);
  app.use(base, (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !hrBackupStatus().ready) {
      res.status(503).json({message:hrBackupStatus().message}); return;
    }
    next();
  });

  registerHrOperations(route);
  registerHrPlanning(route);
  registerHrMonthly(route);
  registerHrAttachments(route);
  registerHrOrganization(route);

  route("get", "/employees", "view", async (ctx, req, res) => { res.json(await listEmployees(ctx, req.query)); });
  route("get", "/employees/:id", "view", async (ctx, req, res) => { res.json(await detail(ctx, uuid(req.params.id))); });
  route("post", "/employees", "edit", async (ctx, req, res) => { res.status(201).json(await saveEmployee(ctx, employeeInput.parse(req.body))); });
  route("put", "/employees/:id", "edit", async (ctx, req, res) => { res.json(await saveEmployee(ctx, employeeInput.parse(req.body), uuid(req.params.id))); });

  route("get", "/directory", "view", async (ctx, _req, res) => {
    const userSource = linkSources.usuario;
    const users = await rows(sql`SELECT id, ${userSource.label} AS label FROM system_users
      WHERE ${ctx.scope ? sql`id = ${ctx.user.id}` : sql`true`} ORDER BY label, id`);
    const links = !ctx.scope && allowed(ctx.user, "edit")
      ? Object.fromEntries(await Promise.all(Object.entries(linkSources).map(async ([kind, source]) =>
        [kind, await rows(sql`SELECT id, ${source.label} AS label FROM ${source.table} ORDER BY label, id`)])))
      : {};
    res.json({ users, links, currentUserId: ctx.user.id });
  });

  route("put", "/employees/:id/link", "edit", async (ctx, req, res) => {
    if (ctx.scope) throw forbidden();
    const id = uuid(req.params.id);
    const { kind, targetId } = linkInput.parse(req.body);
    await withDatabaseTransaction(async () => {
      const person = await employee(ctx, id, { lock: true });
      if (targetId) {
        active(person);
        if (!(await rows(sql`SELECT id FROM ${linkSources[kind].table} WHERE id = ${targetId}`)).length) throw missing();
        await db.execute(sql`INSERT INTO hr_private.links (employee_id, kind, target_id) VALUES (${id}, ${kind}, ${targetId})
          ON CONFLICT (employee_id, kind) DO UPDATE SET target_id = EXCLUDED.target_id`);
      } else {
        await db.execute(sql`DELETE FROM hr_private.links WHERE employee_id = ${id} AND kind = ${kind}`);
      }
      await audit(ctx, targetId ? "Vínculo actualizado" : "Vínculo quitado", { employeeId: id, data: { kind, targetId } });
    });
    res.sendStatus(204);
  });

  route("post", "/employees/:id/notes", "edit", async (ctx, req, res) => {
    const id = uuid(req.params.id);
    const input = noteInput.parse(req.body);
    const requestFingerprint = input.leave && input.requestId ? createHash("sha256")
      .update(JSON.stringify({ ...input, requestFingerprint: undefined })).digest("hex") : undefined;
    const confidential = input.confidential || input.type === "Certificado" || (input.type === "Licencia" && (!input.leave || input.leave.kind === "Médica"));
    if (confidential && !allowed(ctx.user, "confidential")) throw forbidden();
    await withDatabaseTransaction(async () => {
      active(await employee(ctx, id, { lock: true }));
      if (requestFingerprint) {
        const [previous] = await rows<{fingerprint:string}>(sql`SELECT data->>'requestFingerprint' AS fingerprint
          FROM hr_private.notes WHERE employee_id=${id} AND data->>'type'='Licencia' AND data->>'requestId'=${input.requestId} LIMIT 1`);
        if (previous) {
          if (previous.fingerprint !== requestFingerprint) throw new HrError(409,"La solicitud ya fue registrada con otros datos.");
          return;
        }
      }
      await validateResponsible(ctx, input.responsibleId);
      await validateVacationNote(ctx, id, input);
      const state = input.kind === "solicitud" ? "pendiente" : "registrada";
      const [note] = await rows<{id: string}>(sql`INSERT INTO hr_private.notes (employee_id, data, confidential, state, review_on)
        VALUES (${id}, ${json({...input, ...(requestFingerprint ? {requestFingerprint} : {}), confidential})}, ${confidential}, ${state}, ${input.reviewOn}) RETURNING id`);
      await audit(ctx, "Novedad registrada", { employeeId: id, subjectId: note.id, confidential, data: { state } });
    });
    res.sendStatus(201);
  });

  route("put", "/employees/:id/notes/:noteId/state", "view", async (ctx, req, res) => {
    const id = uuid(req.params.id);
    const noteId = uuid(req.params.noteId);
    const { state, reason } = decisionInput.parse(req.body);
    if (["rechazada", "anulada"].includes(state) && !reason) throw new HrError(400, state === "anulada" ? "Indicá el motivo de la anulación" : "Indicá el motivo del rechazo");
    await withDatabaseTransaction(async () => {
      const record = await employee(ctx, id, { lock: true });
      const [note] = await rows<Note>(sql`SELECT id, data, confidential, state FROM hr_private.notes
        WHERE id = ${noteId} AND employee_id = ${id} AND (${allowed(ctx.user, "confidential")} OR NOT confidential) FOR UPDATE`);
      if (!note) throw missing();
      if (state === "anulada" && note.data.type !== "Vacaciones" && !note.data.leave) throw new HrError(400, "La anulación está disponible para vacaciones o licencias tipificadas.");
      if (record.endedOn && state === "aprobada") active(record);
      const permissions = { edit: allowed(ctx.user, "edit"), approve: allowed(ctx.user, "approve") };
      if (!(state === "cerrada" ? permissions.edit : permissions.approve)) throw forbidden();
      if (!mayTransitionNote(note.state, state, permissions)) throw new HrError(409, "La transición solicitada no está disponible");
      await db.execute(sql`UPDATE hr_private.notes SET state = ${state} WHERE id = ${noteId}`);
      await audit(ctx, "Estado de novedad actualizado", {
        employeeId: id, subjectId: noteId, confidential: note.confidential, data: { from: note.state, to: state, reason },
      });
    });
    res.sendStatus(204);
  });

  route("get", "/pending", "view", async (ctx, req, res) => {
    const records = await listEmployees(ctx, req.query);
    const date = today();
    const confidential = allowed(ctx.user, "confidential");
    const pendingNotes = await rows<Note & {employeeId: string}>(sql`SELECT n.id, n.employee_id AS "employeeId", n.data, n.state, n.confidential
      FROM hr_private.notes n JOIN hr_private.employees e ON e.id = n.employee_id
      WHERE ${scopeFilter(ctx.scope)} AND (${confidential} OR NOT n.confidential)
        AND (n.state = 'pendiente' OR (n.state IN ('registrada','aprobada') AND n.review_on IS NOT NULL))
      ORDER BY n.review_on NULLS LAST, n.created_at, n.id`);
    const items = await requirements(ctx);
    const latest = await rows<Submission>(sql`SELECT DISTINCT ON (s.employee_id,s.requirement_id) s.id, s.employee_id AS "employeeId",
        s.requirement_id AS "requirementId", s.data FROM hr_private.submissions s
      JOIN hr_private.employees e ON e.id = s.employee_id JOIN hr_private.requirements r ON r.id = s.requirement_id
      WHERE ${scopeFilter(ctx.scope)} AND e.ended_on IS NULL AND r.active AND (${confidential} OR NOT r.confidential)
      ORDER BY s.employee_id, s.requirement_id, s.presented_on DESC, s.created_at DESC, s.id`);
    const byId = new Map(records.map(record => [record.id, record]));
    const submissions = new Map(latest.map(item => [item.employeeId + ":" + item.requirementId, item]));
    const label = (record: Employee) => record.data.lastName + ", " + record.data.firstName;
    const notes = pendingNotes.filter(note => byId.has(note.employeeId)).map(note => ({
      id: note.id, employeeId: note.employeeId,
      employee: label(byId.get(note.employeeId)!), task: note.data.type, state: note.state, date: note.data.reviewOn, overdue: !!note.data.reviewOn && note.data.reviewOn < date,
    }));
    const documents = records.filter(record => !record.endedOn).flatMap(record => items.filter(item => applicable(record, item)).flatMap(item => {
      const submission = submissions.get(record.id + ":" + item.id);
      const state = documentStatus(submission, date);
      return state === "presentado" ? [] : [{
        id: record.id + ":" + item.id, employeeId: record.id, employee: label(record), task: item.data.name,
        state, date: submission?.data.expiresOn ?? null, overdue: state === "vencido",
      }];
    }));
    res.json({ notes, documents });
  });

  route("get", "/requirements", "configure", async (ctx, _req, res) => {
    if (ctx.scope) throw forbidden();
    res.json(await requirements(ctx));
  });
  route("post", "/requirements", "configure", async (ctx, req, res) => {
    if (ctx.scope) throw forbidden();
    const input = requirementInput.parse(req.body);
    if (input.confidential && !allowed(ctx.user, "confidential")) throw forbidden();
    await withDatabaseTransaction(async () => {
      const [item] = await rows<{id: string}>(sql`INSERT INTO hr_private.requirements (data, confidential)
        VALUES (${json(input)}, ${input.confidential}) RETURNING id`);
      await audit(ctx, "Requisito configurado", { subjectId: item.id, confidential: input.confidential });
    });
    res.sendStatus(201);
  });
  route("put", "/requirements/:id/retire", "configure", async (ctx, req, res) => {
    if (ctx.scope) throw forbidden();
    const id = uuid(req.params.id);
    await withDatabaseTransaction(async () => {
      const [item] = await rows<Requirement>(sql`UPDATE hr_private.requirements SET active = false WHERE id = ${id} AND active
        AND (${allowed(ctx.user, "confidential")} OR NOT confidential) RETURNING confidential`);
      if (!item) throw missing();
      await audit(ctx, "Requisito desactivado", { subjectId: id, confidential: item.confidential });
    });
    res.sendStatus(204);
  });

  route("post", "/employees/:id/submissions/:requirementId", "edit", async (ctx, req, res) => {
    const id = uuid(req.params.id);
    const requirementId = uuid(req.params.requirementId);
    const input = submissionInput.parse(req.body);
    if (input.presentedOn > today()) throw new HrError(400, "La presentación no puede estar en el futuro");
    await withDatabaseTransaction(async () => {
      const record = await employee(ctx, id, { lock: true });
      active(record);
      const [item] = await rows<Requirement>(sql`SELECT id, data, confidential, active FROM hr_private.requirements WHERE id = ${requirementId}
        AND (${allowed(ctx.user, "confidential")} OR NOT confidential) FOR SHARE`);
      if (!item || !applicable(record, item)) throw missing();
      await db.execute(sql`INSERT INTO hr_private.submissions (employee_id, requirement_id, data, presented_on, expires_on)
        VALUES (${id}, ${requirementId}, ${json(input)}, ${input.presentedOn}, ${input.expiresOn})`);
      await audit(ctx, "Presentación documental registrada", { employeeId: id, subjectId: requirementId, confidential: item.confidential });
    });
    res.sendStatus(201);
  });

  route("get", "/scopes", "configure", async (ctx, _req, res) => {
    if (ctx.scope) throw forbidden();
    res.json(await rows(sql`SELECT user_id AS "userId", sectors, employee_ids AS "employeeIds" FROM hr_private.scopes ORDER BY user_id`));
  });
  route("put", "/scopes", "configure", async (ctx, req, res) => {
    if (ctx.scope) throw forbidden();
    const { userId, sectors, employeeIds } = scopeInput.parse(req.body);
    await withDatabaseTransaction(async () => {
      await validateResponsible(ctx, userId);
      const ids = [...new Set(employeeIds)];
      const matches = await rows(sql`SELECT id FROM hr_private.employees WHERE id::text IN (SELECT jsonb_array_elements_text(${json(ids)}))`);
      if (matches.length !== ids.length) throw missing();
      const uniqueSectors = [...new Set(sectors)];
      await db.execute(sql`INSERT INTO hr_private.scopes (user_id, sectors, employee_ids)
        VALUES (${userId}, ARRAY(SELECT jsonb_array_elements_text(${json(uniqueSectors)})),
        ARRAY(SELECT jsonb_array_elements_text(${json(ids)})::uuid))
        ON CONFLICT (user_id) DO UPDATE SET sectors = EXCLUDED.sectors, employee_ids = EXCLUDED.employee_ids`);
      await audit(ctx, "Alcance actualizado", { subjectId: userId, data: { sectors: uniqueSectors, employeeIds: ids } });
    });
    res.sendStatus(204);
  });

  route("get", "/audit", "configure", async (ctx, _req, res) => {
    if (ctx.scope || !allowed(ctx.user, "confidential")) throw forbidden();
    res.json(await rows(sql`SELECT a.id::text, a.action, a.created_at AS "createdAt",
      COALESCE(NULLIF(trim(u.full_name), ''), u.username, a.actor_id) AS "actorName"
      FROM hr_private.events a LEFT JOIN system_users u ON u.id = a.actor_id
      ORDER BY a.id DESC LIMIT 100`));
  });

  route("get", "/export", "export", async (ctx, req, res) => {
    const records = await listEmployees(ctx, req.query);
    const data = records.map(record => [
      record.fileNumber, record.data.lastName, record.data.firstName, record.sector, record.data.modality, record.endedOn ? "Baja" : "Activo",
    ]);
    await audit(ctx, "Exportación de padrón", { data: { count: records.length } });
    res.attachment("colaboradores.csv").type("text/csv").send("\ufeff" + [
      ["Legajo", "Apellido", "Nombre", "Sector", "Modalidad", "Estado"], ...data,
    ].map(row => row.map(csvField).join(";")).join("\r\n"));
  });
}
