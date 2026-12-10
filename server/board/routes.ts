import type { Express, Request } from "express";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "../db";
import { requireAuth, requirePermission } from "../auth";
import { hasPermission } from "../permissions";
import { getArgentinaToday } from "../db-storage";
import {
  NEWS,
  NEWS_AREAS,
  areaPermission,
  type NewsArea,
} from "@shared/internalNews";
import {
  BOARD_ROOT,
  boardArea,
  boardCreate,
  boardEdit,
  boardAction,
  type BoardItem,
} from "@shared/boardItems";
const rows = async (q: SQL) => (await db.execute(q)).rows as any[];
const fail = (message: string, status = 409): never => {
  throw Object.assign(Error(message), { status });
};
const can = (req: Request, key: string) => hasPermission(req.user!.role, key);
const actor = (req: Request) => ({
  id: req.user!.id,
  name: req.user!.fullName || req.user!.username,
});
const areas = (req: Request) =>
  (Object.keys(NEWS_AREAS) as NewsArea[]).filter((a) =>
    can(req, areaPermission(a)),
  );
const scope = (req: Request, area: NewsArea, write = false) => {
  if (!areas(req).includes(area)) fail("No tenés acceso a esa área", 403);
  if (write && !can(req, NEWS.operate))
    fail("Tu acceso a la pizarra es de solo lectura", 403);
};
const iso = (v: any) => (v instanceof Date ? v.toISOString() : v);
const serialise = (req: Request, r: any): BoardItem => ({
  id: r.id,
  area: r.area,
  text: r.text,
  note: r.note,
  dateMode: r.date_mode,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  version: r.version,
  isCompleted: r.is_completed,
  completedBy: r.completed_by_name,
  completedAt: iso(r.completed_at),
  createdBy: r.created_by,
  createdByName: r.created_by_name,
  createdAt: iso(r.created_at),
  updatedByName: r.updated_by_name,
  updatedAt: iso(r.updated_at),
  legacySourceId: r.legacy_source_id,
  canEdit: can(req, NEWS.operate),
  canComplete: can(req, NEWS.operate),
});
const projection = sql`SELECT *,starts_on::text AS starts_on,ends_on::text AS ends_on FROM internal_board_items`;
const lock = (key: string) =>
  db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${"internal-news:" + key}))`,
  );
const stable = (x: any): any =>
  Array.isArray(x)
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
async function audit(
  req: Request,
  id: string,
  description: string,
  details: unknown,
) {
  await db.execute(
    sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)VALUES(${actor(req).id},${actor(req).name},'update','internal_news','board_item',${id},${description},${JSON.stringify(details)},${req.ip ?? null},now())`,
  );
}
async function operation(
  req: Request,
  area: NewsArea,
  input: { requestId: string },
  kind: string,
  fn: () => Promise<{ id: string }>,
) {
  scope(req, area, true);
  return withDatabaseTransaction(async () => {
    await lock("request:" + input.requestId);
    const fingerprint = hash({ actor: actor(req).id, area, kind, input });
    const [old] = await rows(
      sql`SELECT * FROM internal_board_operations WHERE request_id=${input.requestId}::uuid`,
    );
    if (old) {
      if (old.actor_id !== actor(req).id || old.payload_hash !== fingerprint)
        fail("Este envío ya se utilizó con otro contenido");
      return old.result as { id: string };
    }
    const result = await fn();
    await db.execute(
      sql`INSERT INTO internal_board_operations(request_id,payload_hash,actor_id,area,result)VALUES(${input.requestId}::uuid,${fingerprint},${actor(req).id},${area},${JSON.stringify(result)}::jsonb)`,
    );
    return result;
  });
}
async function item(req: Request, area: NewsArea, id: string) {
  scope(req, area);
  const [r] = await rows(
    sql`${projection} WHERE area=${area} AND id=${id}::uuid`,
  );
  return r ?? fail("Indicación no disponible para esta área", 404);
}
export function registerBoardItems(app: Express) {
  app.use(
    BOARD_ROOT,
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
    fn: (req: any) => Promise<unknown>,
  ) =>
    app[method](BOARD_ROOT + path, async (req, res) => {
      try {
        if (method !== "get" && !can(req, NEWS.operate))
          fail("Tu acceso a la pizarra es de solo lectura", 403);
        const result = await fn(req);
        res.json(result);
      } catch (e: any) {
        res
          .status(e.status ?? (e instanceof z.ZodError ? 400 : 500))
          .json({
            message: e.status
              ? e.message
              : e instanceof z.ZodError
                ? "Revisá la indicación y sus fechas"
                : "No se pudo confirmar el cambio. Tu borrador se conserva.",
          });
      }
    });
  route("get", "", async (req) => {
    const allowed = areas(req),
      today = getArgentinaToday();
    if (!allowed.length) return [];
    return (
      await rows(
        sql`${projection} WHERE area IN(${sql.join(
          allowed.map((a) => sql`${a}`),
          sql`,`,
        )}) AND NOT is_completed AND (ends_on IS NULL OR ends_on>=${today}::date) ORDER BY created_at,id`,
      )
    ).map((r) => serialise(req, r));
  });
  route("get", "/operations/:id", async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    const [op] = await rows(
      sql`SELECT area,result FROM internal_board_operations WHERE request_id=${id}::uuid AND actor_id=${actor(req).id}`,
    );
    if (!op) return { id: null };
    scope(req, boardArea.parse(op.area));
    return op.result;
  });
  route("get", "/:area/history", async (req) => {
    const area = boardArea.parse(req.params.area);
    scope(req, area);
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      today = getArgentinaToday();
    return withReadOnlyDatabaseTransaction(async () => {
      const where = sql`area=${area} AND (is_completed OR ends_on<${today}::date)`;
      const [count] = await rows(
        sql`SELECT count(*)::int AS total FROM internal_board_items WHERE ${where}`,
      );
      const found = await rows(
        sql`${projection} WHERE ${where} ORDER BY COALESCE(completed_at,ends_on::timestamptz,updated_at) DESC,id DESC LIMIT 30 OFFSET ${(page - 1) * 30}`,
      );
      return {
        items: found.map((r) => serialise(req, r)),
        total: count.total,
        page,
        maxPages: Math.max(1, Math.ceil(count.total / 30)),
      };
    });
  });
  route("get", "/:area/:id", async (req) => ({
    item: serialise(
      req,
      await item(
        req,
        boardArea.parse(req.params.area),
        z.string().uuid().parse(req.params.id),
      ),
    ),
  }));
  route("post", "/:area", async (req) => {
    const area = boardArea.parse(req.params.area),
      input = boardCreate.parse(req.body);
    return operation(req, area, input, "create", async () => {
      const id = randomUUID();
      await db.execute(
        sql`INSERT INTO internal_board_items(id,area,text,note,date_mode,starts_on,ends_on,created_by,created_by_name,updated_by_name)VALUES(${id}::uuid,${area},${input.text},${input.note},${input.dateMode},${input.startsOn}::date,${input.endsOn}::date,${actor(req).id},${actor(req).name},${actor(req).name})`,
      );
      await audit(req, id, "Indicación agregada a la pizarra", {
        area,
        after: input,
      });
      return { id };
    });
  });
  route("put", "/:area/:id", async (req) => {
    const area = boardArea.parse(req.params.area),
      id = z.string().uuid().parse(req.params.id),
      input = boardEdit.parse(req.body);
    return operation(req, area, input, "edit:" + id, async () => {
      await lock("board-item:" + id);
      const before = await item(req, area, id);
      if (before.version !== input.expectedVersion)
        fail(
          "Otra persona cambió esta indicación. Tu borrador se conserva; revisá la versión actual antes de guardar.",
        );
      await db.execute(
        sql`UPDATE internal_board_items SET text=${input.text},note=${input.note},date_mode=${input.dateMode},starts_on=${input.startsOn}::date,ends_on=${input.endsOn}::date,updated_by_name=${actor(req).name},updated_at=clock_timestamp(),version=version+1 WHERE id=${id}::uuid AND area=${area}`,
      );
      await audit(req, id, "Indicación de pizarra editada", {
        area,
        before: serialise(req, before),
        after: input,
      });
      return { id };
    });
  });
  route("post", "/:area/:id/action", async (req) => {
    const area = boardArea.parse(req.params.area),
      id = z.string().uuid().parse(req.params.id),
      input = boardAction.parse(req.body);
    return operation(req, area, input, "action:" + id, async () => {
      await lock("board-item:" + id);
      const before = await item(req, area, id);
      if (before.version !== input.expectedVersion)
        fail("La indicación cambió. Actualizá antes de volver a marcarla.");
      const complete = input.action === "complete";
      if (before.is_completed !== complete) {
        await db.execute(
          sql`UPDATE internal_board_items SET is_completed=${complete},completed_by=${complete ? actor(req).id : null},completed_by_name=${complete ? actor(req).name : null},completed_at=CASE WHEN ${complete} THEN clock_timestamp() ELSE NULL END,updated_by_name=${actor(req).name},updated_at=clock_timestamp(),version=version+1 WHERE id=${id}::uuid AND area=${area}`,
        );
        await audit(
          req,
          id,
          complete
            ? "Indicación de pizarra finalizada"
            : "Indicación de pizarra reabierta",
          { area, before: serialise(req, before), action: input.action },
        );
      }
      return { id };
    });
  });
}
