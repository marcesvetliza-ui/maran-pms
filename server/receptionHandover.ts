import {NEWS, NEWS_AREAS, areaPermission, type NewsArea} from "@shared/internalNews";
import type { Express, Request, Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "./db";
import { requireAuth, requirePermission } from "./auth";
import { hasPermission } from "./permissions";
import { storage, getArgentinaToday } from "./db-storage";
import {
  lockHospitalityNotifications,
  closeHospitalityBellItem,
  requestHospitalityNotificationRefresh,
} from "./hospitalityNotifications";
import {
  HANDOVER_PERMISSION,
  handoverKind,
  sourceId,
  generalFields,
  generalCreate,
  followupInput,
  sourceAction,
  passInput,
  receiptInput,
  itemKey,
  type HandoverItem,
  type HandoverUser,
  type ReceptionPass,
} from "@shared/receptionHandover";
const rows = async <T = any>(q: SQL) => (await db.execute(q)).rows as T[];
const actor = (req: Request) => ({
  id: req.user!.id,
  name: req.user!.fullName || req.user!.username,
});
const stable = (x: any): any =>
  x instanceof Date
    ? x.toISOString()
    : Array.isArray(x)
      ? x.map(stable)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, stable(x[k])]),
          )
        : x;
const hash = (x: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(stable(x)))
    .digest("hex");
const iso = (x: any) => (x instanceof Date ? x.toISOString() : x);
const fail = (message: string, status = 409): never => {
  throw Object.assign(new Error(message), { status });
};
const lock = (key: string) =>
  db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${"reception-handover:" + key}))`,
  );
async function audit(
  req: Request,
  action: "create" | "update",
  kind: string,
  id: string,
  description: string,
  details: unknown,
) {
  await db.execute(
    sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp) VALUES(${req.user!.id},${actor(req).name},${action},'reception_handover',${kind},${id},${description},${JSON.stringify(details)},${req.ip ?? null},now())`,
  );
}
async function users(): Promise<HandoverUser[]> {
  const all = await rows(
    sql`SELECT id,COALESCE(full_name,username) AS name,role FROM system_users WHERE is_active='true' ORDER BY full_name,username,id`,
  );
  return all
    .filter(
      (u) =>
        hasPermission(u.role, HANDOVER_PERMISSION) &&
        hasPermission(u.role, "sidebar:/hospitality"),
    )
    .map(({ id, name }) => ({ id, name }));
}
async function validUser(id: string | null) {
  if (!id) return null;
  return (
    (await users()).find((u) => u.id === id) ??
    fail("Elegí una persona activa con acceso al pase de turno", 400)
  );
}

// Every state comes from its original source. Follow-ups only hold the reception
// owner/deadline; a saved pass is evidence, never another pending-task ledger.
export function sourceCte(includeInternalNews = false) {
  const today = getArgentinaToday();
  return sql`WITH sources AS (
  SELECT 'alert'::text AS kind,a.id,a.alert_message AS title,''::text AS description,a.priority,to_jsonb(ARRAY[a.target_area]) AS areas,
    a.reservation_id,r.reservation_code,CASE WHEN g.tipo_persona='juridica' THEN g.first_name ELSE concat_ws(' ',g.last_name,g.first_name) END AS guest_name,rm.room_number,r.status AS stay_status,r.check_in_date::text AS arrival,
    (a.status='completed') AS is_resolved,a.status AS source_status,CASE WHEN a.status='completed' THEN a.acknowledged_by ELSE NULL END AS resolved_by,
    CASE WHEN a.status='completed' THEN a.acknowledged_at AT TIME ZONE 'UTC' ELSE NULL END AS resolved_at,a.created_at AT TIME ZONE 'UTC' AS created_at,
    COALESCE(a.guest_id=r.guest_id AND (r.status='checked_in' OR(r.status IN ('confirmed','reserved','web_checkin') AND r.check_in_date BETWEEN ${today}::date AND ${today}::date+7)),false) AS relevant,
    jsonb_build_object('acknowledged',a.is_acknowledged,'at',a.acknowledged_at,'by',a.acknowledged_by) AS source_detail
  FROM hospitality_alerts a LEFT JOIN reservations r ON r.id=a.reservation_id LEFT JOIN rooms rm ON rm.id=r.room_id LEFT JOIN guests g ON g.id=a.guest_id
  UNION ALL
  SELECT 'stay_note',n.id,n.title,COALESCE(n.description,''),n.priority,to_jsonb(n.visible_to),n.reservation_id,r.reservation_code,
    CASE WHEN g.tipo_persona='juridica' THEN g.first_name ELSE concat_ws(' ',g.last_name,g.first_name) END,rm.room_number,r.status,r.check_in_date::text,
    COALESCE(n.is_resolved,false),CASE WHEN n.is_resolved THEN 'completed' ELSE 'pending' END,n.resolved_by,n.resolved_at AT TIME ZONE 'UTC',n.created_at AT TIME ZONE 'UTC',
    COALESCE((n.guest_id IS NULL OR n.guest_id=r.guest_id) AND (r.status='checked_in' OR(r.status IN ('confirmed','reserved','web_checkin') AND r.check_in_date BETWEEN ${today}::date AND ${today}::date+7)),false),
    jsonb_build_object('category',n.category,'recordedBy',n.recorded_by)
  FROM stay_notes n LEFT JOIN reservations r ON r.id=n.reservation_id LEFT JOIN rooms rm ON rm.id=r.room_id LEFT JOIN guests g ON g.id=COALESCE(n.guest_id,r.guest_id)
  WHERE COALESCE(n.recorded_by,'')<>'sistema (check-in automático)'
  UNION ALL
  SELECT 'general',n.id,n.title,n.description,n.priority,to_jsonb(ARRAY['reception']::text[]),NULL,NULL,NULL,NULL,NULL,NULL,n.is_resolved,
    CASE WHEN n.is_resolved THEN 'completed' ELSE 'pending' END,n.resolved_by,n.resolved_at,n.created_at,true,jsonb_build_object('version',n.version,'createdBy',n.created_by)
  FROM reception_handover_notes n
  WHERE ${includeInternalNews ? sql`true` : sql`NOT EXISTS(SELECT 1 FROM internal_news_metadata m WHERE m.source_type='general' AND m.source_id=n.id)`}
), items AS (
 SELECT s.*,f.source_id IS NOT NULL AS followed,COALESCE(f.version,0) AS version,f.owner_id,COALESCE(u.full_name,u.username) AS owner_name,f.due_on::text AS due_on
 FROM sources s LEFT JOIN reception_handover_followups f ON f.source_type=s.kind AND f.source_id=s.id LEFT JOIN system_users u ON u.id=f.owner_id
)`;
}
function item(r: any): HandoverItem {
  const original = { ...r };
  for (const k of ["followed", "version", "owner_id", "owner_name", "due_on"])
    delete original[k];
  return {
    kind: r.kind,
    id: r.id,
    title: r.title,
    description: r.description,
    priority: r.priority,
    areas: r.areas ?? [],
    reservationId: r.reservation_id,
    reservationCode: r.reservation_code,
    guestName: r.guest_name || null,
    roomNumber: r.room_number,
    stayStatus: r.stay_status,
    arrival: r.arrival,
    isResolved: r.is_resolved,
    sourceStatus: r.source_status,
    resolvedBy: r.resolved_by,
    resolvedAt: iso(r.resolved_at),
    createdAt: iso(r.created_at),
    relevant: r.relevant,
    sourceFingerprint: hash(original),
    followup: {
      version: r.version,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      dueOn: r.due_on,
    },
  };
}
async function picked(
  refs: Array<{ kind: string; id: string }>,
  includeInternalNews = false,
  allowedMetadataAreas: string[] = [],
) {
  if (!refs.length) return [];
  const metadataAccess = allowedMetadataAreas.length
    ? sql`EXISTS(SELECT 1 FROM internal_news_metadata m
        WHERE m.source_type=items.kind AND m.source_id=items.id
        AND (m.areas @> ARRAY['all']::text[] OR ${sql.join(
          allowedMetadataAreas.map(a=>sql`m.areas @> ARRAY[${a}]::text[]`),
          sql` OR `,
        )}))`
    : sql`false`;
  const audienceGuard = includeInternalNews
    ? sql`AND (NOT EXISTS(SELECT 1 FROM internal_news_metadata m
        WHERE m.source_type=items.kind AND m.source_id=items.id) OR ${metadataAccess})`
    : sql``;
  const found = await rows(
    sql`${sourceCte(includeInternalNews)} SELECT * FROM items WHERE (${sql.join(
      refs.map((r) => sql`(kind=${r.kind} AND id=${r.id})`),
      sql` OR `,
    )}) ${audienceGuard}`,
  );
  const map = new Map(found.map((r) => [itemKey(r), item(r)]));
  return refs.map((r) => map.get(itemKey(r)) ?? null);
}
async function getSource(kind: string, id: string) {
  return (
    (await picked([{ kind, id }]))[0] ??
    fail("El origen del pendiente ya no está disponible", 404)
  );
}
async function followup(
  req: Request,
  kind: string,
  id: string,
  input: z.infer<typeof followupInput>,
) {
  await lock(itemKey({ kind, id }));
  await getSource(kind, id);
  const [old] = await rows(
    sql`SELECT *,due_on::text AS day FROM reception_handover_followups WHERE source_type=${kind} AND source_id=${id} FOR UPDATE`,
  );
  if (old && old.owner_id === input.ownerId && old.day === input.dueOn) return;
  if ((old?.version ?? 0) !== input.expectedVersion)
    fail(
      "Otra persona actualizó el seguimiento. Conservamos tu borrador; consultá los datos actuales",
    );
  if (input.ownerId !== old?.owner_id) await validUser(input.ownerId);
  await db.execute(
    sql`INSERT INTO reception_handover_followups(source_type,source_id,owner_id,due_on,version,updated_by) VALUES(${kind},${id},${input.ownerId},${input.dueOn}::date,1,${req.user!.id}) ON CONFLICT(source_type,source_id) DO UPDATE SET owner_id=EXCLUDED.owner_id,due_on=EXCLUDED.due_on,version=reception_handover_followups.version+1,updated_by=EXCLUDED.updated_by,updated_at=now()`,
  );
  await audit(req, "update", kind, id, "Seguimiento de Recepción actualizado", {
    before: old ? { ownerId: old.owner_id, dueOn: old.day } : null,
    after: input,
  });
}
const receiptSql = sql`COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.user_id,'name',x.user_name,'at',x.received_at,'message',x.message) ORDER BY x.received_at,x.user_id) FROM reception_handover_receipts x WHERE x.handover_id=h.id),'[]'::jsonb)`;
const passColumns = sql`h.id,h.request_id AS "requestId",h.data->>'title' AS title,h.data->>'message' AS message,h.recipient_id AS "recipientId",h.recipient_name AS "recipientName",h.created_by AS "createdBy",h.created_by_name AS "createdByName",h.created_at AS "createdAt",jsonb_array_length(h.data->'items') AS "itemCount",${receiptSql} AS receipts`;
async function pass(id: string) {
  const [row] = await rows(
    sql`SELECT ${passColumns},h.data FROM reception_handovers h WHERE h.id=${id}`,
  );
  return row ?? fail("Pase de turno no disponible", 404);
}
export function registerReceptionHandover(app: Express) {
  const base = "/api/hospitality/handover";
  app.use(
    base,
    requireAuth,
    requirePermission("sidebar:/hospitality"),
    requirePermission(HANDOVER_PERMISSION),
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
  );
  const route = (
    method: "get" | "post" | "put",
    path: string,
    run: (req: Request, res: Response) => Promise<void>,
  ) =>
    app[method](base + path, async (req, res) => {
      try {
        await run(req, res);
      } catch (e: any) {
        const code = e.code ?? e.cause?.code;
        res
          .status(
            e.status ??
              (e instanceof ZodError ? 400 : code === "42P01" ? 503 : 500),
          )
          .json({
            message: e.status
              ? e.message
              : e instanceof ZodError
                ? "Revisá los datos del formulario"
                : code === "42P01"
                  ? "El pase de turno todavía se está preparando; reintentá en un momento"
                  : "No se pudo completar la operación del pase de turno",
          });
      }
    });
  route("get", "/users", async (_req, res) => {
    res.json(await users());
  });
  route("get", "/board", async (req, res) => {
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      search = z
        .string()
        .max(120)
        .parse(req.query.search ?? "")
        .trim();
    const owner = z
        .string()
        .max(180)
        .parse(req.query.ownerId ?? ""),
      priority = z
        .enum(["", "low", "normal", "high", "critical"])
        .parse(req.query.priority ?? "");
    const where = sql`${req.query.showResolved === "true" ? sql`true` : sql`NOT is_resolved`} AND ${req.query.includeInactive === "true" ? sql`true` : sql`(relevant OR followed)`}
      ${search ? sql`AND concat_ws(' ',title,description,guest_name,room_number,reservation_code) ILIKE ${"%" + search + "%"}` : sql``}
      ${owner ? (owner === "unassigned" ? sql`AND owner_id IS NULL` : sql`AND owner_id=${owner}`) : sql``} ${priority ? sql`AND priority=${priority}` : sql``}`;
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const [totals] = await rows(
          sql`${sourceCte()} SELECT count(*)::int AS total,count(*) FILTER(WHERE NOT is_resolved AND due_on<${getArgentinaToday()})::int AS overdue FROM items WHERE ${where}`,
        );
        const data = await rows(
          sql`${sourceCte()} SELECT * FROM items WHERE ${where} ORDER BY CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,due_on NULLS LAST,created_at,kind,id LIMIT 50 OFFSET ${(page - 1) * 50}`,
        );
        return { ...totals, page, pageSize: 50, items: data.map(item) };
      }),
    );
  });
  route("get", "/items/:kind/:id", async (req, res) => {
    const kind = handoverKind.parse(req.params.kind),
      id = sourceId.parse(req.params.id),
      current = await getSource(kind, id);
    const events = await rows(
      sql`SELECT user_name AS actor,description,details,timestamp FROM audit_logs WHERE module='reception_handover' AND entity_type=${kind} AND entity_id=${id} ORDER BY timestamp DESC,id DESC LIMIT 50`,
    );
    res.json({ item: current, events });
  });
  route("put", "/items/:kind/:id/followup", async (req, res) => {
    const kind = handoverKind.parse(req.params.kind),
      id = sourceId.parse(req.params.id),
      input = followupInput.parse(req.body);
    await withDatabaseTransaction(() => followup(req, kind, id, input));
    res.json(await getSource(kind, id));
  });
  route("post", "/general", async (req, res) => {
    const input = generalCreate.parse(req.body),
      payloadHash = hash(input);
    const id = await withDatabaseTransaction(async () => {
      await lock("create-general");
      const [old] = await rows(
        sql`SELECT id,payload_hash FROM reception_handover_notes WHERE request_id=${input.requestId}`,
      );
      if (old) {
        if (old.payload_hash !== payloadHash)
          fail(
            "Ese envío ya creó otro pendiente. Consultá el resultado antes de iniciar uno nuevo",
          );
        return old.id;
      }
      await validUser(input.ownerId);
      const id = randomUUID();
      await db.execute(
        sql`INSERT INTO reception_handover_notes(id,request_id,payload_hash,title,description,priority,created_by,created_by_name) VALUES(${id},${input.requestId},${payloadHash},${input.title},${input.description},${input.priority},${req.user!.id},${actor(req).name})`,
      );
      await followup(req, "general", id, {
        ownerId: input.ownerId,
        dueOn: input.dueOn,
        expectedVersion: 0,
      });
      await audit(
        req,
        "create",
        "general",
        id,
        "Pendiente general de Recepción creado",
        { title: input.title },
      );
      return id;
    });
    res.status(201).json(await getSource("general", id));
  });
  route("put", "/general/:id", async (req, res) => {
    const id = sourceId.parse(req.params.id),
      input = generalFields
        .extend({ expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/) })
        .strict()
        .parse(req.body);
    await withDatabaseTransaction(async () => {
      await lockHospitalityNotifications();
      const old = await getSource("general", id);
      if (
        old.title === input.title &&
        old.description === input.description &&
        old.priority === input.priority
      )
        return;
      if (old.sourceFingerprint !== input.expectedFingerprint)
        fail(
          "El pendiente cambió. Conservamos tu borrador; revisá los datos actuales",
        );
      await db.execute(
        sql`UPDATE reception_handover_notes SET title=${input.title},description=${input.description},priority=${input.priority},version=version+1 WHERE id=${id}`,
      );
      await audit(req, "update", "general", id, "Pendiente general corregido", {
        before: {
          title: old.title,
          description: old.description,
          priority: old.priority,
        },
        after: input,
      });
    });
    res.json(await getSource("general", id));
  });
  route("post", "/items/:kind/:id/action", async (req, res) => {
    const kind = handoverKind.parse(req.params.kind),
      id = sourceId.parse(req.params.id),
      input = sourceAction.parse(req.body);
    if (input.action === "reopen" && kind !== "general")
      fail("Las notas y alertas de estadía se gestionan desde su origen", 400);
    await withDatabaseTransaction(async () => {
      await lockHospitalityNotifications();
      const old = await getSource(kind, id),
        resolved = input.action === "resolve";
      if (old.isResolved === resolved) return;
      if (old.sourceFingerprint !== input.expectedFingerprint)
        fail("El pendiente cambió. Actualizá su detalle antes de marcarlo");
      const name = actor(req).name;
      if (kind === "general")
        await db.execute(
          sql`UPDATE reception_handover_notes SET is_resolved=${resolved},resolved_by=${resolved ? name : null},resolved_at=CASE WHEN ${resolved} THEN now() ELSE NULL END,version=version+1 WHERE id=${id}`,
        );
      else if (kind === "stay_note") await storage.resolveStayNote(id, name);
      else {
        await db.execute(
          sql`UPDATE hospitality_alerts SET status='completed',is_acknowledged=true,acknowledged_at=now(),acknowledged_by=${name} WHERE id=${id}`,
        );
        await closeHospitalityBellItem("hospitality_alert", id, name);
      }
      await audit(
        req,
        "update",
        kind,
        id,
        resolved ? "Pendiente resuelto" : "Pendiente general reabierto",
        { before: old.sourceStatus, action: input.action, note: input.note },
      );
    });
    requestHospitalityNotificationRefresh();
    res.json(await getSource(kind, id));
  });
  route("post", "/passes", async (req, res) => {
    const input = passInput.parse(req.body);
    input.items.sort((a, b) => itemKey(a).localeCompare(itemKey(b)));
    const payloadHash = hash(input);
    const id = await withDatabaseTransaction(async () => {
      await lock("create-pass");
      const [old] = await rows(
        sql`SELECT id,payload_hash FROM reception_handovers WHERE request_id=${input.requestId}`,
      );
      if (old) {
        if (old.payload_hash !== payloadHash)
          fail(
            "Ese envío ya guardó otro pase. Consultá el historial antes de iniciar uno nuevo",
          );
        return old.id;
      }
      const recipient = await validUser(input.recipientId),
        items = await picked(input.items);
      if (items.some((i) => !i))
        fail(
          "Uno de los orígenes ya no está disponible. Conservamos el borrador; quitá esa referencia o actualizá la selección",
        );
      const id = randomUUID();
      await db.execute(
        sql`INSERT INTO reception_handovers(id,request_id,payload_hash,data,recipient_id,recipient_name,created_by,created_by_name) VALUES(${id},${input.requestId},${payloadHash},${JSON.stringify({ title: input.title, message: input.message, items })}::jsonb,${input.recipientId},${recipient?.name ?? null},${req.user!.id},${actor(req).name})`,
      );
      for (const i of input.items)
        await db.execute(
          sql`INSERT INTO reception_handover_followups(source_type,source_id,updated_by) VALUES(${i.kind},${i.id},${req.user!.id}) ON CONFLICT(source_type,source_id) DO NOTHING`,
        );
      await audit(req, "create", "pass", id, "Pase de turno preparado", {
        recipientId: input.recipientId,
        items: input.items.length,
      });
      return id;
    });
    res.status(201).json({ id });
  });
  route("get", "/passes", async (req, res) => {
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(req.query.page ?? 1);
    const where =
      req.query.pendingOnly === "true"
        ? sql`NOT EXISTS(SELECT 1 FROM reception_handover_receipts x WHERE x.handover_id=h.id)`
        : sql`true`;
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const [count] = await rows(
          sql`SELECT count(*)::int AS total FROM reception_handovers h WHERE ${where}`,
        );
        const passes = await rows<ReceptionPass>(
          sql`SELECT ${passColumns} FROM reception_handovers h WHERE ${where} ORDER BY h.created_at DESC,h.id DESC LIMIT 20 OFFSET ${(page - 1) * 20}`,
        );
        return { ...count, page, pageSize: 20, passes };
      }),
    );
  });
  route("get", "/passes/:id", async (req, res) => {
    const p = await pass(sourceId.parse(req.params.id));
    // A historical receipt does not grant access to later communications
    // retargeted to another area. Keep its snapshot, redact the live reference.
    const areas=hasPermission(req.user!.role,NEWS.view) ? (Object.keys(NEWS_AREAS) as NewsArea[]).filter(a=>hasPermission(req.user!.role,areaPermission(a))) : [];
    const current = await picked(p.data.items, true, areas);
    const { data, ...metadata } = p;
    res.json({ ...metadata, items: data.items, current });
  });
  route("post", "/passes/:id/receive", async (req, res) => {
    const id = sourceId.parse(req.params.id),
      input = receiptInput.parse(req.body);
    await withDatabaseTransaction(async () => {
      await pass(id);
      const [created] = await rows(
        sql`INSERT INTO reception_handover_receipts(handover_id,user_id,user_name,message) VALUES(${id},${req.user!.id},${actor(req).name},${input.message}) ON CONFLICT(handover_id,user_id) DO NOTHING RETURNING handover_id`,
      );
      if (created)
        await audit(req, "update", "pass", id, "Pase de turno recibido", {
          message: input.message,
        });
    });
    res.sendStatus(204);
  });
}
