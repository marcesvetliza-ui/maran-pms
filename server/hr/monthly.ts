import { isMonthlyNoteEligible } from "@shared/hr-monthly";
import type { Request, Response } from "express";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { HR_ACCESS } from "@shared/hr";
import {
  canonicalMonthly,
  monthPeriod,
  monthRange,
  monthlyCheckInput,
  monthlySnapshotInput,
  monthlyDeliveryInput,
  monthlyCsv,
  isReviewed,
  type MonthlyData,
  type MonthlyPerson,
  type MonthlyCheck,
  type MonthlyNote,
  type MonthlyVersion,
} from "@shared/hr-monthly";
import {
  db,
  withReadOnlyDatabaseTransaction,
  withRepeatableReadDatabaseTransaction,
} from "../db";
import {
  allowed,
  audit,
  employee,
  HrError,
  json,
  rows,
  scopeFilter,
  today,
  type Context,
} from "./routes";
import { attendanceReport } from "./operations";

type Route = (
  method: "get" | "post" | "put",
  path: string,
  permission: keyof typeof HR_ACCESS,
  action: (ctx: Context, req: Request, res: Response) => Promise<void>,
) => unknown;
const hash = (value: unknown) =>
  createHash("sha256").update(canonicalMonthly(value)).digest("hex");
const iso = (x: any) => (x instanceof Date ? x.toISOString() : String(x));
const date = (x: any) => (x ? iso(x).slice(0, 10) : null);
function requirePrivate(ctx: Context, global = false) {
  if (
    !allowed(ctx.user, "attendance") ||
    !allowed(ctx.user, "confidential") ||
    (global && ctx.scope)
  )
    throw new HrError(
      403,
      "Se requiere asistencia, acceso confidencial y el alcance correspondiente de RRHH",
    );
}
async function atomic<T>(action: () => Promise<T>) {
  try {
    return await withRepeatableReadDatabaseTransaction(action);
  } catch (e: any) {
    if (["40001", "23505", "40P01"].includes(e.code ?? e.cause?.code))
      throw new HrError(
        409,
        "Otra persona actualizó el mes. Tu formulario se conserva; actualizá la revisión antes de reintentar",
      );
    throw e;
  }
}

async function build(ctx: Context, period: string): Promise<MonthlyData> {
  const { from, to } = monthRange(period);
  const report = await attendanceReport(ctx, { from, to }, true);
  const people = await rows<any>(
    sql`SELECT e.id,e.file_number AS "fileNumber",e.sector,e.data,e.ended_on AS "endedOn" FROM hr_private.employees e WHERE ${scopeFilter(ctx.scope)} AND (e.ended_on IS NULL OR e.ended_on>=${from}::date) AND (e.data->>'hiredOn' IS NULL OR e.data->>'hiredOn'<=${to}) ORDER BY e.file_number,e.id`,
  );
  const notes =
    await rows<any>(sql`SELECT n.id,n.employee_id AS "employeeId",n.data,n.state,n.confidential,
    (n.state='aprobada' OR (n.state='cerrada' AND n.data->>'kind'='solicitud' AND EXISTS(SELECT 1 FROM hr_private.events a WHERE a.subject_id=n.id::text AND a.employee_id=n.employee_id AND a.action='Estado de novedad actualizado' AND a.data->>'to'='aprobada'))) AS approved
    FROM hr_private.notes n JOIN hr_private.employees e ON e.id=n.employee_id WHERE ${scopeFilter(ctx.scope)} AND n.data->>'startOn'<=${to} AND COALESCE(n.data->>'endOn',n.data->>'startOn')>=${from} AND (${allowed(ctx.user, "confidential")} OR NOT n.confidential) ORDER BY n.id`);
  const fromAt = from + "T00:00:00-03:00",
    until = new Date(
      Date.parse(to + "T00:00:00-03:00") + 86400000,
    ).toISOString();
  const shifts = await rows<any>(
    sql`SELECT s.id,s.employee_id AS "employeeId",s.starts_at AS "startsAt",s.ends_at AS "endsAt",s.note FROM hr_private.shifts s JOIN hr_private.employees e ON e.id=s.employee_id WHERE ${scopeFilter(ctx.scope)} AND NOT s.cancelled AND s.starts_at<${until}::timestamptz AND s.ends_at>${fromAt}::timestamptz ORDER BY s.id`,
  );
  const corrections = await rows<any>(
    sql`SELECT a.id,a.employee_id AS "employeeId",a.target_id,a.occurred_at,a.direction,a.reason,a.state FROM hr_private.clock_adjustments a JOIN hr_private.employees e ON e.id=a.employee_id LEFT JOIN hr_private.clock_events p ON p.id=a.target_id WHERE ${scopeFilter(ctx.scope)} AND ((a.occurred_at>=${fromAt}::timestamptz AND a.occurred_at<${until}::timestamptz) OR (p.occurred_at>=${fromAt}::timestamptz AND p.occurred_at<${until}::timestamptz)) ORDER BY a.id`,
  );
  const checks = await rows<any>(
    sql`SELECT c.*,COALESCE(u.full_name,u.username,c.reviewed_by) AS reviewer FROM hr_private.monthly_checks c JOIN hr_private.employees e ON e.id=c.employee_id LEFT JOIN system_users u ON u.id=c.reviewed_by WHERE c.period=${period} AND ${scopeFilter(ctx.scope)}`,
  );
  const result: MonthlyPerson[] = people.map((e) => {
    const ownShifts = shifts.filter((s) => s.employeeId === e.id);
    const ownCorrections = corrections.filter((c) => c.employeeId === e.id);
    const person: MonthlyPerson = {
      id: e.id,
      fileNumber: e.fileNumber,
      name: `${e.data.lastName}, ${e.data.firstName}`,
      sector: e.sector,
      modality: e.data.modality ?? null,
      hiredOn: e.data.hiredOn ?? null,
      endedOn: date(e.endedOn),
      sourceHash: "",
      check: null,
      days: report.records
        .filter((d) => d.employeeId === e.id)
        .map((d) => {
          const start = Date.parse(d.date + "T00:00:00-03:00"),
            end = start + 86400000;
          return {
            date: d.date,
            minutes: d.minutes,
            punchCount: d.punchCount ?? 0,
            anomalies: d.anomalies,
            plannedMinutes: ownShifts.reduce(
              (s, shift) =>
                s +
                Math.floor(
                  Math.max(
                    0,
                    Math.min(Date.parse(shift.endsAt), end) -
                      Math.max(Date.parse(shift.startsAt), start),
                  ) / 60000,
                ),
              0,
            ),
          };
        }),
      notes: notes
        .filter((n) => n.employeeId === e.id)
        .map(
          (n) =>
            ({
              id: n.id,
              type: n.data.type,
              kind: n.data.kind,
              state: n.state,
              startOn: n.data.startOn,
              endOn: n.data.endOn ?? n.data.startOn,
              description: n.data.description,
              confidential: n.confidential,
              approved: n.approved,
              ...(n.data.vacation ? { vacation: n.data.vacation } : {}),
              ...(n.data.leave ? { leave: n.data.leave } : {}),
              ...(n.data.training ? { training: { participation:n.data.training.participation, durationMinutes:n.data.training.durationMinutes } } : {}),
            }) satisfies MonthlyNote,
        ),
      pendingCorrections: ownCorrections.filter((c) => c.state === "pendiente")
        .length,
    };
    person.sourceHash = hash({
      person,
      shifts: ownShifts,
      corrections: ownCorrections,
    });
    const c = checks.find((c) => c.employee_id === e.id);
    if (c && allowed(ctx.user, "confidential"))
      person.check = {
        ...c.data,
        sourceHash: c.source_hash,
        version: c.version,
        reviewer: c.reviewer,
        reviewedAt: iso(c.updated_at),
      } as MonthlyCheck;
    return person;
  });
  return {
    period,
    from,
    to,
    generatedAt: new Date().toISOString(),
    people: result,
    fingerprint: hash(result),
  };
}
async function versions(period: string) {
  return rows<MonthlyVersion>(sql`SELECT r.id,r.period,r.revision,r.fingerprint,r.request_id AS "requestId",r.created_at AS "createdAt",COALESCE(u.full_name,u.username,r.created_by) AS "createdBy",r.data->>'comment' AS comment,jsonb_array_length(r.data->'month'->'people') AS people,(SELECT count(*)::int FROM jsonb_array_elements(r.data->'month'->'people') p WHERE p->'check'->>'reviewed'='true' AND p->'check'->>'sourceHash'=p->>'sourceHash') AS reviewed,CASE WHEN d.report_id IS NOT NULL THEN jsonb_build_object('at',d.sent_at,'by',COALESCE(sender.full_name,sender.username,d.actor_id),'note',d.note) ELSE NULL END AS delivered
    FROM hr_private.monthly_reports r LEFT JOIN system_users u ON u.id=r.created_by LEFT JOIN hr_private.monthly_dispatches d ON d.report_id=r.id LEFT JOIN system_users sender ON sender.id=d.actor_id WHERE r.period=${period} ORDER BY r.revision DESC`);
}
async function saved(ctx: Context, id: string) {
  requirePrivate(ctx, true);
  const [row] = await rows<any>(
    sql`SELECT * FROM hr_private.monthly_reports WHERE id=${id}`,
  );
  if (!row) throw new HrError(404, "Versión mensual no disponible");
  return row;
}
export function registerHrMonthly(route: Route) {
  route("get", "/overtime-review", "attendance", async (ctx, req, res) => {
    const period = monthPeriod.parse(req.query.period);
    const report = await withRepeatableReadDatabaseTransaction(() => build(ctx, period));
    const elapsedThrough = today();
    res.json(report.people.map(person => {
      const elapsed = person.days.filter(day => day.date <= elapsedThrough);
      const planned = elapsed.filter(day => day.plannedMinutes > 0);
      const recorded = elapsed.filter(day => day.punchCount > 0);
      const hasGaps = planned.some(day => day.punchCount === 0) || recorded.some(day => day.anomalies.length > 0)
        || person.pendingCorrections > 0;
      const plannedMinutes = planned.length ? planned.reduce((sum, day) => sum + day.plannedMinutes, 0) : null;
      const valid = recorded.filter(day => !day.anomalies.length);
      const recordedMinutes = valid.length ? valid.reduce((sum, day) => sum + day.minutes, 0) : null;
      const difference = !hasGaps && plannedMinutes !== null && recordedMinutes !== null ? recordedMinutes - plannedMinutes : null;
      return { id:person.id, name:person.name, sector:person.sector, plannedMinutes, recordedMinutes, difference,
        authorizedMinutes:null, hasGaps, pendingCorrections:person.pendingCorrections };
    }));
  });

  route("get", "/monthly", "attendance", async (ctx, req, res) => {
    const period = monthPeriod.parse(req.query.period);
    const result = await withReadOnlyDatabaseTransaction(async () => ({
      month: await build(ctx, period),
      versions:
        !ctx.scope && allowed(ctx.user, "confidential")
          ? await versions(period)
          : [],
    }));
    if (allowed(ctx.user, "confidential"))
      await audit(ctx, "Consulta mensual de RRHH", {
        confidential: true,
        data: { period },
      });
    res.json(result);
  });
  route(
    "put",
    "/monthly/:period/employees/:id",
    "approve",
    async (ctx, req, res) => {
      requirePrivate(ctx);
      const period = monthPeriod.parse(req.params.period),
        id = z.string().uuid().parse(req.params.id),
        input = monthlyCheckInput.parse(req.body);
      input.selectedNotes.sort((a, b) => a.id.localeCompare(b.id));
      const result = await atomic(async () => {
        await employee(ctx, id);
        const month = await build(ctx, period),
          person = month.people.find((p) => p.id === id);
        if (!person)
          throw new HrError(404, "El colaborador no figura en ese período");
        const data = {
          reviewed: input.reviewed,
          comment: input.comment,
          selectedNotes: input.selectedNotes,
        };
        const [old] = await rows<any>(
          sql`SELECT * FROM hr_private.monthly_checks WHERE employee_id=${id} AND period=${period} FOR UPDATE`,
        );
        if (
          old &&
          old.source_hash === input.sourceHash &&
          hash(old.data) === hash(data)
        )
          return { version: old.version };
        if (person.sourceHash !== input.sourceHash)
          throw new HrError(
            409,
            "Cambió la asistencia o alguna novedad. Tu borrador se conserva; revisá los cambios antes de validar",
          );
        if ((old?.version ?? 0) !== input.expectedVersion)
          throw new HrError(
            409,
            "Otra responsable actualizó esta revisión. Tu borrador se conserva; consultá la versión actual",
          );
        if (
          input.selectedNotes.some(
            (s) =>
              !person.notes.some(
                (n) =>
                  n.id === s.id &&
                  isMonthlyNoteEligible(n),
              ),
          )
        )
          throw new HrError(
            400,
            "Sólo se pueden validar novedades registradas, aprobadas o cerradas del período",
          );
        const [check] = await rows<any>(
          sql`INSERT INTO hr_private.monthly_checks(employee_id,period,source_hash,data,reviewed_by,version) VALUES(${id},${period},${input.sourceHash},${json(data)},${ctx.user.id},1) ON CONFLICT(employee_id,period) DO UPDATE SET source_hash=EXCLUDED.source_hash,data=EXCLUDED.data,reviewed_by=EXCLUDED.reviewed_by,version=hr_private.monthly_checks.version+1,updated_at=now() RETURNING version`,
        );
        await audit(ctx, "Revisión mensual de colaborador", {
          employeeId: id,
          confidential: true,
          data: {
            period,
            reviewed: input.reviewed,
            version: check.version,
            selected: input.selectedNotes.length,
          },
        });
        return check;
      });
      res.json(result);
    },
  );
  route("post", "/monthly/reports", "approve", async (ctx, req, res) => {
    requirePrivate(ctx, true);
    if (!allowed(ctx.user, "export"))
      throw new HrError(403, "Se requiere exportación de RRHH");
    const input = monthlySnapshotInput.parse(req.body),
      payloadHash = hash(input);
    const result = await atomic(async () => {
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('hr-monthly-report:'||${input.period}))`,
      );
      const [old] = await rows<any>(
        sql`SELECT id,payload_hash AS hash,revision FROM hr_private.monthly_reports WHERE request_id=${input.requestId}`,
      );
      if (old) {
        if (old.hash !== payloadHash)
          throw new HrError(
            409,
            "Ese envío ya guardó otra versión. Consultá el historial antes de iniciar uno nuevo",
          );
        return { id: old.id, revision: old.revision };
      }
      const month = await build(ctx, input.period);
      if (month.fingerprint !== input.expectedFingerprint)
        throw new HrError(
          409,
          "El mes cambió desde que lo consultaste. Actualizalo antes de guardar una versión",
        );
      const [revision] = await rows<any>(
        sql`SELECT COALESCE(max(revision),0)+1 AS n FROM hr_private.monthly_reports WHERE period=${input.period}`,
      );
      const [row] = await rows<any>(
        sql`INSERT INTO hr_private.monthly_reports(period,revision,request_id,payload_hash,fingerprint,data,created_by) VALUES(${input.period},${revision.n},${input.requestId},${payloadHash},${month.fingerprint},${json({ comment: input.comment, month })},${ctx.user.id}) RETURNING id,revision`,
      );
      await audit(ctx, "Versión mensual preparada para el estudio", {
        subjectId: row.id,
        confidential: true,
        data: {
          period: input.period,
          revision: row.revision,
          people: month.people.length,
          reviewed: month.people.filter(isReviewed).length,
        },
      });
      return row;
    });
    res.status(201).json(result);
  });
  route("get", "/monthly/reports/:id", "attendance", async (ctx, req, res) => {
    const row = await saved(ctx, z.string().uuid().parse(req.params.id));
    await audit(ctx, "Consulta de versión mensual", {
      subjectId: row.id,
      confidential: true,
      data: { period: row.period, revision: row.revision },
    });
    res.json({ id: row.id, revision: row.revision, ...row.data });
  });
  route(
    "get",
    "/monthly/reports/:id/export",
    "export",
    async (ctx, req, res) => {
      const row = await saved(ctx, z.string().uuid().parse(req.params.id)),
        kind = z
          .enum(["summary", "notes", "attendance"])
          .parse(req.query.kind ?? "summary");
      await audit(ctx, "Exportación mensual para el estudio", {
        subjectId: row.id,
        confidential: true,
        data: { period: row.period, revision: row.revision, kind },
      });
      const label = {
        summary: "resumen",
        notes: "novedades-validadas",
        attendance: "asistencia-detalle",
      }[kind];
      res
        .attachment(`rrhh-${row.period}-v${row.revision}-${label}.csv`)
        .type("text/csv")
        .send(monthlyCsv(row.data.month, kind, row.revision));
    },
  );
  route(
    "post",
    "/monthly/reports/:id/delivered",
    "approve",
    async (ctx, req, res) => {
      const id = z.string().uuid().parse(req.params.id),
        input = monthlyDeliveryInput.parse(req.body);
      await atomic(async () => {
        await saved(ctx, id);
        const [inserted] = await rows<any>(
          sql`INSERT INTO hr_private.monthly_dispatches(report_id,actor_id,note) VALUES(${id},${ctx.user.id},${input.note}) ON CONFLICT(report_id) DO NOTHING RETURNING report_id`,
        );
        if (inserted)
          await audit(ctx, "Versión mensual marcada como entregada", {
            subjectId: id,
            confidential: true,
            data: { note: input.note },
          });
      });
      res.sendStatus(204);
    },
  );
}
