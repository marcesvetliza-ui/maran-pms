import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { hrDate, sectors, type NoteInput } from "@shared/hr";
import { countLeaveDays, dependencyInput, trainingBatchInput, trainingInput, type OrgPerson, type TrainingDetails, type TrainingRow } from "@shared/hr-organization";
import { db, withDatabaseTransaction } from "../db";
import { allowed, audit, employee, HrError, json, rows, scopeFilter, today, type Context, type HrOrganizationRoute } from "./routes";

const uuid = z.string().uuid();
const trainingUpdate = z.object({ expectedVersion: z.number().int().nonnegative(), training: trainingInput }).strict();
const trainingFilters = z.object({ from: hrDate.optional(), to: hrDate.optional(), sector: z.enum(sectors).optional(), employeeId: uuid.optional() });

async function organization(ctx: Context) {
  const people = await rows<OrgPerson>(sql`SELECT e.id, concat_ws(' ',e.data->>'firstName',e.data->>'lastName') AS name,
    e.file_number AS "fileNumber", e.sector, e.data->>'position' AS position, e.data->>'supervisorId' AS "supervisorId", e.version
    FROM hr_private.employees e WHERE e.ended_on IS NULL AND ${scopeFilter(ctx.scope)}
    ORDER BY lower(e.data->>'lastName'),lower(e.data->>'firstName'),e.id`);
  const visible = new Set(people.map(person => person.id));
  return people.map(person => ({
    ...person, supervisorId: person.supervisorId && visible.has(person.supervisorId) ? person.supervisorId : null,
  }));
}

async function setSupervisor(ctx: Context, id: string, input: z.output<typeof dependencyInput>) {
  await withDatabaseTransaction(async () => {
    // Serialize writes across all sectors; two individually valid edits must not form a cycle together.
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('maran-hr-supervisors'))`);
    const person = await employee(ctx, id, { lock: true });
    if (person.endedOn) throw new HrError(409, "El colaborador está de baja");
    const [current] = await rows<{supervisorId: string | null; effectiveOn: string | null}>(sql`
      SELECT data->>'supervisorId' AS "supervisorId", data->>'supervisorEffectiveOn' AS "effectiveOn"
      FROM hr_private.employees WHERE id=${id}`);
    if (current.supervisorId && ctx.scope) await employee(ctx, current.supervisorId);
    if (input.supervisorId === id) throw new HrError(400, "Una persona no puede supervisarse a sí misma.");
    if (input.supervisorId) {
      const supervisor = await employee(ctx, input.supervisorId, { lock:true });
      if (supervisor.endedOn) throw new HrError(400, "El superior seleccionado está de baja.");
    }
    if (current.supervisorId === input.supervisorId && current.effectiveOn === input.effectiveOn) return;
    if (person.version !== input.expectedVersion) throw new HrError(409, "El legajo cambió. Actualizá el organigrama y reintentá.");
    if (input.effectiveOn > today() || input.effectiveOn < person.effectiveOn || (current.effectiveOn && input.effectiveOn < current.effectiveOn)) {
      throw new HrError(400, "La vigencia debe estar entre el último cambio y hoy.");
    }
    if (input.supervisorId) {
      const cycles = await rows(sql`WITH RECURSIVE chain(id) AS (
        SELECT ${input.supervisorId}::text UNION
        SELECT e.data->>'supervisorId' FROM chain c JOIN hr_private.employees e ON e.id::text=c.id
        WHERE e.data->>'supervisorId' IS NOT NULL
      ) SELECT id FROM chain WHERE id=${id}`);
      if (cycles.length) throw new HrError(409, "La dependencia formaría un ciclo.");
    }
    await db.execute(sql`UPDATE hr_private.employees SET data=data || ${json({
      supervisorId: input.supervisorId, supervisorEffectiveOn: input.effectiveOn,
    })}, version=version+1, updated_at=now() WHERE id=${id}`);
    const names = await rows<{id:string;name:string}>(sql`SELECT id, concat_ws(' ',data->>'firstName',data->>'lastName') AS name
      FROM hr_private.employees WHERE id IN (${current.supervisorId},${input.supervisorId})`);
    await audit(ctx, "Dependencia jerárquica actualizada", {
      employeeId: id, effectiveOn: input.effectiveOn,
      data: {
        previousSupervisorId: current.supervisorId, supervisorId: input.supervisorId,
        previousSupervisorName: names.find(row=>row.id===current.supervisorId)?.name ?? null,
        supervisorName: names.find(row=>row.id===input.supervisorId)?.name ?? null,
      },
    });
  });
}

type TrainingNote = NoteInput & { training?: TrainingDetails; trainingVersion?: number };
const trainingValues = (training: TrainingDetails) => ({
  training, startOn: training.startOn, endOn: training.endOn, description: training.name,
});

export function registerHrOrganization(route: HrOrganizationRoute) {
  route("get", "/organization", "view", async (ctx, _req, res) => { res.json(await organization(ctx)); });
  route("put", "/organization/:id", "edit", async (ctx, req, res) => {
    await setSupervisor(ctx, uuid.parse(req.params.id), dependencyInput.parse(req.body));
    res.sendStatus(204);
  });

  route("get", "/training", "view", async (ctx, req, res) => {
    const filters = trainingFilters.parse(req.query);
    const result = await rows<{id:string; employeeId:string; name:string; sector:string; data:TrainingNote; state:string; ended:boolean}>(sql`
      SELECT n.id, e.id AS "employeeId", concat_ws(' ',e.data->>'firstName',e.data->>'lastName') AS name,
        e.sector, n.data, n.state, (e.ended_on IS NOT NULL) AS ended
      FROM hr_private.notes n JOIN hr_private.employees e ON e.id=n.employee_id
      WHERE ${scopeFilter(ctx.scope)} AND (NOT n.confidential OR ${allowed(ctx.user,"confidential")})
        AND n.data->>'type'='Capacitación' AND n.state NOT IN ('anulada','rechazada')
        AND (${filters.employeeId ?? null}::uuid IS NULL OR e.id=${filters.employeeId ?? null}::uuid)
        AND (${filters.sector ?? null}::text IS NULL OR e.sector=${filters.sector ?? null})
        AND (${filters.from ?? null}::text IS NULL OR n.data->>'startOn'>=${filters.from ?? null})
        AND (${filters.to ?? null}::text IS NULL OR n.data->>'startOn'<=${filters.to ?? null})
      ORDER BY n.data->>'startOn' DESC, n.id`);
    res.json(result.map(({ data, state, ended, ...row }): TrainingRow => ({
      ...row, startOn: data.startOn, endOn: data.endOn, topic: data.training?.name ?? data.description,
      durationMinutes: data.training?.durationMinutes ?? null, provider: data.training?.provider ?? null,
      participation: data.training?.participation ?? (state === "pendiente" ? "Pendiente" : "Sin informar"),
      observations: data.training?.observations ?? null, version: data.trainingVersion ?? 0, editable: !ended,
    })));
  });

  route("post", "/training", "edit", async (ctx, req, res) => {
    const { requestId, employeeIds, training } = trainingBatchInput.parse(req.body);
    const ids = [...new Set(employeeIds)].sort();
    const requestFingerprint = createHash("sha256").update(JSON.stringify({ ids, training })).digest("hex");
    await withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"hr-training:" + requestId}))`);
      for (const id of ids) {
        const person = await employee(ctx,id,{lock:true});
        if (person.endedOn) throw new HrError(409, "Uno de los participantes está de baja.");
      }
      const existing = await rows<{fingerprint:string}>(sql`SELECT data->>'requestFingerprint' AS fingerprint
        FROM hr_private.notes WHERE data->>'type'='Capacitación' AND data->>'trainingBatchId'=${requestId}`);
      if (existing.length) {
        if (existing.length !== ids.length || existing.some(row => row.fingerprint !== requestFingerprint)) {
          throw new HrError(409, "La operación ya fue registrada con otros datos.");
        }
        return;
      }
      for (const id of ids) {
        const [note] = await rows<{id:string}>(sql`INSERT INTO hr_private.notes(employee_id,data,confidential,state)
          VALUES(${id},${json({ type:"Capacitación",kind:"anotacion", confidential:false, responsibleId:ctx.user.id,
            trainingBatchId:requestId,requestFingerprint,trainingVersion:0,...trainingValues(training) })},false,'registrada') RETURNING id`);
        await audit(ctx,"Capacitación registrada",{employeeId:id,subjectId:note.id});
      }
    });
    res.sendStatus(204);
  });

  route("put", "/training/:id", "edit", async (ctx, req, res) => {
    const id = uuid.parse(req.params.id);
    const { expectedVersion, training } = trainingUpdate.parse(req.body);
    const [owner] = await rows<{employeeId:string}>(sql`SELECT employee_id AS "employeeId" FROM hr_private.notes WHERE id=${id}`);
    if (!owner) throw new HrError(404,"Capacitación no encontrada");
    await withDatabaseTransaction(async () => {
      const person = await employee(ctx,owner.employeeId,{lock:true});
      if (person.endedOn) throw new HrError(409,"El colaborador está de baja");
      const [note] = await rows<{data:TrainingNote; confidential:boolean}>(sql`SELECT data, confidential FROM hr_private.notes WHERE id=${id}
        AND data->>'type'='Capacitación' AND state NOT IN ('rechazada','anulada')
        AND (${allowed(ctx.user,"confidential")} OR NOT confidential) FOR UPDATE`);
      if (!note) throw new HrError(404,"Capacitación no encontrada");
      if ((note.data.trainingVersion ?? 0) !== expectedVersion) throw new HrError(409,"La capacitación cambió. Actualizá antes de guardar.");
      await db.execute(sql`UPDATE hr_private.notes SET data=data || ${json({ ...trainingValues(training), trainingVersion:expectedVersion+1 })} WHERE id=${id}`);
      await audit(ctx,"Capacitación corregida",{employeeId:owner.employeeId,subjectId:id,confidential:note.confidential,
        data:{ previousDuration:note.data.training?.durationMinutes ?? null, duration:training.durationMinutes,
          previousParticipation:note.data.training?.participation ?? null, participation:training.participation }});
    });
    res.sendStatus(204);
  });

  route("get", "/employees/:id/leaves", "view", async (ctx, req, res) => {
    const id = uuid.parse(req.params.id);
    await employee(ctx,id);
    const privateAccess = allowed(ctx.user,"confidential");
    const result = await rows<{id:string;data:NoteInput;state:string;confidential:boolean;approved:boolean}>(sql`
      SELECT n.id,n.data,n.state,n.confidential,
        (n.state='aprobada' OR (n.state='cerrada' AND EXISTS(SELECT 1 FROM hr_private.events a WHERE
          a.employee_id=n.employee_id AND a.subject_id=n.id::text AND a.action='Estado de novedad actualizado' AND a.data->>'to'='aprobada'))) AS approved
      FROM hr_private.notes n JOIN hr_private.employees e ON e.id=n.employee_id
      WHERE e.id=${id} AND ${scopeFilter(ctx.scope)} AND n.data->>'type' IN ('Licencia','Vacaciones')
      ORDER BY n.data->>'startOn' DESC,n.id`);
    res.json(result.flatMap(({ id, data, state, confidential, approved }) => {
      if (confidential && !privateAccess && !approved) return [];
      const visible = !confidential || privateAccess;
      const endOn = data.endOn ?? data.startOn;
      return [{ id, startOn:data.startOn,endOn,state,approved, vacation:data.type === "Vacaciones",
        kind:visible ? data.leave?.kind ?? data.type : "Ausencia autorizada",
        rule:visible ? data.leave?.rule ?? null : null,
        days:visible && data.leave ? countLeaveDays(data.startOn,endOn,data.leave.rule,data.leave.countedDates) : null,
        returnOn:visible ? data.leave?.returnOn ?? null : null,
        description:visible ? data.description : null,
      }];
    }));
  });
}
