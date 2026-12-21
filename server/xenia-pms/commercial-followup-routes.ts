import type { Express, Request, Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "../db";
import { requireAuth } from "../auth";
import type { XeniaPmsConfig } from './config';
import { hasPermission } from "../permissions";
import { getArgentinaToday } from "../db-storage";
import {
  XENIA_FOLLOWUP as P,
  XENIA_FOLLOWUP_ROOT as ROOT,
  commercialCreate,
  commercialEdit,
  commercialAction,
  commercialContactKeys,
  type CommercialLink,
} from "@shared/commercialFollowup";
const rows = async (q: SQL): Promise<any[]> => (await db.execute(q)).rows;
const fail = (message: string, status = 409): never => {
  throw Object.assign(new Error(message), { status });
};
const allowed = (req: Request, key: string) =>
  hasPermission(req.user!.role, key);
const actor = (req: Request) => ({
  id: req.user!.id,
  name: req.user!.fullName || req.user!.username,
});
const canonical = (v: any): any =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v;
const stamp = (v: any) => (v instanceof Date ? v.toISOString() : v);
async function activity(
  req: Request,
  id: string,
  kind: string,
  notes: string,
  detail: any = {},
) {
  await db.execute(
    sql`INSERT INTO commercial_activities(id,opportunity_id,kind,notes,detail,actor_id,actor_name) VALUES(${randomUUID()},${id},${kind},${notes},${JSON.stringify(detail)}::jsonb,${actor(req).id},${actor(req).name})`,
  );
  // The generic audit is filtered by this module's view permission.
  await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)
 VALUES(${actor(req).id},${actor(req).name},'update','commercial_followup','commercial_opportunity',${id},${"Seguimiento comercial: " + kind},${JSON.stringify({ kind })},${req.ip ?? null},now())`);
}
async function mutate(
  req: Request,
  kind: string,
  input: any,
  run: () => Promise<any>,
) {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(canonical({ kind, input, actor: actor(req).id })))
    .digest("hex");
  return withDatabaseTransaction(async () => {
    await db.execute(sql`SET LOCAL lock_timeout='5s'`);
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${"commercial-operation:" + input.requestId}))`,
    );
    const [old] = await rows(
      sql`SELECT * FROM commercial_operations WHERE request_id=${input.requestId}`,
    );
    if (old) {
      if (old.request_hash !== fingerprint)
        fail("Ese envío ya se guardó con otros datos. Consultá su resultado");
      return old.result;
    }
    const result = await run();
    await db.execute(
      sql`INSERT INTO commercial_operations(request_id,request_hash,actor_id,result) VALUES(${input.requestId},${fingerprint},${actor(req).id},${JSON.stringify(result)}::jsonb)`,
    );
    return result;
  });
}
async function opportunity(id: string, lock = false) {
  const [r] = await rows(
    sql`SELECT o.*,u.full_name AS owner_name FROM commercial_opportunities o LEFT JOIN system_users u ON u.id=o.owner_id WHERE o.id=${id} ${lock ? sql`FOR UPDATE OF o` : sql``}`,
  );
  return r ?? fail("Seguimiento no encontrado", 404);
}
function keys(r: any) {
  return commercialContactKeys({
    guestId: r.guest_id,
    email: r.email,
    phone: r.phone,
  });
}
async function noContact(r: any) {
  const k = keys(r).filter((x) => !x.startsWith("guest:")),
    digits = (r.phone || "").replace(/\D/g, "");
  const [legacy] =
    await rows(sql`SELECT 1 FROM hospitality_marketing_exclusions ex JOIN guests g ON g.id=ex.guest_id WHERE ex.blocked=true AND (
  g.id=${r.guest_id ?? null} OR NULLIF(lower(trim(g.email)),'')=NULLIF(lower(trim(${r.email || ""})), '') OR
  ${digits.length >= 6 ? sql`regexp_replace(g.phone,'[^0-9]','','g')=${digits}` : sql`false`}) LIMIT 1`);
  return (
    !!legacy ||
    (k.length > 0 &&
      (
        await rows(
          sql`SELECT contact_key FROM commercial_contact_preferences WHERE contact_key IN (${sql.join(
            k.map((x) => sql`${x}`),
            sql`,`,
          )}) AND blocked=true LIMIT 1`,
        )
      ).length > 0)
  );
}
async function preserveExclusion(f: any, req: Request, force = false) {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('commercial-contact-preferences'))`,
  );
  if (
    !force &&
    !(await noContact({ guest_id: f.guestId, email: f.email, phone: f.phone }))
  )
    return;
  for (const key of commercialContactKeys({ email: f.email, phone: f.phone })) {
    await db.execute(
      sql`INSERT INTO commercial_contact_preferences(contact_key,blocked,note,updated_by) VALUES(${key},true,'Pedido de no contacto conservado al actualizar la consulta',${actor(req).id}) ON CONFLICT(contact_key) DO UPDATE SET blocked=true,updated_by=EXCLUDED.updated_by,updated_at=now()`,
    );
  }
  if (f.guestId) {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('hospitality-special-dates'))`,
    );
    await db.execute(
      sql`INSERT INTO hospitality_marketing_exclusions(guest_id,blocked,reason,updated_by) VALUES(${f.guestId},true,'Preferencia de no contacto conservada al vincular seguimiento comercial',${actor(req).name}) ON CONFLICT(guest_id) DO UPDATE SET blocked=true,updated_by=EXCLUDED.updated_by,updated_at=now()`,
    );
  }
}
async function presentation(r: any) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    interest: r.interest,
    notes: r.notes,
    nextAction: r.next_action,
    nextOn: r.next_on,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    source: r.source_id ? { type: r.source_type, id: r.source_id } : null,
    sourceLabel: r.source_label,
    guestId: r.guest_id,
    outcome: r.outcome,
    version: r.version,
    createdByName: r.created_by_name,
    createdAt: stamp(r.created_at),
    updatedAt: stamp(r.updated_at),
    lastContactAt: stamp(r.last_contact_at),
    noContact: await noContact(r),
    resultLink: r.result_id ? { type: r.result_type, id: r.result_id } : null,
    resultLabel: r.result_label,
  };
}
async function owners() {
  return (
    await rows(
      sql`SELECT id,full_name AS label,role FROM system_users WHERE is_active='true' ORDER BY full_name,id`,
    )
  )
    .filter(
      (r) => hasPermission(r.role, P.manage) && hasPermission(r.role, P.view),
    )
    .map(({ id, label }) => ({ id, label }));
}
async function owner(id: string | null) {
  if (id && !(await owners()).some((x) => x.id === id))
    fail("Elegí un responsable activo con acceso a la agenda comercial", 400);
}
async function resolve(link: CommercialLink | null) {
  if (!link) return null;
  let r: any;
  if (link.type === "guest") {
    [r] = await rows(
      sql`SELECT id,concat_ws(' ',first_name,last_name) AS name,email,phone,id AS guest_id,concat_ws(' ',first_name,last_name) AS label FROM guests WHERE id=${link.id}`,
    );
  } else if (link.type === "reservation") {
    [r] =
      await rows(sql`SELECT r.id,g.id AS guest_id,concat_ws(' ',g.first_name,g.last_name) AS name,g.email,g.phone,
   concat(r.reservation_code,' · ',concat_ws(' ',g.first_name,g.last_name)) AS label FROM reservations r JOIN guests g ON g.id=r.guest_id WHERE r.id=${link.id}`);
  } else {
    [r] =
      await rows(sql`SELECT p.id,p.para AS name,p.contacto AS contact,CASE WHEN p.cliente_type IN ('guest','huesped') THEN g.id ELSE NULL END AS guest_id,
   g.email,g.phone,concat(p.numero,' · ',p.para,' · ',p.estado) AS label FROM presupuestos p LEFT JOIN guests g ON p.cliente_type IN ('guest','huesped') AND g.id=p.cliente_id WHERE p.id=${link.id}`);
  }
  return (
    r ??
    fail(
      "El vínculo seleccionado ya no está disponible. Elegí otro o guardá la consulta sin vínculo",
      400,
    )
  );
}
async function fieldValues(input: any) {
  await owner(input.ownerId);
  const source = await resolve(input.source);
  return {
    ...input,
    guestId: source?.guest_id ?? null,
    sourceLabel: source?.label ?? "",
  };
}
async function setFields(id: string, input: any, req: Request) {
  const f = await fieldValues(input);
  await preserveExclusion(f, req, await noContact(await opportunity(id)));
  await db.execute(sql`UPDATE commercial_opportunities SET name=${f.name},email=${f.email},phone=${f.phone},interest=${f.interest},notes=${f.notes},
 next_action=${f.nextAction},next_on=${f.nextOn},owner_id=${f.ownerId},source_type=${f.source?.type ?? null},source_id=${f.source?.id ?? null},source_label=${f.sourceLabel},guest_id=${f.guestId},version=version+1,updated_at=now() WHERE id=${id}`);
}
async function duplicates(input: any) {
  const source = await resolve(input.source ?? null),
    k = commercialContactKeys({
      guestId: source?.guest_id,
      email: input.email,
      phone: input.phone,
    });
  if (!k.length) return { duplicateCount: 0, noContact: false };
  const [r] =
    await rows(sql`SELECT count(*)::int AS count FROM commercial_opportunities WHERE outcome='open' AND (
  ${source?.guest_id ? sql`guest_id=${source.guest_id}` : sql`false`} OR
  ${input.email ? sql`lower(trim(email))=${input.email.trim().toLowerCase()}` : sql`false`} OR
  ${input.phone?.replace(/\D/g, "").length >= 6 ? sql`regexp_replace(phone,'[^0-9]','','g')=${input.phone.replace(/\D/g, "")}` : sql`false`})`);
  const blocked = await noContact({
    guest_id: source?.guest_id,
    email: input.email,
    phone: input.phone,
  });
  return { duplicateCount: r.count, noContact: blocked };
}
export function registerXeniaCommercialFollowupRoutes(app: Express, config: XeniaPmsConfig) {
  app.use(ROOT, requireAuth, (req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!config.commercialFollowupEnabled) return res.status(404).json({message:'Seguimiento no habilitado.'});
    if (!req.xeniaPmsAccess || req.xeniaPmsAccess.propertyId !== config.propertyId)
      return res.status(401).json({message:'Ingresá a esta instalación desde Xenia.'});
    if (req.user?.role === 'xenia_viewer') return res.status(403).json({message:'Tu acceso es de consulta.'});
    next();
  });
  const route = (
    method: "get" | "post",
    path: string,
    permission: "read" | "create" | "manage" | "any",
    run: (req: Request, res: Response) => Promise<any>,
  ) =>
    app[method](ROOT + path, async (req, res) => {
      try {
        const can =
          permission === "any"
            ? allowed(req, P.view) ||
              allowed(req, P.create) ||
              allowed(req, P.manage)
            : permission === "create"
              ? allowed(req, P.create) || allowed(req, P.manage)
              : permission === "read"
                ? allowed(req, P.view)
                : allowed(req, P.manage) && allowed(req, P.view);
        if (!can)
          return res.status(403).json({
            message:
              "No tenés permiso para esta acción de seguimiento comercial",
          });
        await run(req, res);
      } catch (e: any) {
        const code = e.code || e.cause?.code;
        res
          .status(
            e.status ||
              (e instanceof ZodError ? 400 : code === "55P03" ? 409 : 500),
          )
          .json({
            message: e.status
              ? e.message
              : e instanceof ZodError
                ? e.issues[0]?.message
                : code === "55P03"
                  ? "El registro se está actualizando. Conservamos los datos para reintentar."
                  : "No se pudo completar la operación. Conservamos los datos; consultá el resultado antes de repetirla.",
          });
      }
    });
  route("get", "/source", "any", async (req, res) => {
    const l = {
      type: z.enum(["guest", "reservation", "quote"]).parse(req.query.type),
      id: z.string().min(1).max(100).parse(req.query.id),
    };
    res.json(await resolve(l));
  });
  route("get", "/owners", "any", async (_req, res) => res.json(await owners()));
  route("get", "/lookup", "any", async (req, res) => {
    const type = z
        .enum(["guest", "reservation", "quote"])
        .parse(req.query.type),
      q = z.string().trim().min(2).max(100).parse(req.query.q);
    const term = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
    let found: any[] = [];
    if (type === "guest")
      found = await rows(
        sql`SELECT id,concat_ws(' ',first_name,last_name) AS label,concat_ws(' ',first_name,last_name) AS name,email,phone,id AS "guestId" FROM guests WHERE concat_ws(' ',first_name,last_name,email,phone) ILIKE ${term} ORDER BY first_name,last_name,id LIMIT 20`,
      );
    if (type === "reservation")
      found = await rows(
        sql`SELECT r.id,concat(r.reservation_code,' · ',concat_ws(' ',g.first_name,g.last_name)) AS label,concat_ws(' ',g.first_name,g.last_name) AS name,g.email,g.phone,g.id AS "guestId" FROM reservations r JOIN guests g ON g.id=r.guest_id WHERE concat_ws(' ',r.reservation_code,g.first_name,g.last_name) ILIKE ${term} ORDER BY r.check_in_date DESC,r.id LIMIT 20`,
      );
    if (type === "quote")
      found = await rows(
        sql`SELECT id,concat(numero,' · ',para,' · ',estado) AS label,para AS name,contacto AS contact FROM presupuestos WHERE concat_ws(' ',numero,para,contacto) ILIKE ${term} ORDER BY created_at DESC,id LIMIT 20`,
      );
    res.json(found);
  });
  route("post", "/preview", "any", async (req, res) => {
    const i = commercialCreate.parse(req.body);
    res.json(await withReadOnlyDatabaseTransaction(() => duplicates(i)));
  });
  route("get", "/operations/:requestId", "any", async (req, res) => {
    const id = z.string().uuid().parse(req.params.requestId);
    const [r] = await rows(
      sql`SELECT actor_id,result FROM commercial_operations WHERE request_id=${id}`,
    );
    if (r && r.actor_id !== actor(req).id)
      fail("Ese envío pertenece a otro usuario", 403);
    res.json(
      r ? { status: "completed", result: r.result } : { status: "not_found" },
    );
  });
  route("post", "/", "create", async (req, res) => {
    const input = commercialCreate.parse(req.body);
    res.json(
      await mutate(req, "create", input, async () => {
        const f = await fieldValues(input),
          id = randomUUID();
        await preserveExclusion(f, req);
        await db.execute(sql`INSERT INTO commercial_opportunities(id,name,email,phone,interest,notes,next_action,next_on,owner_id,source_type,source_id,source_label,guest_id,created_by,created_by_name)
   VALUES(${id},${f.name},${f.email},${f.phone},${f.interest},${f.notes},${f.nextAction},${f.nextOn},${f.ownerId},${f.source?.type ?? null},${f.source?.id ?? null},${f.sourceLabel},${f.guestId},${actor(req).id},${actor(req).name})`);
        await activity(req, id, "created", f.notes, {
          interest: f.interest,
          source: f.source,
          nextOn: f.nextOn,
          nextAction: f.nextAction,
          ownerId: f.ownerId,
        });
        return { id };
      }),
    );
  });
  route("get", "/", "read", async (req, res) =>
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const view = z
            .enum(["overdue", "today", "upcoming", "unscheduled", "closed"])
            .parse(req.query.view ?? "today"),
          today = getArgentinaToday();
        const page = z.coerce
            .number()
            .int()
            .min(0)
            .max(10000)
            .parse(req.query.page ?? 0),
          q = z
            .string()
            .trim()
            .max(180)
            .parse(req.query.q ?? "");
        const search = "%" + q.replace(/[\\%_]/g, "\\$&") + "%",
          filter = q
            ? sql`concat_ws(' ',o.name,o.email,o.phone,o.interest,o.source_label) ILIKE ${search}`
            : sql`true`;
        const state =
          view === "closed"
            ? sql`o.outcome<>'open'`
            : sql`o.outcome='open' AND ${view === "today" ? sql`o.next_on=${today}` : view === "overdue" ? sql`o.next_on<${today}` : view === "upcoming" ? sql`o.next_on>${today}` : sql`o.next_on IS NULL`}`;
        const [counts] = await rows(
          sql`SELECT count(*) FILTER(WHERE outcome='open' AND next_on<${today})::int AS overdue,count(*) FILTER(WHERE outcome='open' AND next_on=${today})::int AS today,count(*) FILTER(WHERE outcome='open' AND next_on>${today})::int AS upcoming,count(*) FILTER(WHERE outcome='open' AND next_on IS NULL)::int AS unscheduled,count(*) FILTER(WHERE outcome<>'open')::int AS closed,count(*) FILTER(WHERE outcome='won')::int AS won,(SELECT count(*)::int FROM commercial_activities WHERE kind='contact') AS contacts FROM commercial_opportunities`,
        );
        const [total] = await rows(
          sql`SELECT count(*)::int AS count FROM commercial_opportunities o WHERE ${state} AND ${filter}`,
        );
        const found = await rows(
          sql`SELECT o.*,u.full_name AS owner_name FROM commercial_opportunities o LEFT JOIN system_users u ON u.id=o.owner_id WHERE ${state} AND ${filter} ORDER BY o.next_on NULLS LAST,o.updated_at DESC,o.id LIMIT 30 OFFSET ${page * 30}`,
        );
        return {
          items: await Promise.all(found.map(presentation)),
          total: total.count,
          page,
          counts,
          today,
        };
      }),
    ),
  );
  route("get", "/:id", "read", async (req, res) =>
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const id = z.string().uuid().parse(req.params.id),
          r = await opportunity(id);
        const historyPage = z.coerce
          .number()
          .int()
          .min(0)
          .max(10000)
          .parse(req.query.historyPage ?? 0);
        const [historyCount] = await rows(
          sql`SELECT count(*)::int AS count FROM commercial_activities WHERE opportunity_id=${id}`,
        );
        const history = await rows(
          sql`SELECT id,kind,notes,detail,actor_name AS "actorName",created_at AS "createdAt" FROM commercial_activities WHERE opportunity_id=${id} ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET ${historyPage * 50}`,
        );
        return {
          ...(await presentation(r)),
          historyTotal: historyCount.count,
          historyPage,
          history: history.map((h) => ({
            ...h,
            createdAt: stamp(h.createdAt),
          })),
          related: await duplicates({
            source: r.source_id
              ? { type: r.source_type, id: r.source_id }
              : null,
            email: r.email,
            phone: r.phone,
          }),
        };
      }),
    ),
  );
  route("post", "/:id/edit", "manage", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = commercialEdit.parse(req.body);
    res.json(
      await mutate(req, "edit:" + id, input, async () => {
        const r = await opportunity(id, true);
        if (r.version !== input.expectedVersion)
          fail(
            "Otra persona actualizó este seguimiento. Conservamos tu formulario: consultá la versión actual antes de guardar",
          );
        if (r.outcome !== "open")
          fail("Reabrí el seguimiento antes de editarlo");
        await setFields(id, input, req);
        await activity(req, id, "edited", input.notes, {
          before: {
            name: r.name,
            email: r.email,
            phone: r.phone,
            sourceType: r.source_type,
            sourceId: r.source_id,
            interest: r.interest,
            notes: r.notes,
            nextOn: r.next_on,
            nextAction: r.next_action,
            ownerId: r.owner_id,
          },
          after: input,
        });
        return { id };
      }),
    );
  });
  route("post", "/:id/actions", "manage", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = commercialAction.parse(req.body);
    res.json(
      await mutate(req, input.kind + ":" + id, input, async () => {
        const r = await opportunity(id, true);
        if (r.version !== input.expectedVersion)
          fail(
            "Otra persona actualizó este seguimiento. Conservamos tu formulario: consultá la versión actual antes de guardar",
          );
        if (input.kind === "contact" || input.kind === "preference")
          await db.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext('commercial-contact-preferences'))`,
          );
        if (input.kind === "contact") {
          if (r.outcome !== "open")
            fail("Reabrí el seguimiento antes de registrar un nuevo contacto");
          if (await noContact(r))
            fail(
              "Este contacto pidió que no lo contacten. Podés conservar la consulta, editarla o cerrarla, pero no registrar otro contacto comercial",
            );
          await db.execute(
            sql`UPDATE commercial_opportunities SET next_action=${input.nextAction},next_on=${input.nextOn},last_contact_at=now(),version=version+1,updated_at=now() WHERE id=${id}`,
          );
        } else if (input.kind === "preference") {
          const k = keys(r).filter((x) => !x.startsWith("guest:"));
          if (!k.length && !r.guest_id)
            fail(
              "Vinculá un huésped o indicá un correo o teléfono para identificar esta preferencia",
              400,
            );
          if (r.guest_id) {
            await db.execute(
              sql`SELECT pg_advisory_xact_lock(hashtext('hospitality-special-dates'))`,
            );
            await db.execute(
              sql`INSERT INTO hospitality_marketing_exclusions(guest_id,blocked,reason,updated_by) VALUES(${r.guest_id},${input.blocked},${input.notes},${actor(req).name}) ON CONFLICT(guest_id) DO UPDATE SET blocked=EXCLUDED.blocked,reason=EXCLUDED.reason,updated_by=EXCLUDED.updated_by,updated_at=now()`,
            );
          }
          for (const key of k)
            await db.execute(
              sql`INSERT INTO commercial_contact_preferences(contact_key,blocked,note,updated_by) VALUES(${key},${input.blocked},${input.notes},${actor(req).id}) ON CONFLICT(contact_key) DO UPDATE SET blocked=EXCLUDED.blocked,note=EXCLUDED.note,updated_by=EXCLUDED.updated_by,updated_at=now()`,
            );
          await db.execute(
            sql`UPDATE commercial_opportunities SET version=version+1,updated_at=now() WHERE id=${id}`,
          );
        } else if (input.kind === "close") {
          if (r.outcome !== "open") fail("Este seguimiento ya está cerrado");
          const linked = await resolve(input.resultLink);
          await db.execute(
            sql`UPDATE commercial_opportunities SET outcome=${input.outcome},result_type=${input.resultLink?.type ?? null},result_id=${input.resultLink?.id ?? null},result_label=${linked?.label ?? ""},version=version+1,updated_at=now() WHERE id=${id}`,
          );
        } else {
          if (r.outcome === "open") fail("Este seguimiento ya está abierto");
          await db.execute(
            sql`UPDATE commercial_opportunities SET outcome='open',result_type=NULL,result_id=NULL,result_label='',version=version+1,updated_at=now() WHERE id=${id}`,
          );
        }
        await activity(req, id, input.kind, input.notes, input);
        return { id };
      }),
    );
  });
}
