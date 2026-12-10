import type { Express, Request, Response, RequestHandler } from "express";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "./db";
import { requireAuth } from "./auth";
import { hasPermission } from "./permissions";
import {
  COSTINGS as P,
  COSTING_ROOT as ROOT,
  calculateCosting,
  costingSaveSchema,
  costingDuplicateSchema,
  costingCategorySave,
  costingCatalogSave,
  type CostingDocument,
} from "@shared/costings";
const rows = async (query: SQL): Promise<any[]> =>
  (await db.execute(query)).rows;
const fail = (message: string, status = 409): never => {
  throw Object.assign(new Error(message), { status });
};
const actorName = (req: Request) =>
  req.user!.fullName || req.user!.username || "Sistema";
function canonical(v: any): any {
  return Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v;
}
const permission =
  (extra?: string): RequestHandler =>
  (req, res, next) =>
    requireAuth(req, res, () => {
      res.setHeader("Cache-Control", "private, no-store");
      if (
        !hasPermission(req.user!.role, P.view) ||
        (extra && !hasPermission(req.user!.role, extra))
      )
        return res
          .status(403)
          .json({ error: "No tenés permiso para esta función del Costeador." });
      next();
    });
const handler =
  (run: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    try {
      await run(req, res);
    } catch (e: any) {
      if (e instanceof ZodError)
        return res.status(400).json({
          error: e.issues[0]?.message || "Revisá los datos del costeo",
        });
      if (e.status) return res.status(e.status).json({ error: e.message });
      if (e.code === "23505" || e.cause?.code === "23505")
        return res.status(409).json({
          error:
            "Ese registro ya existe. Revisá el catálogo o actualizá la lista.",
        });
      console.error("[costings] Request failed", {
        code: e.code || e.cause?.code || "UNEXPECTED",
      });
      res.status(503).json({
        error:
          "No se pudo completar la operación del Costeador. Actualizá la pantalla y volvé a intentar.",
      });
    }
  };
async function audit(
  req: Request,
  id: string,
  action: string,
  version: number,
) {
  await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)
    VALUES(${req.user!.id},${actorName(req)},${action},'costings','costing',${id},'Operación interna del Costeador',${JSON.stringify({ version })},${req.ip || null},now())`);
}
async function mutate(
  req: Request,
  input: { requestId: string },
  run: () => Promise<any>,
) {
  const hash = createHash("sha256")
    .update(
      JSON.stringify(
        canonical({
          path: req.path,
          method: req.method,
          actor: req.user!.id,
          input,
        }),
      ),
    )
    .digest("hex");
  return withDatabaseTransaction(async () => {
    await db.execute(sql`SET LOCAL lock_timeout='5s'`);
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${"costing:" + input.requestId}))`,
    );
    const [old] = await rows(
      sql`SELECT request_hash,result FROM costing_operations WHERE request_id=${input.requestId}`,
    );
    if (old) {
      if (old.request_hash !== hash)
        fail(
          "Este envío ya fue usado con otros datos. Actualizá antes de guardar.",
        );
      return old.result;
    }
    const result = await run();
    await db.execute(
      sql`INSERT INTO costing_operations(request_id,request_hash,actor_id,result) VALUES(${input.requestId},${hash},${req.user!.id},${JSON.stringify(result)}::jsonb)`,
    );
    return result;
  });
}
const validId = (v: string) => z.string().uuid().parse(v);
async function writeVersion(
  req: Request,
  id: string,
  document: CostingDocument,
  previous: number,
) {
  let totals;
  try {
    totals = calculateCosting(document);
  } catch (e: any) {
    if (e instanceof ZodError) throw e;
    fail(e.message, 400);
  }
  if (document.status === "ready" && !totals!.complete)
    fail(
      "Completá todos los costos antes de marcar el costeo como listo.",
      400,
    );
  const version = previous + 1;
  if (previous) {
    const updated = await rows(
      sql`UPDATE costing_sheets SET title=${document.title},kind=${document.kind},status=${document.status},is_template=${document.isTemplate},version=${version},updated_at=now() WHERE id=${id} AND version=${previous} RETURNING id`,
    );
    if (!updated.length)
      fail(
        "Otra persona actualizó este costeo. Actualizá la pantalla antes de guardar.",
      );
  } else
    await db.execute(
      sql`INSERT INTO costing_sheets(id,title,kind,status,is_template,version,created_by) VALUES(${id},${document.title},${document.kind},${document.status},${document.isTemplate},${version},${req.user!.id})`,
    );
  await db.execute(
    sql`INSERT INTO costing_versions(sheet_id,version,document,totals,actor_id,actor_name) VALUES(${id},${version},${JSON.stringify(document)}::jsonb,${JSON.stringify(totals)}::jsonb,${req.user!.id},${actorName(req)})`,
  );
  await audit(req, id, previous ? "update" : "create", version);
  return { id, version, document, totals };
}
export function registerCostingRoutes(app: Express) {
  app.get(
    `${ROOT}/catalog`,
    permission(),
    handler(async (_req, res) =>
      res.json(
        await withReadOnlyDatabaseTransaction(async () => ({
          categories: await rows(
            sql`SELECT id,name,active,version FROM costing_categories ORDER BY name,id`,
          ),
          items: (
            await rows(
              sql`SELECT id,category_id AS "categoryId",fields,active,version FROM costing_catalog_items ORDER BY fields->>'name',id`,
            )
          ).map(({ fields, ...item }) => ({ ...fields, ...item })),
        })),
      ),
    ),
  );
  app.post(
    `${ROOT}/catalog/categories`,
    permission(P.catalog),
    handler(async (req, res) => {
      const input = costingCategorySave.parse(req.body);
      if (input.expectedVersion !== 0)
        fail("La categoría nueva no tiene una versión previa.", 400);
      res.json(
        await mutate(req, input, async () => {
          const id = randomUUID();
          await db.execute(
            sql`INSERT INTO costing_categories(id,name,active) VALUES(${id},${input.name},${input.active})`,
          );
          await audit(req, id, "create", 1);
          return { id, version: 1 };
        }),
      );
    }),
  );
  app.patch(
    `${ROOT}/catalog/categories/:id`,
    permission(P.catalog),
    handler(async (req, res) => {
      const input = costingCategorySave.parse(req.body),
        id = z.string().min(1).max(100).parse(req.params.id);
      res.json(
        await mutate(req, input, async () => {
          const result = await rows(
            sql`UPDATE costing_categories SET name=${input.name},active=${input.active},version=version+1,updated_at=now() WHERE id=${id} AND version=${input.expectedVersion} RETURNING version`,
          );
          if (!result.length)
            fail(
              "La categoría cambió. Actualizá el catálogo antes de guardar.",
            );
          await audit(req, id, "update", result[0].version);
          return { id, version: result[0].version };
        }),
      );
    }),
  );
  const saveItem = (edit: boolean) =>
    handler(async (req, res) => {
      const input = costingCatalogSave.parse(req.body),
        { requestId, expectedVersion, categoryId, active, ...fields } = input;
      if (!edit && expectedVersion !== 0)
        fail("El ítem nuevo no tiene una versión previa.", 400);
      if (
        fields.mode === "fixed" &&
        (Number(fields.quantity) !== 1 || Number(fields.multiplier) !== 1)
      )
        fail("Un importe fijo se carga una sola vez.", 400);
      res.json(
        await mutate(req, input, async () => {
          const [category] = await rows(
            sql`SELECT id FROM costing_categories WHERE id=${categoryId} AND (active OR ${!active}) FOR SHARE`,
          );
          if (!category) fail("Elegí una categoría activa.");
          const id = edit
            ? z.string().min(1).max(100).parse(req.params.id)
            : randomUUID();
          let version = 1;
          if (edit) {
            const result = await rows(
              sql`UPDATE costing_catalog_items SET category_id=${categoryId},fields=${JSON.stringify(fields)}::jsonb,active=${active},version=version+1,updated_at=now() WHERE id=${id} AND version=${expectedVersion} RETURNING version`,
            );
            if (!result.length)
              fail("El ítem cambió. Actualizá el catálogo antes de guardar.");
            version = result[0].version;
          } else
            await db.execute(
              sql`INSERT INTO costing_catalog_items(id,category_id,fields,active) VALUES(${id},${categoryId},${JSON.stringify(fields)}::jsonb,${active})`,
            );
          await audit(req, id, edit ? "update" : "create", version);
          return { id, version };
        }),
      );
    });
  app.post(`${ROOT}/catalog/items`, permission(P.catalog), saveItem(false));
  app.patch(`${ROOT}/catalog/items/:id`, permission(P.catalog), saveItem(true));
  app.get(
    ROOT,
    permission(),
    handler(async (req, res) => {
      const query = z
        .object({
          page: z.coerce.number().int().min(1).max(100000).default(1),
          search: z.string().max(180).default(""),
          archived: z.enum(["0", "1"]).default("0"),
          templates: z.enum(["0", "1"]).default("0"),
        })
        .parse(req.query);
      res.json(
        await withReadOnlyDatabaseTransaction(async () => {
          const filter = sql`c.is_template=${query.templates === "1"} AND ${query.archived === "1" ? sql`c.status='archived'` : sql`c.status<>'archived'`} AND position(lower(${query.search}) in lower(c.title))>0`;
          const data = await rows(
            sql`SELECT c.*,v.totals,v.document->>'saleUnit' AS sale_unit,v.actor_name AS updated_by_name FROM costing_sheets c JOIN costing_versions v ON v.sheet_id=c.id AND v.version=c.version WHERE ${filter} ORDER BY c.updated_at DESC,c.id LIMIT 25 OFFSET ${(query.page - 1) * 25}`,
          );
          const [count] = await rows(
            sql`SELECT count(*)::int AS total FROM costing_sheets c WHERE ${filter}`,
          );
          return { items: data, total: count.total, page: query.page };
        }),
      );
    }),
  );
  app.get(
    `${ROOT}/:id/versions/:version`,
    permission(),
    handler(async (req, res) => {
      const id = validId(req.params.id),
        version = z.coerce.number().int().positive().parse(req.params.version);
      const [data] = await rows(
        sql`SELECT sheet_id AS id,version,document,totals,actor_name,created_at FROM costing_versions WHERE sheet_id=${id} AND version=${version}`,
      );
      if (!data) fail("Versión no encontrada.", 404);
      res.json(data);
    }),
  );
  app.get(
    `${ROOT}/:id`,
    permission(),
    handler(async (req, res) => {
      const id = validId(req.params.id);
      res.json(
        await withReadOnlyDatabaseTransaction(async () => {
          const [data] = await rows(
            sql`SELECT c.id,c.version,v.document,v.totals FROM costing_sheets c JOIN costing_versions v ON v.sheet_id=c.id AND v.version=c.version WHERE c.id=${id}`,
          );
          if (!data) fail("Costeo no encontrado.", 404);
          return {
            ...data,
            history: await rows(
              sql`SELECT version,actor_name,created_at FROM costing_versions WHERE sheet_id=${id} ORDER BY version DESC`,
            ),
          };
        }),
      );
    }),
  );
  app.post(
    ROOT,
    permission(P.manage),
    handler(async (req, res) => {
      const input = costingSaveSchema.parse(req.body);
      if (input.expectedVersion !== 0)
        fail("El costeo nuevo no tiene una versión previa.", 400);
      res.json(
        await mutate(req, input, () =>
          writeVersion(req, randomUUID(), input.document, 0),
        ),
      );
    }),
  );
  app.put(
    `${ROOT}/:id`,
    permission(P.manage),
    handler(async (req, res) => {
      const id = validId(req.params.id),
        input = costingSaveSchema.parse(req.body);
      if (!input.expectedVersion)
        fail("Indicá la versión que estás editando.", 400);
      res.json(
        await mutate(req, input, () =>
          writeVersion(req, id, input.document, input.expectedVersion),
        ),
      );
    }),
  );
  app.post(
    `${ROOT}/:id/duplicate`,
    permission(P.manage),
    handler(async (req, res) => {
      const id = validId(req.params.id),
        input = costingDuplicateSchema.parse(req.body);
      res.json(
        await mutate(req, input, async () => {
          const [source] = await rows(
            sql`SELECT document FROM costing_versions WHERE sheet_id=${id} AND version=${input.sourceVersion}`,
          );
          if (!source) fail("Costeo o versión de origen no encontrados.", 404);
          return writeVersion(
            req,
            randomUUID(),
            {
              ...source.document,
              title: input.title,
              status: "draft",
              isTemplate: input.isTemplate,
            },
            0,
          );
        }),
      );
    }),
  );
}
