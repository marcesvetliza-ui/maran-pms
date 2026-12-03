import type { Request, Response } from "express";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  HR_ACCESS,
  employeeInput,
  hrDate,
  noteInput,
  type NoteInput,
} from "@shared/hr";
import {
  compensationCost,
  compensationInput,
  planningImportInput,
  scaleInput,
  vacationAccountInput,
  vacationDays,
  vacationTotals,
  type PlanningImport,
} from "@shared/hr-planning";
import { db, withDatabaseTransaction } from "../db";
import {
  allowed,
  audit,
  employee,
  HrError,
  json,
  rows,
  saveEmployee,
  scopeFilter,
  today,
  type Context,
} from "./routes";

type Route = (
  method: "get" | "post" | "put",
  path: string,
  permission: keyof typeof HR_ACCESS,
  action: (ctx: Context, req: Request, res: Response) => Promise<void>,
) => unknown;
const uuid = z.string().uuid();
const canonical = (value: any): any =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
const hash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
const dateText = (value: unknown) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
const globalOnly = (ctx: Context) => {
  if (ctx.scope)
    throw new HrError(
      403,
      "La importación y las escalas requieren acceso global de RRHH",
    );
};
const privateOnly = (ctx: Context) => {
  if (!allowed(ctx.user, "confidential"))
    throw new HrError(403, "No tenés permiso para ver importes confidenciales");
};
const label = (row: any) => row.data.lastName + ", " + row.data.firstName;

export async function validateVacationNote(
  ctx: Context,
  employeeId: string,
  input: NoteInput,
) {
  if (!input.vacation) return;
  if (
    input.type !== "Vacaciones" ||
    !input.endOn ||
    vacationDays(input.startOn, input.endOn, input.vacation) < 1
  )
    throw new HrError(
      400,
      "Revisá el período de ausencia y los francos anexos",
    );
  const account = await rows(
    sql`SELECT id FROM hr_private.vacation_accounts WHERE employee_id=${employeeId} AND period=${input.vacation.period}`,
  );
  if (!account.length)
    throw new HrError(
      400,
      "Cargá el saldo inicial de ese período de vacaciones",
    );
}

async function saveScale(ctx: Context, raw: unknown) {
  privateOnly(ctx);
  globalOnly(ctx);
  const input = scaleInput.parse(raw),
    { expectedVersion, ...data } = input;
  const [previous] = await rows<any>(
    sql`SELECT id,version,data FROM hr_private.pay_scales WHERE effective_on=${input.effectiveOn} FOR UPDATE`,
  );
  if (previous && hash(previous.data) === hash(data))
    return { ...previous, data };
  if (previous && previous.version !== expectedVersion)
    throw new HrError(409, "La escala cambió. Volvé a abrirla antes de editar");
  const [saved] = previous
    ? await rows<any>(
        sql`UPDATE hr_private.pay_scales SET data=${json(data)},version=version+1 WHERE id=${previous.id} RETURNING id,version`,
      )
    : await rows<any>(
        sql`INSERT INTO hr_private.pay_scales(effective_on,data) VALUES(${input.effectiveOn},${json(data)}) RETURNING id,version`,
      );
  await audit(ctx, "Escala de RRHH guardada", {
    subjectId: saved.id,
    effectiveOn: input.effectiveOn,
    confidential: true,
    data: { previous: previous?.data ?? null, current: data },
  });
  return { ...saved, data };
}

async function importPlanning(
  ctx: Context,
  input: PlanningImport,
  commit: boolean,
) {
  globalOnly(ctx);
  if (input.scale) privateOnly(ctx);
  const result = {
    employeesCreated: 0,
    employeesMatched: 0,
    accountsCreated: 0,
    bookingsCreated: 0,
    scaleCreated: false,
    warnings: [] as string[],
    people: [] as Array<{
      fileNumber: string;
      sourceName: string;
      existingName: string | null;
      sector: string;
      assignedDays: number;
      bookings: Array<{
        startOn: string;
        endOn: string;
        days: number;
        rests: number;
      }>;
    }>,
  };
  return withDatabaseTransaction(async () => {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('hr-planning-import'))`,
    );
    for (const source of [...input.employees].sort((a, b) =>
      a.fileNumber.localeCompare(b.fileNumber),
    )) {
      let [record] = await rows<any>(
        sql`SELECT id,data,ended_on FROM hr_private.employees WHERE file_number=${source.fileNumber} FOR UPDATE`,
      );
      if (!record && /^[0-9]+$/.test(source.fileNumber)) {
        const matching = await rows<any>(
          sql`SELECT id,data,ended_on FROM hr_private.employees WHERE file_number ~ '^[0-9]+$' AND ltrim(file_number,'0')=ltrim(${source.fileNumber},'0') FOR UPDATE`,
        );
        if (matching.length > 1)
          throw new HrError(
            409,
            "Hay más de un legajo equivalente a " +
              source.fileNumber +
              ". Revisá la identificación antes de cargar",
          );
        record = matching[0];
      }
      result.people.push({
        fileNumber: source.fileNumber,
        sourceName: source.lastName + ", " + source.firstName,
        existingName: record ? label(record) : null,
        sector: source.sector,
        assignedDays: source.assignedDays,
        bookings: source.bookings.map((b) => ({
          startOn: b.startOn,
          endOn: b.endOn,
          days: vacationDays(b.startOn, b.endOn, b),
          rests: b.restBefore + b.restAfter,
        })),
      });
      if (!record) {
        result.employeesCreated++;
        if (commit)
          record = await saveEmployee(
            ctx,
            employeeInput.parse({
              fileNumber: source.fileNumber,
              firstName: source.firstName,
              lastName: source.lastName,
              sector: source.sector,
              hiredOn: source.hiredOn,
              effectiveOn: today(),
            }),
          );
      } else {
        result.employeesMatched++;
        if (
          label(record)
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase() !==
          (source.lastName + ", " + source.firstName)
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
        )
          result.warnings.push(
            "Legajo " +
              source.fileNumber +
              ": se conserva el nombre actual " +
              label(record) +
              "; planilla: " +
              source.lastName +
              ", " +
              source.firstName,
          );
      }
      const id = record?.id;
      const [account] = id
        ? await rows<any>(
            sql`SELECT data FROM hr_private.vacation_accounts WHERE employee_id=${id} AND period=${input.period}`,
          )
        : [];
      if (account) {
        if (account.data.assignedDays !== source.assignedDays)
          result.warnings.push(
            "Legajo " +
              source.fileNumber +
              ": se conserva el saldo existente; la planilla asigna " +
              source.assignedDays +
              " días",
          );
      } else {
        result.accountsCreated++;
        if (commit)
          await db.execute(
            sql`INSERT INTO hr_private.vacation_accounts(employee_id,period,data) VALUES(${id},${input.period},${json({ period: input.period, assignedDays: source.assignedDays, carriedDays: 0, openingUsedDays: 0, reason: input.source })})`,
          );
      }
      for (const booking of source.bookings) {
        const sourceRef = hash([
          id ?? source.fileNumber,
          input.period,
          booking.startOn,
          booking.endOn,
          booking.restBefore,
          booking.restAfter,
        ]);
        const [exists] = await rows(
          sql`SELECT id FROM hr_private.notes WHERE data->'vacation'->>'sourceRef'=${sourceRef}`,
        );
        if (exists) continue;
        if (record?.ended_on) {
          result.warnings.push(
            "Legajo " +
              source.fileNumber +
              ": período sin importar por baja del colaborador",
          );
          continue;
        }
        result.bookingsCreated++;
        if (commit) {
          const data = noteInput.parse({
            type: "Vacaciones",
            kind: "anotacion",
            startOn: booking.startOn,
            endOn: booking.endOn,
            description: booking.description || input.source,
            responsibleId: ctx.user.id,
            confidential: false,
            vacation: {
              period: input.period,
              restBefore: booking.restBefore,
              restAfter: booking.restAfter,
              sourceRef,
            },
          });
          const [note] = await rows<any>(
            sql`INSERT INTO hr_private.notes(employee_id,data,confidential,state) VALUES(${id},${json(data)},false,'registrada') RETURNING id`,
          );
          await audit(ctx, "Vacaciones importadas", {
            employeeId: id,
            subjectId: note.id,
            data: {
              period: input.period,
              source: input.source,
              days: vacationDays(data.startOn, data.endOn!, data.vacation!),
            },
          });
        }
      }
    }
    if (input.scale) {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('hr-pay-scales'))`,
      );
      const [old] = await rows<any>(
        sql`SELECT data FROM hr_private.pay_scales WHERE effective_on=${input.scale.effectiveOn}`,
      );
      if (!old) {
        result.scaleCreated = true;
        if (commit) await saveScale(ctx, input.scale);
      } else if (hash(old.data) !== hash(input.scale))
        result.warnings.push(
          "Se conserva la escala ya cargada para esa vigencia. Podés revisarla desde Escalas y costos",
        );
    }
    if (commit)
      await audit(ctx, "Importación de planificación de RRHH", {
        confidential: !!input.scale,
        data: {
          source: input.source,
          period: input.period,
          employeesCreated: result.employeesCreated,
          employeesMatched: result.employeesMatched,
          accountsCreated: result.accountsCreated,
          bookingsCreated: result.bookingsCreated,
          scaleCreated: result.scaleCreated,
        },
      });
    return result;
  });
}

export function registerHrPlanningPreview(route: Route) {
  route("post", "/planning-import/preview", "edit", async (ctx, req, res) => {
    res.json(
      await importPlanning(ctx, planningImportInput.parse(req.body), false),
    );
  });
}

export function registerHrPlanning(route: Route) {
  route("get", "/vacations", "view", async (ctx, req, res) => {
    const period = z.coerce
      .number()
      .int()
      .min(1900)
      .max(2200)
      .parse(req.query.period ?? today().slice(0, 4));
    const employeeId = req.query.employeeId
      ? uuid.parse(req.query.employeeId)
      : null;
    const people =
      await rows<any>(sql`SELECT e.id,e.file_number,e.sector,e.data,e.ended_on,a.version,a.data AS account FROM hr_private.employees e
      LEFT JOIN hr_private.vacation_accounts a ON a.employee_id=e.id AND a.period=${period}
      WHERE ${scopeFilter(ctx.scope)} AND (${employeeId}::uuid IS NULL OR e.id=${employeeId}) ORDER BY e.sector,e.data->>'lastName',e.file_number`);
    const notes = await rows<any>(
      sql`SELECT n.id,n.employee_id,n.data,n.state,n.confidential FROM hr_private.notes n JOIN hr_private.employees e ON e.id=n.employee_id WHERE ${scopeFilter(ctx.scope)} AND n.data->>'type'='Vacaciones'`,
    );
    res.json(
      people.map((person) => {
        const all = notes.filter((n) => n.employee_id === person.id);
        const linked = all.filter((n) => n.data.vacation?.period === period);
        const visible = all.filter(
          (n) => !n.confidential || allowed(ctx.user, "confidential"),
        );
        return {
          id: person.id,
          fileNumber: person.file_number,
          name: label(person),
          sector: person.sector,
          hiredOn: person.data.hiredOn,
          endedOn: person.ended_on,
          account: person.account
            ? { ...person.account, version: person.version }
            : null,
          totals: person.account
            ? vacationTotals(
                person.account,
                linked.map((n) => ({ ...n.data, state: n.state })),
                today(),
              )
            : null,
          bookings: visible
            .filter(
              (n) => n.data.vacation?.period === period || !n.data.vacation,
            )
            .map((n) => ({ id: n.id, state: n.state, ...n.data })),
        };
      }),
    );
  });
  route(
    "put",
    "/employees/:id/vacation-account",
    "edit",
    async (ctx, req, res) => {
      const id = uuid.parse(req.params.id),
        input = vacationAccountInput.parse(req.body),
        { expectedVersion, ...data } = input;
      await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        const [old] = await rows<any>(
          sql`SELECT id,version,data FROM hr_private.vacation_accounts WHERE employee_id=${id} AND period=${input.period} FOR UPDATE`,
        );
        if (old && hash(old.data) === hash(data)) return;
        if (old && old.version !== expectedVersion)
          throw new HrError(
            409,
            "El saldo cambió. Volvé a abrirlo antes de editar",
          );
        if (old)
          await db.execute(
            sql`UPDATE hr_private.vacation_accounts SET data=${json(data)},version=version+1 WHERE id=${old.id}`,
          );
        else
          await db.execute(
            sql`INSERT INTO hr_private.vacation_accounts(employee_id,period,data) VALUES(${id},${input.period},${json(data)})`,
          );
        await audit(ctx, "Saldo inicial o ajuste de vacaciones", {
          employeeId: id,
          data,
        });
      });
      res.sendStatus(204);
    },
  );
  route("post", "/vacations/notes", "edit", async (ctx, req, res) => {
    const input = z
      .object({
        employeeId: uuid,
        noteId: uuid.optional(),
        requestId: uuid,
        period: z.number().int(),
        startOn: hrDate,
        endOn: hrDate,
        restBefore: z.number().int().min(0).max(366),
        restAfter: z.number().int().min(0).max(366),
        description: z.string().trim().min(1).max(2000),
        kind: z.enum(["solicitud", "anotacion"]),
      })
      .strict()
      .parse(req.body);
    let noteId: string | undefined;
    await withDatabaseTransaction(async () => {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${input.requestId}))`,
      );
      const record = await employee(ctx, input.employeeId, { lock: true });
      const data = noteInput.parse({
        type: "Vacaciones",
        kind: input.kind,
        requestId: input.requestId,
        startOn: input.startOn,
        endOn: input.endOn,
        description: input.description,
        responsibleId: ctx.user.id,
        vacation: {
          period: input.period,
          restBefore: input.restBefore,
          restAfter: input.restAfter,
        },
        requestFingerprint: hash(input),
      });
      const [duplicate] = await rows<any>(
        sql`SELECT id,employee_id,data FROM hr_private.notes WHERE data->>'requestId'=${input.requestId}`,
      );
      if (duplicate) {
        if (
          duplicate.employee_id !== record.id ||
          duplicate.data.requestFingerprint !== hash(input)
        )
          throw new HrError(
            409,
            "Este envío ya quedó guardado con otros datos. Revisá la ausencia registrada antes de hacer otro cambio",
          );
        noteId = duplicate.id;
        return;
      }
      if (record.endedOn) throw new HrError(409, "El colaborador está de baja");
      await validateVacationNote(ctx, record.id, data);
      if (input.noteId) {
        const [old] = await rows<any>(
          sql`SELECT id,data,state,confidential FROM hr_private.notes WHERE id=${input.noteId} AND employee_id=${record.id} FOR UPDATE`,
        );
        if (
          !old ||
          old.data.type !== "Vacaciones" ||
          (old.confidential && !allowed(ctx.user, "confidential"))
        )
          throw new HrError(404, "Novedad no encontrada");
        if (old.data.vacation)
          throw new HrError(409, "La novedad ya tiene un período vinculado");
        if (!allowed(ctx.user, "approve"))
          throw new HrError(403, "La vinculación requiere aprobación de RRHH");
        await db.execute(
          sql`UPDATE hr_private.notes SET data=${json({ ...old.data, vacation: data.vacation, requestId: data.requestId, requestFingerprint: data.requestFingerprint, startOn: data.startOn, endOn: data.endOn })} WHERE id=${old.id}`,
        );
        noteId = old.id;
      } else {
        const [note] = await rows<any>(
          sql`INSERT INTO hr_private.notes(employee_id,data,confidential,state) VALUES(${record.id},${json(data)},false,${input.kind === "solicitud" ? "pendiente" : "registrada"}) RETURNING id`,
        );
        noteId = note.id;
      }
      await audit(ctx, "Período de vacaciones registrado", {
        employeeId: record.id,
        subjectId: noteId,
        data: {
          period: input.period,
          days: vacationDays(input.startOn, input.endOn, data.vacation!),
          restBefore: input.restBefore,
          restAfter: input.restAfter,
        },
      });
    });
    res.status(201).json({ id: noteId });
  });
  route("get", "/pay-scales", "confidential", async (_ctx, _req, res) => {
    res.json(
      await rows(
        sql`SELECT id,effective_on,version,data FROM hr_private.pay_scales ORDER BY effective_on DESC`,
      ),
    );
  });
  route("post", "/pay-scales", "edit", async (ctx, req, res) => {
    const result = await withDatabaseTransaction(async () => {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('hr-pay-scales'))`,
      );
      return saveScale(ctx, req.body);
    });
    res.status(201).json(result);
  });
  route("get", "/compensation", "confidential", async (ctx, req, res) => {
    const asOf = hrDate.parse(req.query.asOf ?? today());
    const employeeId = req.query.employeeId
      ? uuid.parse(req.query.employeeId)
      : null;
    const [scale] = await rows<any>(
      sql`SELECT id,effective_on,version,data FROM hr_private.pay_scales WHERE effective_on<=${asOf} ORDER BY effective_on DESC LIMIT 1`,
    );
    const people =
      await rows<any>(sql`SELECT e.id,e.file_number,e.sector,e.data,c.id AS compensation_id,c.effective_on,c.version,c.data AS compensation FROM hr_private.employees e
      LEFT JOIN LATERAL (SELECT id,effective_on,version,data FROM hr_private.employee_compensation WHERE employee_id=e.id AND effective_on<=${asOf} ORDER BY effective_on DESC LIMIT 1) c ON true
      WHERE ${scopeFilter(ctx.scope)} AND (e.ended_on IS NULL OR e.ended_on>=${asOf}::date) AND (e.data->>'hiredOn' IS NULL OR e.data->>'hiredOn'<=${asOf}) AND (${employeeId}::uuid IS NULL OR e.id=${employeeId}) ORDER BY e.sector,e.data->>'lastName',e.file_number`);
    await audit(ctx, "Consulta de escalas y costos de colaboradores", {
      confidential: true,
      data: { asOf },
    });
    res.json({
      asOf,
      scale: scale
        ? { ...scale, effective_on: dateText(scale.effective_on) }
        : null,
      employees: people.map((person) => {
        const level = scale?.data.levels.find(
          (row: any) => row.level === person.compensation?.level,
        );
        return {
          id: person.id,
          fileNumber: person.file_number,
          name: label(person),
          sector: person.sector,
          compensation: person.compensation
            ? {
                ...person.compensation,
                version: person.version,
                effectiveOn: dateText(person.effective_on),
              }
            : null,
          cost: level ? compensationCost(level, person.compensation) : null,
        };
      }),
    });
  });
  route("put", "/employees/:id/compensation", "edit", async (ctx, req, res) => {
    privateOnly(ctx);
    const id = uuid.parse(req.params.id),
      input = compensationInput.parse(req.body),
      { expectedVersion, ...data } = input;
    await withDatabaseTransaction(async () => {
      await employee(ctx, id, { lock: true });
      const [old] = await rows<any>(
        sql`SELECT id,version,data FROM hr_private.employee_compensation WHERE employee_id=${id} AND effective_on=${input.effectiveOn} FOR UPDATE`,
      );
      if (old && hash(old.data) === hash(data)) return;
      if (old && old.version !== expectedVersion)
        throw new HrError(
          409,
          "La asignación cambió. Volvé a abrirla antes de editar",
        );
      if (old)
        await db.execute(
          sql`UPDATE hr_private.employee_compensation SET data=${json(data)},version=version+1 WHERE id=${old.id}`,
        );
      else
        await db.execute(
          sql`INSERT INTO hr_private.employee_compensation(employee_id,effective_on,data) VALUES(${id},${input.effectiveOn},${json(data)})`,
        );
      await audit(ctx, "Referencia de costo del colaborador actualizada", {
        employeeId: id,
        effectiveOn: input.effectiveOn,
        confidential: true,
        data: {
          reason: input.reason,
          level: input.level,
          previousLevel: old?.data?.level ?? null,
          extra: input.extra,
          previousExtra: old?.data?.extra ?? null,
          employerCharges: input.employerCharges,
          previousEmployerCharges: old?.data?.employerCharges ?? null,
          hours: input.hours,
          previousHours: old?.data?.hours ?? null,
          basis: input.basis,
          previousBasis: old?.data?.basis ?? null,
        },
      });
    });
    res.sendStatus(204);
  });
  route("post", "/planning-import/commit", "edit", async (ctx, req, res) => {
    res.json(
      await importPlanning(ctx, planningImportInput.parse(req.body), true),
    );
  });
}
