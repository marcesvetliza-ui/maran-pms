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
import { sourceCte } from "./receptionHandover";
import {
  lockHospitalityNotifications,
  closeHospitalityBellItem,
  requestHospitalityNotificationRefresh,
} from "./hospitalityNotifications";
import {
  NEWS,
  NEWS_AREAS,
  newsDay,
  areaPermission,
  newsArea,
  newsCreate,
  newsEdit,
  newsAction,
  boardInput,
  type NewsArea,
  type NewsItem,
} from "@shared/internalNews";
import { handoverKind, sourceId } from "@shared/receptionHandover";
const rows = async (q: SQL): Promise<any[]> => (await db.execute(q)).rows;
const fail = (message: string, status = 409): never => {
  throw Object.assign(new Error(message), { status });
};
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
const pgArray = (values: string[]) =>
  sql`ARRAY[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;
const iso = (x: any) => (x instanceof Date ? x.toISOString() : x);
const can = (req: Request, key: string) => hasPermission(req.user!.role, key);
const areasFor = (req: Request) =>
  (Object.keys(NEWS_AREAS) as NewsArea[]).filter((a) =>
    can(req, areaPermission(a)),
  );
const reservationAccess = (req: Request) =>
  can(req, "sidebar:/reservations") || can(req, "sidebar:/check-in");
const lock = (key: string) =>
  db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${"internal-news:" + key}))`,
  );
async function audit(
  req: Request,
  id: string,
  description: string,
  details: unknown,
) {
  await db.execute(
    sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp) VALUES(${actor(req).id},${actor(req).name},'update','internal_news','internal_news',${id},${description},${JSON.stringify(details)},${req.ip ?? null},now())`,
  );
}
// Metadata only adds audience/schedule. The original note/alert remains the sole
// source of its text and completion. Old pass snapshots are never rewritten.
function projection() {
  return sql`${sourceCte(true)}, news AS (
    SELECT s.*,COALESCE(m.entry_type,'task') AS entry_type,COALESCE(to_jsonb(m.areas),s.areas) AS audience,
      CASE WHEN m.date_mode='arrival' AND r.check_in_date IS NOT NULL THEN r.check_in_date ELSE COALESCE(m.starts_on,s.due_on::date,s.arrival::date,(s.created_at AT TIME ZONE 'America/Argentina/Cordoba')::date) END::text AS starts_on,
      CASE WHEN m.date_mode='arrival' AND r.check_in_date IS NOT NULL THEN r.check_in_date WHEN m.source_id IS NOT NULL THEN m.ends_on ELSE COALESCE(s.due_on::date,s.arrival::date,(s.created_at AT TIME ZONE 'America/Argentina/Cordoba')::date) END::text AS ends_on,
      COALESCE(m.date_mode,'fixed') AS date_mode,COALESCE(m.reservation_id,s.reservation_id) AS linked_reservation,
      COALESCE(m.room_id,r.room_id) AS linked_room,COALESCE(rm.room_number,s.room_number) AS linked_room_number,
      COALESCE(r.reservation_code,s.reservation_code) AS linked_code,COALESCE(r.status,s.stay_status) AS linked_status,
      CASE WHEN m.reservation_id IS NOT NULL THEN concat_ws(' ',g.last_name,g.first_name) ELSE s.guest_name END AS linked_guest,
      COALESCE(m.withdrawn,false) AS withdrawn,m.withdrawn_at,m.withdrawn_by,COALESCE(m.version,0) AS metadata_version,
      n.created_by,n.created_by_name,m.source_id IS NULL AS legacy
    FROM items s LEFT JOIN internal_news_metadata m ON m.source_type=s.kind AND m.source_id=s.id
    LEFT JOIN reception_handover_notes n ON s.kind='general' AND n.id=s.id
    LEFT JOIN reservations r ON r.id=m.reservation_id LEFT JOIN rooms rm ON rm.id=COALESCE(m.room_id,r.room_id)
    LEFT JOIN guests g ON g.id=r.guest_id
  )`;
}
// The compact entry points and the full board share the same active-date rules.
const activeNews = () => sql`NOT withdrawn AND NOT is_resolved AND (NOT legacy OR kind='general' OR relevant OR followed)`;
const currentNews = (day: string) => sql`${activeNews()} AND starts_on<=${day}::text AND (ends_on IS NULL OR ends_on>=${day}::text OR entry_type='task')`;
const previousNews = (day: string) => sql`entry_type='task' AND COALESCE(ends_on<${day}::text,false)`;
function visible(req: Request, area?: string) {
  const allowed = areasFor(req);
  if (area && !allowed.includes(area as NewsArea))
    fail("No tenés acceso a esa área", 403);
  const selected = area ? [area] : allowed;
  if (!selected.length) return sql`false`;
  return sql`(audience ? 'all' OR ${sql.join(
    selected.map((a) => sql`audience ? ${a}`),
    sql` OR `,
  )})`;
}
function serialise(req: Request, r: any): NewsItem {
  return {
    kind: r.kind,
    id: r.id,
    text: [r.title, r.description].filter(Boolean).join("\n"),
    type: r.entry_type,
    areas: r.audience,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    dateMode: r.date_mode,
    reservationId: reservationAccess(req) ? r.linked_reservation : null,
    reservationCode: reservationAccess(req) ? r.linked_code : null,
    guestName: reservationAccess(req) ? r.linked_guest : null,
    roomId: r.linked_room,
    roomNumber: r.linked_room_number,
    stayStatus: r.linked_status,
    isResolved: r.is_resolved,
    resolvedBy: r.resolved_by,
    resolvedAt: iso(r.resolved_at),
    withdrawn: r.withdrawn,
    createdBy: r.created_by,
    createdByName: r.created_by_name ?? r.source_detail?.recordedBy ?? null,
    createdAt: iso(r.created_at),
    fingerprint: hash(r),
    canEdit:
      r.kind === "general" &&
      (!r.linked_reservation || reservationAccess(req)) &&
      can(req, NEWS.operate) &&
      (r.created_by === actor(req).id || can(req, NEWS.edit)),
    canComplete:
      can(req, NEWS.operate) && r.entry_type === "task" && !r.withdrawn,
    legacy: r.legacy,
  };
}
async function source(req: Request, kind: string, id: string) {
  const [r] = await rows(
    sql`${projection()} SELECT * FROM news WHERE kind=${kind} AND id=${id} AND ${visible(req)}`,
  );
  return r ?? fail("Novedad no disponible para tus áreas", 404);
}
function compare(r: any, fingerprint: string) {
  if (hash(r) !== fingerprint)
    fail(
      "Otra persona cambió esta novedad. Conservamos tu texto; actualizá los datos antes de guardar",
    );
}
async function links(
  req: Request,
  input: {
    reservationId: string | null;
    roomId: string | null;
    dateMode: string;
  },
) {
  if (input.reservationId) {
    if (!reservationAccess(req))
      fail("Tu rol no tiene acceso a las reservas", 403);
    const [r] = await rows(
      sql`SELECT id FROM reservations WHERE id=${input.reservationId}`,
    );
    if (!r) fail("La reserva ya no está disponible", 400);
  }
  if (input.roomId) {
    const [r] = await rows(
      sql`SELECT id FROM rooms WHERE id=${input.roomId} AND is_active=true AND is_virtual=false`,
    );
    if (!r) fail("Elegí una habitación activa", 400);
  }
}
async function insert(
  req: Request,
  input: z.infer<typeof newsCreate>,
  type: string = input.type,
) {
  const id = randomUUID(),
    lines = input.text.split("\n"),
    title = lines.shift()!,
    description = lines.join("\n");
  await db.execute(
    sql`INSERT INTO reception_handover_notes(id,request_id,payload_hash,title,description,created_by,created_by_name) VALUES(${id},${input.requestId},${hash({ input, type, actor: actor(req).id })},${title},${description},${actor(req).id},${actor(req).name})`,
  );
  await db.execute(
    sql`INSERT INTO internal_news_metadata(source_type,source_id,entry_type,areas,starts_on,ends_on,date_mode,reservation_id,room_id) VALUES('general',${id},${type},${pgArray(input.areas)},${input.startsOn}::date,${input.endsOn}::date,${input.dateMode},${input.reservationId},${input.roomId})`,
  );
  return id;
}
async function previousRequest(req: Request, input: any, type: string) {
  const [old] = await rows(
    sql`SELECT id,payload_hash FROM reception_handover_notes WHERE request_id=${input.requestId}`,
  );
  if (old && old.payload_hash !== hash({ input, type, actor: actor(req).id }))
    fail(
      "Este envío ya se usó con otro contenido. Actualizá antes de volver a guardar",
    );
  return old?.id as string | undefined;
}
export function registerInternalNews(app: Express) {
  const base = "/api/internal-news";
  app.use(
    base,
    requireAuth,
    requirePermission(NEWS.view),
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
        if (method !== "get" && !can(req, NEWS.operate))
          fail("Tu acceso a novedades es de solo lectura", 403);
        await run(req, res);
      } catch (e: any) {
        res.status(e.status ?? (e instanceof ZodError ? 400 : 500)).json({
          message: e.status
            ? e.message
            : e instanceof ZodError
              ? "Revisá el texto, las áreas y las fechas"
              : "No se pudo guardar o consultar la novedad. Tu borrador se conserva",
        });
      }
    });
  route("get", "/config", async (req, res) => {
    res.json({
      areas: areasFor(req),
      today: getArgentinaToday(),
      canOperate: can(req, NEWS.operate),
      canLinkReservation: reservationAccess(req),
    });
  });
  route("get", "/requests/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [old] = await rows(
      sql`SELECT id FROM reception_handover_notes WHERE request_id=${id}::uuid AND created_by=${actor(req).id}`,
    );
    res.json({ id: old?.id ?? null });
  });
  route("get", "/rooms", async (_req, res) => {
    res.json(
      await rows(
        sql`SELECT id,room_number AS "roomNumber" FROM rooms WHERE is_active=true AND is_virtual=false ORDER BY room_number`,
      ),
    );
  });
  route("get", "/reservations", async (req, res) => {
    if (!reservationAccess(req))
      fail("Tu rol no tiene acceso a las reservas", 403);
    const q = z.string().trim().min(2).max(100).parse(req.query.q);
    res.json(
      await rows(
        sql`SELECT r.id,r.reservation_code AS code,concat_ws(' ',g.last_name,g.first_name) AS name,rm.room_number AS room,r.check_in_date::text AS arrival FROM reservations r LEFT JOIN guests g ON g.id=r.guest_id LEFT JOIN rooms rm ON rm.id=r.room_id WHERE concat_ws(' ',r.reservation_code,g.last_name,g.first_name,rm.room_number) ILIKE ${"%" + q + "%"} ORDER BY r.check_in_date DESC,r.id LIMIT 20`,
      ),
    );
  });
  route("get", "/boards", async (req, res) => {
    res.json(
      (
        await rows(
          sql`${projection()} SELECT * FROM news WHERE entry_type='board' AND NOT withdrawn AND ${visible(req)} ORDER BY starts_on DESC,id`,
        )
      ).map((r) => serialise(req, r)),
    );
  });
  route("get", "/summary", async (req, res) => {
    const day = getArgentinaToday();
    const area = z.string().parse(req.query.area ?? "");
    const [result] = await rows(sql`${projection()}
      SELECT count(*) FILTER(WHERE NOT (${previousNews(day)}))::int AS today,
             count(*) FILTER(WHERE ${previousNews(day)})::int AS previous
      FROM news WHERE entry_type<>'board' AND ${visible(req, area)} AND ${currentNews(day)}`);
    res.json({ day, today: result.today, previous: result.previous });
  });
  route("get", "/items", async (req, res) => {
    const view = z
        .enum(["today", "upcoming", "history"])
        .parse(req.query.view ?? "today"),
      day = newsDay.parse(req.query.day ?? getArgentinaToday()),
      page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      search = z
        .string()
        .trim()
        .max(120)
        .parse(req.query.search ?? ""),
      area = z.string().parse(req.query.area ?? "");
    const active = activeNews();
    const current = currentNews(day);
    const condition =
      view === "today"
        ? current
        : view === "upcoming"
          ? sql`${active} AND starts_on>${day}::text`
          : sql`NOT (${current}) AND NOT (${active} AND starts_on>${day}::text)`;
    const where = sql`${view === "history" ? sql`true` : sql`entry_type<>'board'`} AND ${visible(req, area)} AND ${condition} ${search ? sql`AND concat_ws(' ',title,description,linked_room_number) ILIKE ${"%" + search + "%"}` : sql``}`;
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const previous = previousNews(day);
        const [count] = await rows(
          sql`${projection()} SELECT count(*)::int AS total,count(*) FILTER(WHERE ${previous})::int AS previous FROM news WHERE ${where}`,
        );
        const found = await rows(
          sql`${projection()} SELECT * FROM news WHERE ${where} ${view === "today" ? sql`AND NOT (${previous})` : sql``} ORDER BY starts_on DESC,created_at DESC,kind,id LIMIT 40 OFFSET ${(page - 1) * 40}`,
        );
        const older =
          view === "today"
            ? await rows(
                sql`${projection()} SELECT * FROM news WHERE ${where} AND ${previous} ORDER BY starts_on DESC,created_at DESC,kind,id LIMIT 40 OFFSET ${(page - 1) * 40}`,
              )
            : [];
        const maxPages = Math.max(
          1,
          Math.ceil(
            (view === "today"
              ? Math.max(count.previous, count.total - count.previous)
              : count.total) / 40,
          ),
        );
        return {
          items: [...found, ...older].map((r) => serialise(req, r)),
          total: count.total,
          page,
          maxPages,
        };
      }),
    );
  });
  route("get", "/reservation/:id", async (req, res) => {
    if (!reservationAccess(req))
      fail("Tu rol no tiene acceso a las reservas", 403);
    const id = sourceId.parse(req.params.id);
    res.json(
      (
        await rows(
          sql`${projection()} SELECT * FROM news WHERE linked_reservation=${id} AND entry_type<>'board' AND NOT withdrawn AND NOT is_resolved AND (entry_type='task' OR ends_on IS NULL OR ends_on>=${getArgentinaToday()}::text) AND ${visible(req)} ORDER BY starts_on,created_at,kind,id`,
        )
      ).map((r) => serialise(req, r)),
    );
  });
  route("get", "/items/:kind/:id", async (req, res) => {
    const r = await source(
      req,
      handoverKind.parse(req.params.kind),
      sourceId.parse(req.params.id),
    );
    const events = await rows(
      sql`SELECT user_name AS "userName",description,timestamp FROM audit_logs WHERE module='internal_news' AND entity_id=${r.id} ORDER BY timestamp DESC,id DESC LIMIT 50`,
    );
    res.json({ item: serialise(req, r), events });
  });
  route("post", "/items", async (req, res) => {
    const input = newsCreate.parse(req.body);
    const id = await withDatabaseTransaction(async () => {
      await lock("request:" + input.requestId);
      const previous = await previousRequest(req, input, input.type);
      if (previous) return previous;
      if (!areasFor(req).length)
        fail("Tu rol todavía no tiene áreas de novedades asignadas", 403);
      await links(req, input);
      const id = await insert(req, input);
      await audit(req, id, "Novedad interna creada", {
        ...input,
        requestId: undefined,
      });
      return id;
    });
    res.status(201).json({ id });
  });
  route("put", "/items/:id", async (req, res) => {
    const id = sourceId.parse(req.params.id),
      input = newsEdit.parse(req.body);
    await withDatabaseTransaction(async () => {
      await lockHospitalityNotifications();
      await lock("general:" + id);
      const old = await source(req, "general", id),
        before = serialise(req, old);
      if (!before.canEdit || before.type === "board" || old.withdrawn)
        fail("No podés editar esta novedad", 403);
      compare(old, input.expectedFingerprint);
      await links(req, input);
      const lines = input.text.split("\n"),
        title = lines.shift()!,
        description = lines.join("\n");
      await db.execute(
        sql`UPDATE reception_handover_notes SET title=${title},description=${description},version=version+1 WHERE id=${id}`,
      );
      await db.execute(
        sql`INSERT INTO internal_news_metadata(source_type,source_id,entry_type,areas,starts_on,ends_on,date_mode,reservation_id,room_id) VALUES('general',${id},${input.type},${pgArray(input.areas)},${input.startsOn}::date,${input.endsOn}::date,${input.dateMode},${input.reservationId},${input.roomId}) ON CONFLICT(source_type,source_id) DO UPDATE SET entry_type=EXCLUDED.entry_type,areas=EXCLUDED.areas,starts_on=EXCLUDED.starts_on,ends_on=EXCLUDED.ends_on,date_mode=EXCLUDED.date_mode,reservation_id=EXCLUDED.reservation_id,room_id=EXCLUDED.room_id,version=internal_news_metadata.version+1`,
      );
      await audit(req, id, "Novedad interna corregida", {
        before,
        after: input,
      });
    });
    res.json({ id });
  });
  route("post", "/items/:kind/:id/action", async (req, res) => {
    const kind = handoverKind.parse(req.params.kind),
      id = sourceId.parse(req.params.id),
      input = newsAction.parse(req.body);
    await withDatabaseTransaction(async () => {
      await lockHospitalityNotifications();
      await lock(kind + ":" + id);
      const old = await source(req, kind, id),
        entry = serialise(req, old);
      if (input.action === "withdraw") {
        if (!entry.canEdit || entry.type === "board")
          fail("No podés retirar esta novedad", 403);
        if (old.withdrawn) return;
        compare(old, input.expectedFingerprint);
        await db.execute(
          sql`INSERT INTO internal_news_metadata(source_type,source_id,entry_type,areas,starts_on,ends_on,withdrawn,withdrawn_by,withdrawn_at) VALUES(${kind},${id},${old.entry_type},${pgArray(old.audience)},${old.starts_on}::date,${old.ends_on}::date,true,${actor(req).id},now()) ON CONFLICT(source_type,source_id) DO UPDATE SET withdrawn=true,withdrawn_by=EXCLUDED.withdrawn_by,withdrawn_at=now(),version=internal_news_metadata.version+1`,
        );
      } else {
        if (!entry.canComplete)
          fail("Esta novedad no es una tarea disponible", 403);
        const resolved = input.action === "resolve";
        if (old.is_resolved === resolved) return;
        compare(old, input.expectedFingerprint);
        if (kind === "general")
          await db.execute(
            sql`UPDATE reception_handover_notes SET is_resolved=${resolved},resolved_by=${resolved ? actor(req).name : null},resolved_at=CASE WHEN ${resolved} THEN now() ELSE NULL END,version=version+1 WHERE id=${id}`,
          );
        else if (!resolved)
          fail("Reabrí esta nota o alerta desde su origen", 400);
        else if (kind === "stay_note")
          await storage.resolveStayNote(id, actor(req).name);
        else {
          await db.execute(
            sql`UPDATE hospitality_alerts SET status='completed',is_acknowledged=true,acknowledged_at=now(),acknowledged_by=${actor(req).name} WHERE id=${id}`,
          );
          await closeHospitalityBellItem(
            "hospitality_alert",
            id,
            actor(req).name,
          );
        }
      }
      await audit(
        req,
        id,
        input.action === "withdraw"
          ? "Novedad retirada"
          : input.action === "resolve"
            ? "Tarea hecha"
            : "Tarea reabierta",
        { before: entry, action: input.action },
      );
    });
    requestHospitalityNotificationRefresh();
    res.json({ id });
  });
  route("put", "/boards/:area", async (req, res) => {
    const area = newsArea.parse(req.params.area),
      input = boardInput.parse(req.body),
      today = getArgentinaToday();
    if (!areasFor(req).includes(area))
      fail("No podés modificar la pizarra de esa área", 403);
    if (input.endsOn && input.endsOn < today)
      fail("La vigencia debe ser hoy o una fecha posterior", 400);
    const id = await withDatabaseTransaction(async () => {
      await lock("request:" + input.requestId);
      await lock("board:" + area);
      const previous = await previousRequest(req, { ...input, area }, "board");
      if (previous) return previous;
      const [old] = await rows(
        sql`SELECT source_id FROM internal_news_metadata WHERE entry_type='board' AND NOT withdrawn AND areas=ARRAY[${area}]::text[] FOR UPDATE`,
      );
      if ((old?.source_id ?? null) !== input.expectedId)
        fail(
          "La pizarra cambió. Conservamos tu texto; actualizá antes de guardar",
        );
      await db.execute(
        sql`UPDATE internal_news_metadata SET withdrawn=true,withdrawn_by=${actor(req).id},withdrawn_at=now(),version=version+1 WHERE entry_type='board' AND NOT withdrawn AND areas=ARRAY[${area}]::text[]`,
      );
      const id = randomUUID();
      await db.execute(
        sql`INSERT INTO reception_handover_notes(id,request_id,payload_hash,title,description,created_by,created_by_name)VALUES(${id},${input.requestId},${hash({ input: { ...input, area }, type: "board", actor: actor(req).id })},${"Pizarra · " + NEWS_AREAS[area]},${input.text},${actor(req).id},${actor(req).name})`,
      );
      await db.execute(
        sql`INSERT INTO internal_news_metadata(source_type,source_id,entry_type,areas,starts_on,ends_on,withdrawn)VALUES('general',${id},'board',ARRAY[${area}]::text[],${today}::date,${input.endsOn}::date,${!input.text})`,
      );
      await audit(
        req,
        id,
        input.text ? "Pizarra de área actualizada" : "Pizarra de área retirada",
        { area, beforeId: old?.source_id ?? null, ...input },
      );
      return id;
    });
    res.json({ id });
  });
}
