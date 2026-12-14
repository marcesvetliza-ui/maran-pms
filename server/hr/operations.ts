import type { Express, Request, Response } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { HR_ACCESS, hrDate } from "@shared/hr";
import {
  attendanceSummary,
  clockBatch,
  contractInput,
  instant,
  shiftInput,
  type ClockRecord,
  type Punch,
} from "@shared/hr-attendance";
import { addCalendarDays } from "@shared/nightAuditDate";
import { db, withDatabaseTransaction } from "../db";
import { hrBackupStatus } from "./backup";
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

type Route = (
  method: "get" | "post" | "put",
  path: string,
  permission: keyof typeof HR_ACCESS,
  action: (ctx: Context, req: Request, res: Response) => Promise<void>,
) => unknown;
const uuid = z.string().uuid();
const label = (e: any) => `${e.data.lastName}, ${e.data.firstName}`;
const sourceId = (req: Request) => uuid.parse(req.params.sourceId);
const globalOnly = (ctx: Context) => {
  if (ctx.scope)
    throw new HrError(403, "Esta configuración requiere acceso global");
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const millis = (s: unknown) => new Date(String(s)).getTime();
const textDate = (s: any) =>
  s instanceof Date ? s.toISOString().slice(0, 10) : s;

async function source(id: string, lock = false) {
  const [s] = await rows(
    sql`SELECT id,name,active FROM hr_private.clock_sources WHERE id=${id} ${lock ? sql`FOR UPDATE` : sql``}`,
  );
  if (!s || !s.active) throw new HrError(404, "Fichador no disponible");
  return s;
}
async function batch(
  ctx: Context | null,
  id: string,
  records: ClockRecord[],
  commit: boolean,
) {
  return withDatabaseTransaction(async () => {
    await source(id, true);
    const result: Array<{
      row: number;
      code: string;
      employee: string;
      at: string;
      direction: string;
      duplicate: boolean;
    }> = [];
    const seen = new Map<string, string>();
    let inserted = 0;
    for (let index = 0; index < records.length; index++) {
      const r = records[index];
      if (Date.parse(r.at) > Date.now() + 5 * 60000)
        throw new HrError(
          400,
          `Fila ${index + 1}: la fichada está en el futuro`,
        );
      const [mapping] =
        await rows<any>(sql`SELECT e.id,e.data,e.ended_on AS "endedOn",e.data->>'hiredOn' AS "hiredOn" FROM hr_private.clock_identities i JOIN hr_private.employees e ON e.id=i.employee_id
    WHERE i.source_id=${id} AND i.external_code=${r.code} ${ctx ? sql`AND ${scopeFilter(ctx.scope)}` : sql``}`);
      if (!mapping)
        throw new HrError(
          400,
          `Fila ${index + 1}: código sin vínculo autorizado. No se importó el lote`,
        );
      const localDay = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Argentina/Buenos_Aires",
      }).format(new Date(r.at));
      if (
        (mapping.endedOn && localDay > textDate(mapping.endedOn)) ||
        (mapping.hiredOn && localDay < mapping.hiredOn)
      )
        throw new HrError(400, `Fila ${index + 1}: fuera del período laboral`);
      const externalId = hash(r.externalId),
        fingerprint = `${r.code}|${new Date(r.at).toISOString()}|${r.direction}`;
      if (seen.has(externalId) && seen.get(externalId) !== fingerprint)
        throw new HrError(
          409,
          `Fila ${index + 1}: referencia repetida con otros datos`,
        );
      const [old] = await rows<any>(
        sql`SELECT external_code,occurred_at,direction FROM hr_private.clock_events WHERE source_id=${id} AND (external_id=${externalId} OR (external_code=${r.code} AND occurred_at=${r.at}::timestamptz AND direction=${r.direction}))`,
      );
      if (
        old &&
        (old.external_code !== r.code ||
          millis(old.occurred_at) !== Date.parse(r.at) ||
          old.direction !== r.direction)
      )
        throw new HrError(
          409,
          `Fila ${index + 1}: el original tiene otros datos; usá una corrección`,
        );
      const duplicate =
        !!old ||
        seen.has(externalId) ||
        [...seen.values()].includes(fingerprint);
      seen.set(externalId, fingerprint);
      if (commit && !duplicate) {
        await db.execute(
          sql`INSERT INTO hr_private.clock_events(source_id,employee_id,external_id,external_code,occurred_at,direction) VALUES(${id},${mapping.id},${externalId},${r.code},${r.at}::timestamptz,${r.direction})`,
        );
        inserted++;
      }
      result.push({
        row: index + 1,
        code: r.code,
        employee: label(mapping),
        at: r.at,
        direction: r.direction,
        duplicate,
      });
    }
    if (commit) {
      await db.execute(
        sql`UPDATE hr_private.clock_sources SET last_received_at=now() WHERE id=${id}`,
      );
      if (ctx && inserted)
        await audit(ctx, "Importación de fichadas", {
          subjectId: id,
          data: { inserted, duplicates: records.length - inserted },
        });
    }
    return {
      rows: result,
      inserted,
      duplicates: result.filter((r) => r.duplicate).length,
    };
  });
}

/** Device token accepts mapped punches only; no personnel or biometric data, no session impersonation. */
export function registerClockIngest(app: Express) {
  app.post("/api/hr/clock-ingest", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
        req.header("authorization") ?? "",
      )?.[1];
      if (!token) {
        res.sendStatus(401);
        return;
      }
      const [s] = await rows<any>(
        sql`SELECT id FROM hr_private.clock_sources WHERE token_hash=${hash(token)} AND active`,
      );
      if (!s) {
        res.sendStatus(401);
        return;
      }
      if (!hrBackupStatus().ready) {
        res
          .status(503)
          .json({ message: "El respaldo privado debe estar verificado" });
        return;
      }
      const input = clockBatch.parse(req.body);
      const result = await batch(null, s.id, input.records, true);
      res.json({ inserted: result.inserted, duplicates: result.duplicates });
    } catch (e) {
      res
        .status(
          e instanceof HrError ? e.status : e instanceof ZodError ? 400 : 500,
        )
        .json({
          message:
            e instanceof HrError
              ? e.message
              : "No se pudo importar el lote de fichadas",
        });
    }
  });
}

async function daily(ctx: Context, date: string, attendanceOnly = false) {
  const start = Date.parse(date + "T00:00:00-03:00"),
    end = Date.parse(addCalendarDays(date, 1) + "T00:00:00-03:00");
  const people = await rows<any>(
    sql`SELECT e.id,e.file_number AS "fileNumber",e.sector,e.data,e.ended_on AS "endedOn" FROM hr_private.employees e WHERE ${scopeFilter(ctx.scope)} AND (e.ended_on IS NULL OR e.ended_on>=${date}::date) AND (e.data->>'hiredOn' IS NULL OR e.data->>'hiredOn'<=${date}) ORDER BY e.data->>'lastName',e.id`,
  );
  const notes = attendanceOnly
    ? []
    : await rows<any>(
        sql`SELECT n.id,n.employee_id AS "employeeId",n.data,n.confidential FROM hr_private.notes n JOIN hr_private.employees e ON e.id=n.employee_id WHERE ${scopeFilter(ctx.scope)} AND n.state IN ('registrada','aprobada') AND n.data->>'startOn'<=${date} AND COALESCE(n.data->>'endOn',n.data->>'startOn')>=${date} AND (${allowed(ctx.user, "confidential")} OR NOT n.confidential OR (n.state='aprobada' AND n.data->>'type' IN ('Ausencia','Licencia','Vacaciones','Certificado')))`,
      );
  const visibleNotes = notes.map((n) => ({
    id: n.id,
    employeeId: n.employeeId,
    type:
      n.confidential && !allowed(ctx.user, "confidential")
        ? "Ausencia autorizada"
        : n.data.type,
    startOn: n.data.startOn,
    endOn: n.data.endOn ?? n.data.startOn,
  }));
  const contracts = attendanceOnly
    ? []
    : await rows<any>(
        sql`SELECT c.id,c.employee_id AS "employeeId",c.data,c.version,c.active FROM hr_private.contracts c JOIN hr_private.employees e ON e.id=c.employee_id WHERE ${scopeFilter(ctx.scope)} AND c.active AND e.ended_on IS NULL ORDER BY c.data->>'endsOn',c.id`,
      );
  const shifts =
    !attendanceOnly && allowed(ctx.user, "attendance")
      ? await rows<any>(
          sql`SELECT s.id,s.employee_id AS "employeeId",s.starts_at AS "startsAt",s.ends_at AS "endsAt",s.note FROM hr_private.shifts s JOIN hr_private.employees e ON e.id=s.employee_id WHERE ${scopeFilter(ctx.scope)} AND NOT s.cancelled AND s.starts_at<${new Date(end).toISOString()}::timestamptz AND s.ends_at>${new Date(start).toISOString()}::timestamptz ORDER BY s.starts_at,s.id`,
        )
      : [];
  let attendance: any[] = [];
  if (allowed(ctx.user, "attendance")) {
    const punches = await rows<Punch>(sql`WITH effective AS (
   SELECT p.id,p.employee_id AS "employeeId",p.occurred_at AS at,p.direction,'Fichador' AS origin FROM hr_private.clock_events p JOIN hr_private.employees e ON e.id=p.employee_id WHERE ${scopeFilter(ctx.scope)} AND NOT EXISTS(SELECT 1 FROM hr_private.clock_adjustments a WHERE a.target_id=p.id AND a.state='aprobada')
   UNION ALL SELECT a.id,a.employee_id AS "employeeId",a.occurred_at AS at,a.direction,'Corrección aprobada' AS origin FROM hr_private.clock_adjustments a JOIN hr_private.employees e ON e.id=a.employee_id WHERE ${scopeFilter(ctx.scope)} AND a.state='aprobada' AND a.occurred_at IS NOT NULL
  ), bounded AS (SELECT * FROM effective WHERE at>=${new Date(start - 72 * 3600000).toISOString()}::timestamptz AND at<${new Date(end + 24 * 3600000).toISOString()}::timestamptz
   UNION ALL (SELECT DISTINCT ON ("employeeId") * FROM effective WHERE at<${new Date(start - 72 * 3600000).toISOString()}::timestamptz ORDER BY "employeeId",at DESC,id DESC)) SELECT * FROM bounded ORDER BY at,id`);
    const corrections = attendanceOnly
      ? []
      : await rows<any>(
          sql`SELECT a.id,a.employee_id AS "employeeId",a.target_id AS "targetId",a.occurred_at AS at,a.direction,a.reason,a.state,a.actor_id AS "actorId",a.decided_by AS "decidedBy" FROM hr_private.clock_adjustments a JOIN hr_private.employees e ON e.id=a.employee_id WHERE ${scopeFilter(ctx.scope)} AND (a.state='pendiente' OR (a.state='aprobada' AND ((a.occurred_at>=${new Date(start).toISOString()}::timestamptz AND a.occurred_at<${new Date(end).toISOString()}::timestamptz) OR a.target_id IN(SELECT p.id FROM hr_private.clock_events p WHERE p.employee_id=e.id AND p.occurred_at>=${new Date(start).toISOString()}::timestamptz AND p.occurred_at<${new Date(end).toISOString()}::timestamptz)))) ORDER BY a.created_at`,
        );
    const reception = await rows<any>(
      sql`SELECT i.employee_id AS "employeeId",s.last_received_at AS "lastReceivedAt" FROM hr_private.clock_identities i JOIN hr_private.clock_sources s ON s.id=i.source_id JOIN hr_private.employees e ON e.id=i.employee_id WHERE ${scopeFilter(ctx.scope)} AND s.active`,
    );
    attendance = people.map((e) => {
      const events = punches
        .filter((p) => p.employeeId === e.id)
        .map((p) => ({ ...p, at: new Date(p.at).toISOString() }));
      const summary = attendanceSummary(events, start, end);
      const feeds = reception.filter((s) => s.employeeId === e.id);
      const fresh =
        feeds.length > 0 &&
        feeds.every(
          (s) =>
            s.lastReceivedAt &&
            Date.now() - millis(s.lastReceivedAt) < 15 * 60000,
        );
      if (date === today() && summary.present && !fresh)
        summary.anomalies.push(
          "Recepción desactualizada: confirmar salida o sincronizar fichador",
        );
      return {
        employeeId: e.id,
        ...summary,
        fresh,
        present: date === today() && summary.present && fresh,
        punches: events.filter(
          (p) => Date.parse(p.at) >= start && Date.parse(p.at) < end,
        ),
        corrections: corrections.filter((a) => a.employeeId === e.id),
      };
    });
  }
  return {
    date,
    generatedAt: new Date().toISOString(),
    people: people.map((e) => ({
      id: e.id,
      name: label(e),
      sector: e.sector,
      fileNumber: e.fileNumber,
      modality: e.data.modality,
    })),
    notes: visibleNotes,
    contracts,
    shifts,
    attendance,
    attendanceVisible: allowed(ctx.user, "attendance"),
  };
}

export async function attendanceReport(ctx: Context, query: any, detailed = false) {
  const from = hrDate.parse(query.from ?? today()),
    to = hrDate.parse(query.to ?? from);
  if (from > to || to > addCalendarDays(from, 30))
    throw new HrError(400, "Elegí un período de hasta 31 días");
  const records: Array<{
    date: string;
    employeeId: string;
    fileNumber: string;
    name: string;
    sector: string;
    minutes: number;
    anomalies: string[];
    punchCount?: number;
  }> = [];
  for (let date = from; date <= to; date = addCalendarDays(date, 1)) {
    const d = await daily(ctx, date, true);
    for (const e of d.people) {
      const a = d.attendance.find((a) => a.employeeId === e.id);
      records.push({
        date,
        employeeId: e.id,
        fileNumber: e.fileNumber,
        name: e.name,
        sector: e.sector,
        minutes: a?.minutes ?? 0,
        anomalies: a?.anomalies ?? [],
        ...(detailed ? { punchCount: a?.punches.length ?? 0 } : {}),
      });
    }
  }
  return { from, to, generatedAt: new Date().toISOString(), records };
}
const csvCell = (x: unknown) =>
  '"' +
  String(x ?? "")
    .replace(/^(?:\s*[=+@-]|[\t\r\n])/, "'$&")
    .replaceAll('"', '""') +
  '"';

export function registerHrOperations(route: Route) {
  route(
    "get",
    "/clock-connector/download",
    "configure",
    async (ctx, _req, res) => {
      globalOnly(ctx);
      const filename = existsSync(path.resolve("dist/hr-clock-connector.py"))
        ? path.resolve("dist/hr-clock-connector.py")
        : path.resolve("script/hr-clock-connector.py");
      res.download(filename, "hr-clock-connector.py");
    },
  );
  route("get", "/dashboard", "view", async (ctx, req, res) => {
    const date = hrDate.parse(req.query.date ?? today());
    res.json(await daily(ctx, date));
  });
  route("get", "/employees/:id/contracts", "view", async (ctx, req, res) => {
    const id = uuid.parse(req.params.id);
    await employee(ctx, id);
    res.json(
      await rows(
        sql`SELECT id,data,version,active FROM hr_private.contracts WHERE employee_id=${id} ORDER BY created_at DESC`,
      ),
    );
  });
  for (const method of ["post", "put"] as const)
    route(
      method,
      "/employees/:id/contracts" + (method === "put" ? "/:contractId" : ""),
      "edit",
      async (ctx, req, res) => {
        const id = uuid.parse(req.params.id),
          input = contractInput.parse(req.body);
        const { expectedVersion, ...data } = input;
        const result = await withDatabaseTransaction(async () => {
          const e = await employee(ctx, id, { lock: true });
          if (e.endedOn) throw new HrError(409, "El colaborador está de baja");
          if (method === "put") {
            const [previous] = await rows<any>(
              sql`SELECT data FROM hr_private.contracts WHERE id=${uuid.parse(req.params.contractId)} AND employee_id=${id}`,
            );
            const [c] = await rows(
              sql`UPDATE hr_private.contracts SET data=${json(data)},version=version+1 WHERE id=${uuid.parse(req.params.contractId)} AND employee_id=${id} AND version=${expectedVersion ?? -1} RETURNING id,data,version,active`,
            );
            if (!c)
              throw new HrError(
                409,
                "El contrato cambió; actualizá la consulta",
              );
            await audit(ctx, "Contrato actualizado", {
              employeeId: id,
              subjectId: String(c.id),
              data: {
                ...data,
                previousKind: previous?.data.kind,
                previousStartsOn: previous?.data.startsOn,
                previousEndsOn: previous?.data.endsOn,
                previousPosition: previous?.data.position,
              },
            });
            return c;
          }
          const [c] = await rows(
            sql`INSERT INTO hr_private.contracts(employee_id,data) VALUES(${id},${json(data)}) RETURNING id,data,version,active`,
          );
          await audit(ctx, "Contrato registrado", {
            employeeId: id,
            subjectId: String(c.id),
            data,
          });
          return c;
        });
        res.status(method === "post" ? 201 : 200).json(result);
      },
    );
  route(
    "put",
    "/employees/:id/contracts/:contractId/retire",
    "edit",
    async (ctx, req, res) => {
      await withDatabaseTransaction(async () => {
        const id = uuid.parse(req.params.id);
        await employee(ctx, id, { lock: true });
        const [c] = await rows(
          sql`UPDATE hr_private.contracts SET active=false,version=version+1 WHERE id=${uuid.parse(req.params.contractId)} AND employee_id=${id} AND version=${z.number().int().parse(req.body.expectedVersion)} AND active RETURNING id`,
        );
        if (!c) throw new HrError(409, "El contrato cambió");
        await audit(ctx, "Contrato desactivado", {
          employeeId: id,
          subjectId: String(c.id),
        });
      });
      res.sendStatus(204);
    },
  );
  route(
    "post",
    "/employees/:id/shifts",
    "attendanceWrite",
    async (ctx, req, res) => {
      if (!allowed(ctx.user, "attendance"))
        throw new HrError(403, "Se requiere consulta de asistencia");
      const input = shiftInput.parse(req.body),
        id = uuid.parse(req.params.id);
      await withDatabaseTransaction(async () => {
        const e = await employee(ctx, id, { lock: true });
        if (e.endedOn) throw new HrError(409, "El colaborador está de baja");
        const [overlap] = await rows(
          sql`SELECT id FROM hr_private.shifts WHERE employee_id=${id} AND NOT cancelled AND starts_at<${input.endsAt}::timestamptz AND ends_at>${input.startsAt}::timestamptz`,
        );
        if (overlap) throw new HrError(409, "El turno se superpone con otro");
        await db.execute(
          sql`INSERT INTO hr_private.shifts(employee_id,starts_at,ends_at,note) VALUES(${id},${input.startsAt}::timestamptz,${input.endsAt}::timestamptz,${input.note})`,
        );
        await audit(ctx, "Turno programado", { employeeId: id });
      });
      res.sendStatus(201);
    },
  );
  route(
    "put",
    "/employees/:id/shifts/:shiftId/cancel",
    "attendanceWrite",
    async (ctx, req, res) => {
      await withDatabaseTransaction(async () => {
        const id = uuid.parse(req.params.id);
        await employee(ctx, id, { lock: true });
        const [s] = await rows(
          sql`UPDATE hr_private.shifts SET cancelled=true WHERE id=${uuid.parse(req.params.shiftId)} AND employee_id=${id} AND NOT cancelled RETURNING id`,
        );
        if (!s) throw new HrError(404, "Turno no encontrado");
        await audit(ctx, "Turno cancelado", {
          employeeId: id,
          subjectId: String(s.id),
        });
      });
      res.sendStatus(204);
    },
  );
  route("get", "/clock-sources", "view", async (ctx, _req, res) => {
    if (
      !(
        (allowed(ctx.user, "configure") && !ctx.scope) ||
        (allowed(ctx.user, "attendanceWrite") &&
          allowed(ctx.user, "attendance"))
      )
    )
      throw new HrError(403, "No tenés permiso para consultar fichadores");
    res.json(
      await rows(
        sql`SELECT s.id,s.name,s.active,s.last_received_at AS "lastReceivedAt" FROM hr_private.clock_sources s WHERE ${ctx.scope ? sql`EXISTS(SELECT 1 FROM hr_private.clock_identities i JOIN hr_private.employees e ON e.id=i.employee_id WHERE i.source_id=s.id AND ${scopeFilter(ctx.scope)})` : sql`true`} ORDER BY s.created_at`,
      ),
    );
  });
  route("post", "/clock-sources", "configure", async (ctx, req, res) => {
    globalOnly(ctx);
    const name = z.string().trim().min(1).max(100).parse(req.body.name),
      token = randomBytes(32).toString("base64url");
    let id: string = "";
    await withDatabaseTransaction(async () => {
      const [s] = await rows(
        sql`INSERT INTO hr_private.clock_sources(name,token_hash) VALUES(${name},${hash(token)}) RETURNING id`,
      );
      id = String(s.id);
      await audit(ctx, "Fichador configurado", { subjectId: id });
    });
    res.status(201).json({ id, token });
  });
  route(
    "put",
    "/clock-sources/:sourceId",
    "configure",
    async (ctx, req, res) => {
      globalOnly(ctx);
      const id = sourceId(req),
        input = z
          .object({ active: z.boolean(), rotate: z.boolean().default(false) })
          .strict()
          .parse(req.body),
        token = input.rotate
          ? randomBytes(32).toString("base64url")
          : undefined;
      await withDatabaseTransaction(async () => {
        const [s] = await rows(
          sql`UPDATE hr_private.clock_sources SET active=${input.active} ${token ? sql`,token_hash=${hash(token)}` : sql``} WHERE id=${id} RETURNING id`,
        );
        if (!s) throw new HrError(404, "Fichador no encontrado");
        await audit(ctx, "Acceso del fichador actualizado", { subjectId: id });
      });
      res.json({ id, token });
    },
  );
  route(
    "get",
    "/clock-sources/:sourceId/identities",
    "configure",
    async (ctx, req, res) => {
      globalOnly(ctx);
      res.json(
        await rows(
          sql`SELECT external_code AS code,employee_id AS "employeeId" FROM hr_private.clock_identities WHERE source_id=${sourceId(req)} ORDER BY external_code`,
        ),
      );
    },
  );
  route(
    "put",
    "/clock-sources/:sourceId/identities",
    "configure",
    async (ctx, req, res) => {
      globalOnly(ctx);
      const id = sourceId(req),
        input = z
          .object({ code: z.string().trim().min(1).max(80), employeeId: uuid, expectedEmployeeId: uuid.nullable().optional() })
          .strict()
          .parse(req.body);
      await withDatabaseTransaction(async () => {
        await source(id, true);
        const [current] = await rows<{ employee_id: string }>(sql`SELECT employee_id FROM hr_private.clock_identities WHERE source_id=${id} AND external_code=${input.code}`);
        if (input.expectedEmployeeId !== undefined && (current?.employee_id ?? null) !== input.expectedEmployeeId && current?.employee_id !== input.employeeId) {
          throw new HrError(409, "El vínculo cambió mientras lo revisabas. Volvé a consultar antes de guardar.");
        }
        const e = await employee(ctx, input.employeeId, { lock: true });
        if (e.endedOn) throw new HrError(409, "El colaborador está de baja");
        const [used] = await rows<any>(
          sql`SELECT employee_id FROM hr_private.clock_events WHERE source_id=${id} AND external_code=${input.code} LIMIT 1`,
        );
        if (used && used.employee_id !== input.employeeId)
          throw new HrError(
            409,
            "El código ya tiene fichadas de otra persona; configurá un nuevo origen para preservar el historial",
          );
        await db.execute(
          sql`INSERT INTO hr_private.clock_identities(source_id,external_code,employee_id) VALUES(${id},${input.code},${input.employeeId}) ON CONFLICT(source_id,external_code) DO UPDATE SET employee_id=EXCLUDED.employee_id`,
        );
        await audit(ctx, "Código de fichador vinculado", {
          employeeId: input.employeeId,
          subjectId: id,
        });
      });
      res.sendStatus(204);
    },
  );
  for (const preview of [true, false])
    route(
      "post",
      preview ? "/attendance/import/preview" : "/attendance/import",
      "attendanceWrite",
      async (ctx, req, res) => {
        if (!allowed(ctx.user, "attendance"))
          throw new HrError(403, "Se requiere consulta de asistencia");
        const input = z
          .object({ sourceId: uuid, records: clockBatch.shape.records })
          .strict()
          .parse(req.body);
        res.json(await batch(ctx, input.sourceId, input.records, !preview));
      },
    );
  route(
    "post",
    "/employees/:id/attendance/corrections",
    "attendanceWrite",
    async (ctx, req, res) => {
      if (!allowed(ctx.user, "attendance"))
        throw new HrError(403, "Se requiere consulta de asistencia");
      const id = uuid.parse(req.params.id),
        input = z
          .object({
            targetId: uuid.nullable(),
            at: instant.nullable(),
            direction: z.enum(["in", "out"]).nullable(),
            reason: z.string().trim().min(5).max(500),
          })
          .strict()
          .refine(
            (x) => !!x.at === !!x.direction && (!!x.at || !!x.targetId),
            "Revisá la corrección",
          )
          .parse(req.body);
      if (input.at && Date.parse(input.at) > Date.now() + 5 * 60000)
        throw new HrError(400, "La fichada no puede estar en el futuro");
      await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        if (
          input.targetId &&
          !(
            await rows(
              sql`SELECT id FROM hr_private.clock_events WHERE id=${input.targetId} AND employee_id=${id}`,
            )
          ).length
        )
          throw new HrError(404, "Fichada no encontrada");
        await db.execute(
          sql`INSERT INTO hr_private.clock_adjustments(employee_id,target_id,occurred_at,direction,reason,actor_id) VALUES(${id},${input.targetId},${input.at}::timestamptz,${input.direction},${input.reason},${ctx.user.id})`,
        );
        await audit(ctx, "Corrección de asistencia solicitada", {
          employeeId: id,
        });
      });
      res.sendStatus(201);
    },
  );
  route(
    "put",
    "/employees/:id/attendance/corrections/:correctionId",
    "attendanceApprove",
    async (ctx, req, res) => {
      if (!allowed(ctx.user, "attendance"))
        throw new HrError(403, "Se requiere consulta de asistencia");
      const id = uuid.parse(req.params.id),
        state = z.enum(["aprobada", "rechazada"]).parse(req.body.state);
      await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        const [c] = await rows<any>(
          sql`SELECT id,actor_id FROM hr_private.clock_adjustments WHERE id=${uuid.parse(req.params.correctionId)} AND employee_id=${id} AND state='pendiente' FOR UPDATE`,
        );
        if (!c) throw new HrError(409, "La solicitud ya fue resuelta");
        if (c.actor_id === ctx.user.id)
          throw new HrError(
            403,
            "La corrección debe decidirla otra persona autorizada",
          );
        await db.execute(
          sql`UPDATE hr_private.clock_adjustments SET state=${state},decided_by=${ctx.user.id} WHERE id=${c.id}`,
        );
        await audit(ctx, "Corrección de asistencia " + state, {
          employeeId: id,
          subjectId: c.id,
        });
      });
      res.sendStatus(204);
    },
  );
  route(
    "put",
    "/employees/:id/attendance/corrections/:correctionId/revoke",
    "attendanceApprove",
    async (ctx, req, res) => {
      if (!allowed(ctx.user, "attendance"))
        throw new HrError(403, "Se requiere consulta de asistencia");
      const id = uuid.parse(req.params.id),
        reason = z.string().trim().min(5).max(500).parse(req.body.reason);
      await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        const [c] = await rows<any>(
          sql`SELECT id,decided_by FROM hr_private.clock_adjustments WHERE id=${uuid.parse(req.params.correctionId)} AND employee_id=${id} AND state='aprobada' FOR UPDATE`,
        );
        if (!c) throw new HrError(409, "La corrección ya no está aprobada");
        if (c.decided_by === ctx.user.id)
          throw new HrError(
            403,
            "La revocación requiere otra persona autorizada",
          );
        await db.execute(
          sql`UPDATE hr_private.clock_adjustments SET state='revocada' WHERE id=${c.id}`,
        );
        await audit(ctx, "Aprobación de asistencia revocada", {
          employeeId: id,
          subjectId: c.id,
          confidential: true,
          data: { reason },
        });
      });
      res.sendStatus(204);
    },
  );
  route(
    "get",
    "/employees/:id/attendance/history",
    "attendance",
    async (ctx, req, res) => {
      const id = uuid.parse(req.params.id),
        date = hrDate.parse(req.query.date ?? today());
      await employee(ctx, id);
      const from = date + "T00:00:00-03:00",
        to = addCalendarDays(date, 1) + "T00:00:00-03:00";
      const originals = await rows(
        sql`SELECT p.id,p.occurred_at AS at,p.direction,p.received_at AS "receivedAt",s.name AS source FROM hr_private.clock_events p JOIN hr_private.clock_sources s ON s.id=p.source_id WHERE p.employee_id=${id} AND p.occurred_at>=${from}::timestamptz AND p.occurred_at<${to}::timestamptz ORDER BY p.occurred_at,p.id LIMIT 5001`,
      );
      const corrections = await rows(
        sql`SELECT a.id,a.target_id AS "targetId",a.occurred_at AS at,a.direction,a.reason,a.state,a.created_at AS "createdAt",a.actor_id AS "actorId",a.decided_by AS "decidedBy" FROM hr_private.clock_adjustments a WHERE a.employee_id=${id} AND ((a.occurred_at>=${from}::timestamptz AND a.occurred_at<${to}::timestamptz) OR a.target_id IN (SELECT p.id FROM hr_private.clock_events p WHERE p.employee_id=${id} AND p.occurred_at>=${from}::timestamptz AND p.occurred_at<${to}::timestamptz)) ORDER BY a.created_at,a.id LIMIT 5001`,
      );
      if (originals.length > 5000 || corrections.length > 5000)
        throw new HrError(
          400,
          "Hay demasiados registros para este día; consultá a Administración",
        );
      res.json({ originals, corrections });
    },
  );
  route("get", "/attendance/report", "attendance", async (ctx, req, res) => {
    res.json(await attendanceReport(ctx, req.query));
  });
  route("get", "/attendance/report/export", "export", async (ctx, req, res) => {
    if (!allowed(ctx.user, "attendance"))
      throw new HrError(403, "Se requiere consulta de asistencia");
    const report = await attendanceReport(ctx, req.query);
    const lines = [
      [
        "Fecha",
        "Legajo",
        "Colaborador",
        "Sector",
        "Minutos registrados",
        "A revisar",
      ],
      ...report.records.map((r) => [
        r.date,
        r.fileNumber,
        r.name,
        r.sector,
        r.minutes,
        r.anomalies.join("; "),
      ]),
    ];
    await audit(ctx, "Exportación de período de asistencia", {
      data: { from: report.from, to: report.to, count: report.records.length },
    });
    res
      .attachment(`asistencia-${report.from}-${report.to}.csv`)
      .type("text/csv")
      .send("\ufeff" + lines.map((r) => r.map(csvCell).join(";")).join("\r\n"));
  });
  route("get", "/attendance/export", "export", async (ctx, req, res) => {
    if (!allowed(ctx.user, "attendance"))
      throw new HrError(403, "Se requiere consulta de asistencia");
    const date = hrDate.parse(req.query.date ?? today()),
      data = await daily(ctx, date);
    const csv = [
      [
        "Fecha",
        "Legajo",
        "Colaborador",
        "Sector",
        "Minutos registrados",
        "A revisar",
      ],
      ...data.people.map((e) => {
        const a = data.attendance.find((a) => a.employeeId === e.id);
        return [
          date,
          e.fileNumber,
          e.name,
          e.sector,
          a?.minutes ?? 0,
          a?.anomalies.join("; ") ?? "",
        ];
      }),
    ]
      .map((r) => r.map(csvCell).join(";"))
      .join("\r\n");
    await audit(ctx, "Exportación diaria de asistencia", {
      data: { date, count: data.people.length },
    });
    res
      .attachment(`asistencia-${date}.csv`)
      .type("text/csv")
      .send("\ufeff" + csv);
  });
}
