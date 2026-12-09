import { canonicalInventoryUnit } from "./inventoryUnits";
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
import { getArgentinaToday } from "./db-storage";
import { catalogLock } from "./inventoryCatalog";
import { safeWarehouseMovement } from "./inventorySafety";
import {
  queueAutomaticConsumption,
  processConsumptionJob,
} from "./inventoryStockEngine";
import { reverseInventorySource } from "./inventorySourceReversal";
import {
  HOSPITALITY_GIFTS_PERMISSION,
  HOSPITALITY_GIFTS_ROOT,
  giftDay,
  giftAcquisitionInput,
  giftPlanInput,
  giftDeliveryInput,
  giftConfirmInput,
  giftCancelInput,
  giftEditPlanInput,
  giftCatalogEditInput,
  giftRetryInput,
  type GiftSelection,
  type GiftLink,
  type HospitalityGift,
  type HospitalityGiftPlan,
  type HospitalityGiftRecord,
} from "@shared/hospitalityGifts";
const rows = async (q: SQL): Promise<any[]> => (await db.execute(q)).rows;
const actor = (req: Request) => ({
  id: req.user!.id,
  name: req.user!.fullName || req.user!.username,
});
const fail = (message: string, status = 409): never => {
  throw Object.assign(new Error(message), { status });
};
const iso = (v: any): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);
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
const hash = (v: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(v)))
    .digest("hex");
async function audit(
  req: Request,
  id: string,
  action: string,
  detail: unknown,
) {
  await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)
    VALUES(${actor(req).id},${actor(req).name},'update','hospitality_gifts','hospitality_gift',${id},${action},${JSON.stringify(detail)},${req.ip ?? null},now())`);
}
async function mutate<T extends { requestId: string }>(
  req: Request,
  action: string,
  input: T,
  run: () => Promise<any>,
) {
  const fingerprint = hash({ action, input, actor: actor(req).id });
  return withDatabaseTransaction(async () => {
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${"hospitality-gift-operation:" + input.requestId}))`,
    );
    const [previous] = await rows(
      sql`SELECT * FROM hospitality_gift_operations WHERE request_id=${input.requestId}`,
    );
    if (previous) {
      if (previous.request_hash !== fingerprint)
        fail(
          "Ese envío ya se guardó con otros datos. Consultá su resultado antes de crear otro",
        );
      return previous.result;
    }
    const result = await run();
    await audit(req, result.id || input.requestId, action, {
      requestId: input.requestId,
      input,
      result,
    });
    await db.execute(sql`INSERT INTO hospitality_gift_operations(request_id,request_hash,action,actor_id,result)
      VALUES(${input.requestId},${fingerprint},${action},${actor(req).id},${JSON.stringify(result)}::jsonb)`);
    return result;
  });
}
const sourceType = (kind: string) =>
  kind === "acquisition"
    ? "hospitality_gift_acquisition"
    : "hospitality_gift_delivery";
async function gift(id: string) {
  const [r] =
    await rows(sql`SELECT g.*,i.unit,i.is_active,w.is_active AS warehouse_active FROM hospitality_gifts g
    JOIN inventory_items i ON i.id=g.inventory_item_id JOIN inventory_warehouses w ON w.id=g.warehouse_id WHERE g.id=${id}`);
  return r ?? fail("Presente no encontrado", 404);
}
/** Only the canonical item/warehouse balances hold stock. This table is a private catalogue, not another stock ledger. */
async function resolveGift(selection: GiftSelection, req: Request) {
  if ("id" in selection) return gift(z.string().uuid().parse(selection.id));
  await catalogLock();
  let itemId = selection.inventoryItemId;
  const warehouseId = selection.warehouseId || "hospitality-gifts-warehouse";
  if (!selection.warehouseId) {
    await db.execute(sql`INSERT INTO inventory_warehouses(id,name,description,area,is_active)
      VALUES(${warehouseId},'Presentes de Hospitalidad','Existencias para atenciones de cortesía','marketing','true') ON CONFLICT(id) DO NOTHING`);
  }
  if (itemId) {
    const [item] = await rows(
      sql`SELECT id,is_active FROM inventory_items WHERE id=${itemId}`,
    );
    if (!item || item.is_active !== "true")
      fail("Elegí un artículo activo de Inventario", 400);
  } else {
    // Reuse an exact existing physical article rather than creating a second catalogue item.
    const [existing] =
      await rows(sql`SELECT id,unit FROM inventory_items WHERE is_active='true'
      AND lower(trim(regexp_replace(name,'\\s+',' ','g')))=lower(trim(regexp_replace(${selection.name},'\\s+',' ','g'))) AND item_kind <> 'plato' ORDER BY id LIMIT 1`);
    itemId = existing?.id || randomUUID();
    if (existing && existing.unit !== "unidad")
      fail(
        `El artículo existente se mide en ${existing.unit}. Vinculalo desde Inventario para registrar la cantidad en esa unidad`,
        400,
      );
    if (!existing) {
      await db.execute(
        sql`INSERT INTO item_categories(id,name,area,is_group,is_active) VALUES('hospitality-gifts-group','Atenciones de Hospitalidad','marketing',true,'true') ON CONFLICT(id) DO NOTHING`,
      );
      await db.execute(
        sql`INSERT INTO item_categories(id,name,area,parent_id,is_group,is_active) VALUES('hospitality-gifts-category','Presentes','marketing','hospitality-gifts-group',false,'true') ON CONFLICT(id) DO NOTHING`,
      );
      // Courtesy articles can be received without a supplier or cost. They are not enabled for purchases by this quick register.
      await db.execute(sql`INSERT INTO inventory_items(id,name,category_id,unit,current_stock,min_stock,critical_stock,is_active,item_kind,purchase_enabled)
        VALUES(${itemId},${selection.name},'hospitality-gifts-category','unidad',0,0,0,'true','venta_directa',false)`);
    }
  }
  const [warehouse] = await rows(
    sql`SELECT id FROM inventory_warehouses WHERE id=${warehouseId} AND is_active='true'`,
  );
  if (!warehouse) fail("Elegí un depósito activo", 400);
  const [existing] = await rows(
    sql`SELECT id FROM hospitality_gifts WHERE inventory_item_id=${itemId} AND warehouse_id=${warehouseId}`,
  );
  if (existing) return gift(existing.id);
  const id = randomUUID();
  await db.execute(sql`INSERT INTO hospitality_gifts(id,name,location,inventory_item_id,warehouse_id,created_by)
    VALUES(${id},${selection.name},${selection.location},${itemId},${warehouseId},${actor(req).id})`);
  return gift(id);
}
const lookupTypes = z.enum([
  "guest",
  "reservation",
  "room",
  "company",
  "group",
  "inventory-item",
  "warehouse",
]);
async function lookup(
  type: z.infer<typeof lookupTypes>,
  q: string,
  exact?: string,
) {
  const term = "%" + q.replace(/[\\%_]/g, "\\$&") + "%";
  const filter = (id: SQL, label: SQL) =>
    exact ? sql`${id}=${exact}` : sql`${label} ILIKE ${term}`;
  if (type === "guest")
    return rows(
      sql`SELECT id,concat_ws(' ',last_name,first_name) AS label FROM guests WHERE ${filter(sql`id`, sql`concat_ws(' ',last_name,first_name)`)} ORDER BY last_name,first_name,id LIMIT 30`,
    );
  if (type === "reservation")
    return rows(sql`SELECT r.id,concat_ws(' · ',r.reservation_code,concat_ws(' ',g.last_name,g.first_name),'Hab. '||rm.room_number) AS label
    FROM reservations r LEFT JOIN guests g ON g.id=r.guest_id LEFT JOIN rooms rm ON rm.id=r.room_id
    WHERE ${filter(sql`r.id`, sql`concat_ws(' ',r.reservation_code,g.last_name,g.first_name,rm.room_number)`)} ORDER BY r.check_in_date DESC,r.id LIMIT 30`);
  if (type === "room")
    return rows(
      sql`SELECT id,room_number AS label FROM rooms WHERE ${filter(sql`id`, sql`room_number`)} ORDER BY room_number,id LIMIT 30`,
    );
  if (type === "company")
    return rows(
      sql`SELECT id,razon_social AS label FROM companies WHERE ${filter(sql`id`, sql`razon_social`)} ORDER BY razon_social,id LIMIT 30`,
    );
  if (type === "group")
    return rows(
      sql`SELECT id,concat_ws(' · ',group_code,name) AS label FROM groups WHERE ${filter(sql`id`, sql`concat_ws(' ',group_code,name)`)} ORDER BY check_in_date DESC,id LIMIT 30`,
    );
  if (type === "inventory-item")
    return rows(
      sql`SELECT id,name AS label,unit FROM inventory_items WHERE is_active='true' AND item_kind <> 'plato' AND ${filter(sql`id`, sql`concat_ws(' ',name,sku)`)} ORDER BY name,id LIMIT 30`,
    );
  return rows(
    sql`SELECT id,name AS label FROM inventory_warehouses WHERE is_active='true' AND ${filter(sql`id`, sql`name`)} ORDER BY name,id LIMIT 30`,
  );
}
async function resolveLinks(input: { guestId: string | null; link: GiftLink }) {
  if (input.guestId && !(await lookup("guest", "", input.guestId)).length)
    fail(
      "El huésped seleccionado ya no está disponible; podés escribir el destinatario",
      400,
    );
  const linkLabel = input.link
    ? (await lookup(input.link.type, "", input.link.id))[0]?.label
    : "";
  if (input.link && !linkLabel)
    fail("El vínculo seleccionado ya no está disponible", 400);
  return String(linkLabel || "");
}
function serializePlan(r: any): HospitalityGiftPlan {
  return {
    id: r.id,
    giftId: r.gift_id,
    giftName: r.gift_name,
    quantity: r.quantity,
    deliveredQuantity: r.delivered_quantity || "0",
    unit: r.unit,
    date: r.planned_on,
    recipient: r.recipient,
    guestId: r.guest_id,
    occasion: r.occasion,
    link: r.link_type ? { type: r.link_type, id: r.link_id } : null,
    linkLabel: r.link_label,
    notes: r.notes,
    createdByName: r.created_by_name,
    createdAt: iso(r.created_at)!,
    version: r.version,
    cancelledAt: iso(r.cancelled_at),
    cancelledByName: r.cancelled_by_name,
    cancelReason: r.cancel_reason,
  };
}
function serializeRecord(r: any): HospitalityGiftRecord {
  return {
    id: r.id,
    kind: r.kind,
    giftId: r.gift_id,
    giftName: r.gift_name,
    quantity: r.quantity,
    unit: r.unit,
    date: r.occurred_on,
    recipient: r.recipient,
    guestId: r.guest_id,
    occasion: r.occasion,
    link: r.link_type ? { type: r.link_type, id: r.link_id } : null,
    linkLabel: r.link_label,
    notes: r.notes,
    provenance: r.provenance,
    totalCost: r.total_cost,
    reference: r.reference,
    existingStock: r.existing_stock,
    planId: r.plan_id,
    deliveredBy: r.delivered_by,
    createdByName: r.created_by_name,
    createdAt: iso(r.created_at)!,
    version: r.version,
    voidedAt: iso(r.voided_at),
    voidedByName: r.voided_by_name,
    voidReason: r.void_reason,
    stockMessage: r.stock_error || null,
    stockStatus: r.voided_at
      ? "cancelled"
      : r.existing_stock
        ? "none"
        : r.kind === "acquisition"
          ? "completed"
          : r.stock_status || "pending",
  };
}
const recordSelect =
  () => sql`SELECT r.*,j.status AS stock_status,j.error AS stock_error FROM hospitality_gift_records r
  LEFT JOIN inventory_consumption_jobs j ON j.source_type='hospitality_gift_delivery' AND j.source_id=r.id::text`;
async function getRecord(id: string) {
  const [r] = await rows(sql`${recordSelect()} WHERE r.id=${id}`);
  return r ? serializeRecord(r) : fail("Registro no encontrado", 404);
}
async function getPlan(id: string, lock = false) {
  const [r] =
    await rows(sql`SELECT p.*,(SELECT COALESCE(sum(quantity),0)::text FROM hospitality_gift_records r WHERE r.plan_id=p.id AND r.voided_at IS NULL) AS delivered_quantity
    FROM hospitality_gift_plans p WHERE p.id=${id} ${lock ? sql`FOR UPDATE OF p` : sql``}`);
  return r ?? fail("Programación no encontrada", 404);
}
function checkUnit(expected: string | undefined, current: string) {
  if (
    expected &&
    canonicalInventoryUnit(expected) !== canonicalInventoryUnit(current)
  )
    fail(
      "Cambió la unidad del artículo. Actualizá los datos y revisá la cantidad antes de guardar",
    );
}
function actualDate(date: string) {
  if (date > getArgentinaToday())
    fail(
      "Para una entrega futura usá Programar entrega. Las existencias se descuentan cuando se entrega",
      400,
    );
}
async function deliver(
  req: Request,
  input: z.infer<typeof giftDeliveryInput>,
  planId?: string,
) {
  actualDate(input.date);
  const g = await resolveGift(input.present, req),
    linkLabel = await resolveLinks(input),
    id = randomUUID();
  checkUnit(input.unit, g.unit);
  await db.execute(sql`INSERT INTO hospitality_gift_records(id,kind,gift_id,gift_name,quantity,unit,occurred_on,recipient,guest_id,occasion,link_type,link_id,link_label,notes,plan_id,delivered_by,created_by,created_by_name)
    VALUES(${id},'delivery',${g.id},${g.name},${input.quantity},${g.unit},${input.date},${input.recipient},${input.guestId},${input.occasion},${input.link?.type || null},${input.link?.id || null},${linkLabel},${input.notes},${planId || null},${input.deliveredBy || actor(req).name},${actor(req).id},${actor(req).name})`);
  // Existing engine: a physical delivery remains recorded if stock configuration
  // needs review; it creates one retryable consumption, never another balance.
  await queueAutomaticConsumption(
    "hospitality_gift_delivery",
    id,
    [
      {
        itemId: g.inventory_item_id,
        quantity: input.quantity,
        unit: g.unit,
        warehouseId: g.warehouse_id,
      },
    ],
    actor(req).id,
  );
  return getRecord(id);
}
export function registerHospitalityGifts(app: Express) {
  const root = HOSPITALITY_GIFTS_ROOT;
  app.use(
    root,
    requireAuth,
    requirePermission(HOSPITALITY_GIFTS_PERMISSION),
    (_req, res, next) => {
      res.setHeader("Cache-Control", "private, no-store");
      next();
    },
  );
  const route = (
    method: "get" | "post",
    path: string,
    run: (req: Request, res: Response) => Promise<unknown>,
  ) =>
    app[method](root + path, async (req, res) => {
      try {
        await run(req, res);
      } catch (error: any) {
        const code = error.code || error.cause?.code;
        res
          .status(
            error.status ||
              error.statusCode ||
              (error instanceof ZodError ? 400 : code === "23505" ? 409 : 500),
          )
          .json({
            message:
              error.status || error.statusCode
                ? error.message
                : error instanceof ZodError
                  ? error.issues[0]?.message || "Revisá los datos del presente"
                  : code === "23505"
                    ? "Ese registro ya existe. Actualizá la lista antes de volver a cargarlo"
                    : "No se pudo guardar el registro. Consultá el resultado del envío antes de crear otro",
          });
      }
    });
  route("get", "/catalog", async (_req, res) =>
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const data =
          await rows(sql`SELECT g.*,i.unit,i.is_active,w.name AS warehouse_name,w.is_active AS warehouse_active,COALESCE(s.current_stock,0)::text AS stock,
      (SELECT COALESCE(sum(r.quantity),0)::text FROM hospitality_gift_records r JOIN inventory_consumption_jobs j ON j.source_type='hospitality_gift_delivery' AND j.source_id=r.id::text
        WHERE r.gift_id=g.id AND r.voided_at IS NULL AND j.status='pending') AS pending_stock
      FROM hospitality_gifts g JOIN inventory_items i ON i.id=g.inventory_item_id JOIN inventory_warehouses w ON w.id=g.warehouse_id
      LEFT JOIN warehouse_stock s ON s.item_id=g.inventory_item_id AND s.warehouse_id=g.warehouse_id ORDER BY g.name,g.id`);
        return data.map((g): HospitalityGift => ({
          id: g.id,
          name: g.name,
          location: g.location,
          inventoryItemId: g.inventory_item_id,
          warehouseId: g.warehouse_id,
          warehouseName: g.warehouse_name,
          unit: g.unit,
          stock: Number(g.stock).toFixed(3),
          pendingStock: Number(g.pending_stock).toFixed(3),
          active: g.is_active === "true" && g.warehouse_active === "true",
          version: g.version,
        }));
      }),
    ),
  );
  route("get", "/lookup", async (req, res) =>
    res.json(
      await lookup(
        lookupTypes.parse(req.query.type),
        z
          .string()
          .trim()
          .max(120)
          .parse(req.query.q ?? ""),
      ),
    ),
  );
  route("get", "/plans/:id", async (req, res) =>
    res.json(
      serializePlan(await getPlan(z.string().uuid().parse(req.params.id))),
    ),
  );
  route("get", "/records/:id", async (req, res) =>
    res.json(await getRecord(z.string().uuid().parse(req.params.id))),
  );
  route("get", "/events/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data =
      await rows(sql`SELECT id,user_name AS "actorName",description AS action,details,timestamp AS "createdAt"
      FROM audit_logs WHERE module='hospitality_gifts' AND (entity_id=${id} OR CASE WHEN module='hospitality_gifts' THEN details::jsonb->'input'->>'planId' END=${id}) ORDER BY timestamp,id`);
    res.json(
      data.map((r) => ({
        ...r,
        createdAt: iso(r.createdAt),
        details:
          typeof r.details === "string" ? JSON.parse(r.details) : r.details,
      })),
    );
  });
  route("get", "/operations/:id", async (req, res) => {
    const [r] = await rows(
      sql`SELECT result FROM hospitality_gift_operations WHERE request_id=${z.string().uuid().parse(req.params.id)} AND actor_id=${actor(req).id}`,
    );
    if (!r)
      return res.status(404).json({
        message:
          "Todavía no encontramos ese envío. Podés consultar de nuevo o cargarlo con el mismo identificador",
      });
    res.json(r.result);
  });
  route("post", "/operations/:id/abandon", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    res.json(
      await withDatabaseTransaction(async () => {
        await db.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${"hospitality-gift-operation:" + id}))`,
        );
        const [previous] = await rows(
          sql`SELECT * FROM hospitality_gift_operations WHERE request_id=${id}`,
        );
        if (previous) {
          if (previous.actor_id !== actor(req).id)
            fail("Ese envío pertenece a otra persona", 403);
          return previous.result;
        }
        // A tombstone prevents a delayed original request from committing after
        // the operator has explicitly cancelled an uncertain submission.
        const result = { id, abandoned: true };
        await db.execute(sql`INSERT INTO hospitality_gift_operations(request_id,request_hash,action,actor_id,result)
        VALUES(${id},${hash({ abandoned: true, actor: actor(req).id })},'Cancelar envío pendiente',${actor(req).id},${JSON.stringify(result)}::jsonb)`);
        await audit(req, id, "Cancelar envío pendiente", result);
        return result;
      }),
    );
  });
  route("get", "/plans", async (req, res) => {
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      q = z
        .string()
        .trim()
        .max(120)
        .parse(req.query.q ?? "");
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const base = sql`WITH plans AS (SELECT p.*,(SELECT COALESCE(sum(r.quantity),0) FROM hospitality_gift_records r WHERE r.plan_id=p.id AND r.voided_at IS NULL) AS delivered_quantity FROM hospitality_gift_plans p)`;
        const filter = sql`cancelled_at IS NULL AND delivered_quantity < quantity AND concat_ws(' ',gift_name,recipient,notes,link_label) ILIKE ${"%" + q + "%"}`;
        const [count] = await rows(
          sql`${base} SELECT count(*)::int AS total FROM plans WHERE ${filter}`,
        );
        const data = await rows(
          sql`${base} SELECT * FROM plans WHERE ${filter} ORDER BY planned_on,id LIMIT 25 OFFSET ${(page - 1) * 25}`,
        );
        return { items: data.map(serializePlan), total: count.total, page };
      }),
    );
  });
  route("get", "/history", async (req, res) => {
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      q = z
        .string()
        .trim()
        .max(120)
        .parse(req.query.q ?? "");
    const from = req.query.from ? giftDay.parse(req.query.from) : null,
      to = req.query.to ? giftDay.parse(req.query.to) : null;
    if (from && to && from > to) fail("Revisá el período del historial", 400);
    const kind = z
      .enum(["all", "acquisition", "delivery", "plans"])
      .parse(req.query.kind ?? "all");
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        if (kind === "plans") {
          const filter = sql`concat_ws(' ',gift_name,recipient,notes,link_label) ILIKE ${"%" + q + "%"} AND ${from ? sql`planned_on>=${from}::date` : sql`true`} AND ${to ? sql`planned_on<=${to}::date` : sql`true`}`;
          const [count] = await rows(
            sql`SELECT count(*)::int AS total FROM hospitality_gift_plans WHERE ${filter}`,
          );
          const data = await rows(
            sql`SELECT p.*,(SELECT COALESCE(sum(r.quantity),0)::text FROM hospitality_gift_records r WHERE r.plan_id=p.id AND r.voided_at IS NULL) AS delivered_quantity FROM hospitality_gift_plans p WHERE ${filter} ORDER BY planned_on DESC,id LIMIT 25 OFFSET ${(page - 1) * 25}`,
          );
          return { items: data.map(serializePlan), total: count.total, page };
        }
        const filter = sql`${kind === "all" ? sql`true` : sql`r.kind=${kind}`} AND concat_ws(' ',r.gift_name,r.recipient,r.notes,r.provenance,r.reference,r.link_label) ILIKE ${"%" + q + "%"} AND ${from ? sql`r.occurred_on>=${from}::date` : sql`true`} AND ${to ? sql`r.occurred_on<=${to}::date` : sql`true`}`;
        const [count] = await rows(
          sql`SELECT count(*)::int AS total FROM hospitality_gift_records r WHERE ${filter}`,
        );
        const data = await rows(
          sql`${recordSelect()} WHERE ${filter} ORDER BY r.occurred_on DESC,r.created_at DESC,r.id LIMIT 25 OFFSET ${(page - 1) * 25}`,
        );
        return { items: data.map(serializeRecord), total: count.total, page };
      }),
    );
  });
  route("post", "/acquisitions", async (req, res) => {
    const input = giftAcquisitionInput.parse(req.body);
    if (input.date > getArgentinaToday())
      fail("Registrá la fecha de recepción real del presente", 400);
    if (
      input.mode === "existing" &&
      !("id" in input.present) &&
      (!input.present.inventoryItemId || !input.present.warehouseId)
    )
      fail(
        "Para usar existencias ya ingresadas, elegí el artículo y su depósito en Inventario",
        400,
      );
    res.json(
      await mutate(req, "Registrar adquisición", input, async () => {
        const g = await resolveGift(input.present, req),
          id = randomUUID();
        checkUnit(input.unit, g.unit);
        await db.execute(sql`INSERT INTO hospitality_gift_records(id,kind,gift_id,gift_name,quantity,unit,occurred_on,provenance,total_cost,reference,notes,existing_stock,created_by,created_by_name)
        VALUES(${id},'acquisition',${g.id},${g.name},${input.quantity},${g.unit},${input.date},${input.provenance},${input.totalCost},${input.reference},${input.notes},${input.mode === "existing"},${actor(req).id},${actor(req).name})`);
        if (input.mode === "receipt")
          await safeWarehouseMovement(
            g.warehouse_id,
            {
              itemId: g.inventory_item_id,
              movementType: "entrada",
              quantity: input.quantity,
              notes: "Presentes de Hospitalidad · ingreso",
            },
            actor(req).id,
            { type: sourceType("acquisition"), id },
          );
        return getRecord(id);
      }),
    );
  });
  route("post", "/plans", async (req, res) => {
    const input = giftPlanInput.parse(req.body);
    res.json(
      await mutate(req, "Programar entrega", input, async () => {
        const g = await resolveGift(input.present, req),
          linkLabel = await resolveLinks(input),
          id = randomUUID();
        checkUnit(input.unit, g.unit);
        await db.execute(sql`INSERT INTO hospitality_gift_plans(id,gift_id,gift_name,quantity,unit,planned_on,recipient,guest_id,occasion,link_type,link_id,link_label,notes,created_by,created_by_name)
        VALUES(${id},${g.id},${g.name},${input.quantity},${g.unit},${input.date},${input.recipient},${input.guestId},${input.occasion},${input.link?.type || null},${input.link?.id || null},${linkLabel},${input.notes},${actor(req).id},${actor(req).name})`);
        return serializePlan(await getPlan(id));
      }),
    );
  });
  route("post", "/catalog/:id/edit", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftCatalogEditInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Corregir datos del presente",
        { ...input, giftId: id },
        async () => {
          const [before] = await rows(
            sql`SELECT * FROM hospitality_gifts WHERE id=${id} FOR UPDATE`,
          );
          if (!before) fail("Presente no encontrado", 404);
          if (before.version !== input.expectedVersion)
            fail(
              "Otra persona modificó el presente. Actualizá antes de guardar",
            );
          await db.execute(
            sql`UPDATE hospitality_gifts SET name=${input.name},location=${input.location},version=version+1 WHERE id=${id}`,
          );
          return {
            id,
            name: input.name,
            location: input.location,
            version: before.version + 1,
            previous: { name: before.name, location: before.location },
          };
        },
      ),
    );
  });
  route("post", "/deliveries", async (req, res) => {
    const input = giftDeliveryInput.parse(req.body);
    res.json(
      await mutate(req, "Registrar entrega", input, () => deliver(req, input)),
    );
  });
  route("post", "/plans/:id/edit", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftEditPlanInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Corregir programación",
        { ...input, planId: id },
        async () => {
          const p = await getPlan(id, true);
          if (p.version !== input.expectedVersion || p.cancelled_at)
            fail("La programación cambió. Actualizá antes de corregirla");
          const g = await resolveGift(input.present, req),
            linkLabel = await resolveLinks(input);
          checkUnit(input.unit, g.unit);
          if (
            Number(p.delivered_quantity) > 0 &&
            (g.id !== p.gift_id ||
              input.quantity < Number(p.delivered_quantity) ||
              canonicalInventoryUnit(p.unit) !== canonicalInventoryUnit(g.unit))
          )
            fail(
              "Ya hay entregas registradas. Conservá el presente, su unidad y una cantidad que incluya lo entregado. Para cambiar la unidad, cancelá lo pendiente y creá otra programación",
            );
          await db.execute(
            sql`UPDATE hospitality_gift_plans SET gift_id=${g.id},gift_name=${g.name},unit=${g.unit},quantity=${input.quantity},planned_on=${input.date},recipient=${input.recipient},guest_id=${input.guestId},occasion=${input.occasion},link_type=${input.link?.type || null},link_id=${input.link?.id || null},link_label=${linkLabel},notes=${input.notes},version=version+1 WHERE id=${id}`,
          );
          return {
            ...serializePlan(await getPlan(id)),
            previous: serializePlan(p),
          };
        },
      ),
    );
  });
  route("post", "/plans/:id/confirm", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftConfirmInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Confirmar entrega programada",
        { ...input, planId: id },
        async () => {
          const p = await getPlan(id, true);
          if (p.cancelled_at) fail("Esta programación está cancelada");
          if (p.version !== input.expectedVersion)
            fail(
              "Otra persona modificó esta programación. Actualizá antes de confirmar",
            );
          if (
            Math.round((Number(p.delivered_quantity) + input.quantity) * 1000) >
            Math.round(Number(p.quantity) * 1000)
          )
            fail("La cantidad supera lo pendiente de esta programación");
          const result = await deliver(
            req,
            {
              requestId: input.requestId,
              present: { id: p.gift_id },
              quantity: input.quantity,
              unit: p.unit,
              date: input.date,
              recipient: p.recipient,
              guestId: p.guest_id,
              occasion: p.occasion,
              link: p.link_type ? { type: p.link_type, id: p.link_id } : null,
              notes: p.notes,
              deliveredBy: input.deliveredBy,
            },
            id,
          );
          await db.execute(
            sql`UPDATE hospitality_gift_plans SET version=version+1 WHERE id=${id}`,
          );
          return result;
        },
      ),
    );
  });
  route("post", "/plans/:id/cancel", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftCancelInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Cancelar programación",
        { ...input, planId: id },
        async () => {
          const p = await getPlan(id, true);
          if (p.version !== input.expectedVersion || p.cancelled_at)
            fail("La programación cambió. Actualizá la lista");
          await db.execute(
            sql`UPDATE hospitality_gift_plans SET cancelled_at=now(),cancelled_by_name=${actor(req).name},cancel_reason=${input.reason},version=version+1 WHERE id=${id}`,
          );
          return serializePlan(await getPlan(id));
        },
      ),
    );
  });
  route("post", "/records/:id/void", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftCancelInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Anular registro de presentes",
        { ...input, recordId: id },
        async () => {
          // Lock order matches confirmation: plan first, then its delivery and stock.
          const [ref] = await rows(
            sql`SELECT plan_id FROM hospitality_gift_records WHERE id=${id}`,
          );
          if (ref?.plan_id) await getPlan(ref.plan_id, true);
          const [r] = await rows(
            sql`SELECT * FROM hospitality_gift_records WHERE id=${id} FOR UPDATE`,
          );
          if (!r) fail("Registro no encontrado", 404);
          if (r.version !== input.expectedVersion || r.voided_at)
            fail("El registro cambió. Actualizá el historial");
          if (!r.existing_stock)
            await reverseInventorySource(
              sourceType(r.kind),
              id,
              "Anulación de registro de Hospitalidad",
              actor(req).id,
              db,
              true,
            );
          await db.execute(
            sql`UPDATE hospitality_gift_records SET voided_at=now(),voided_by_name=${actor(req).name},void_reason=${input.reason},version=version+1 WHERE id=${id}`,
          );
          if (r.plan_id)
            await db.execute(
              sql`UPDATE hospitality_gift_plans SET version=version+1 WHERE id=${r.plan_id}`,
            );
          return getRecord(id);
        },
      ),
    );
  });
  route("post", "/records/:id/retry-stock", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = giftRetryInput.parse(req.body);
    res.json(
      await mutate(
        req,
        "Revisar consumo de presente",
        { ...input, recordId: id },
        async () => {
          const [r] = await rows(
            sql`SELECT * FROM hospitality_gift_records WHERE id=${id} FOR UPDATE`,
          );
          if (!r || r.kind !== "delivery" || r.voided_at)
            fail("La entrega ya no está disponible", 404);
          const [job] = await rows(
            sql`SELECT * FROM inventory_consumption_jobs WHERE source_type='hospitality_gift_delivery' AND source_id=${id} FOR UPDATE`,
          );
          if (!job) fail("No se encontró el consumo de esta entrega");
          await processConsumptionJob(db, job);
          return getRecord(id);
        },
      ),
    );
  });
}
