import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "./db";
import { dailyProductionSchema, type DailyProductionInput, type ProductionRecipeOption } from "@shared/production-recipes";

/** Quantities observed in the kitchen. On-demand recipes retain consumption
 * at sale time; this journal never creates a second stock deduction. */
export async function ensureDailyProductionSchema() {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS production_daily_records (
    id varchar PRIMARY KEY, recipe_id varchar NOT NULL, recipe_name text NOT NULL,
    kind text NOT NULL CHECK(kind IN ('base','dish')), date date NOT NULL,
    quantity numeric(15,3) NOT NULL CHECK(quantity>0), unit text NOT NULL,
    payload jsonb NOT NULL, notes text, registered_by varchar,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS production_daily_records_date_idx ON production_daily_records(date DESC,created_at DESC)`);
}
export async function productionRecipeCatalog(): Promise<ProductionRecipeOption[]> {
  return (await db.execute(sql`SELECT r.id AS "recipeId",CASE WHEN r.is_base THEN COALESCE(NULLIF(r.name,''),'Receta') ELSE COALESCE(m.name,NULLIF(r.name,''),'Receta') END AS name,
    CASE WHEN r.output_inventory_item_id IS NOT NULL THEN 'stock' WHEN r.is_base THEN 'base' ELSE 'dish' END AS kind,
    CASE WHEN r.is_base THEN COALESCE(NULLIF(r.production_unit,''),'unidad') ELSE 'unidad' END AS unit,
    r.production_yield::float AS "productionYield"
    FROM recipes r LEFT JOIN menu_items m ON m.id=r.menu_item_id
    WHERE r.is_active='true' AND (r.is_base OR m.is_active='true')
    ORDER BY COALESCE(NULLIF(r.name,''),m.name,'Receta'),r.id`)).rows as unknown as ProductionRecipeOption[];
}
export async function recordDailyProduction(raw: DailyProductionInput, actor: string, actorName = actor) {
  const input = dailyProductionSchema.parse(raw);
  const payload = { ...input, notes: input.notes || null };
  return withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${input.requestId},173412))`);
    const existing = (await db.execute(sql`SELECT *,payload=${JSON.stringify(payload)}::jsonb AS matches FROM production_daily_records WHERE id=${input.requestId}`)).rows[0] as any;
    if (existing) {
      if (!existing.matches) throw new Error("Este identificador corresponde a otra producción diaria");
      const { matches: _matches, ...saved } = existing;
      return saved;
    }
    const row = (await db.execute(sql`SELECT r.*,m.name AS menu_name,m.is_active AS menu_active
      FROM recipes r LEFT JOIN menu_items m ON m.id=r.menu_item_id WHERE r.id=${input.recipeId} FOR SHARE OF r`)).rows[0] as any;
    if (!row || row.is_active !== "true" || (!row.is_base && row.menu_active !== "true")) throw new Error("La receta no existe o está inactiva");
    if (row.output_inventory_item_id) throw new Error("Esta preparación tiene stock: usá Registrar producción para informar insumos y depósitos");
    const name = row.is_base ? row.name || "Receta" : row.menu_name || row.name || "Receta";
    const unit = row.is_base ? row.production_unit || "unidad" : "unidad";
    if (input.unit !== unit) throw new Error("La unidad de la receta cambió. Actualizá la lista antes de registrar la cantidad");
    const saved = (await db.execute(sql`INSERT INTO production_daily_records(id,recipe_id,recipe_name,kind,date,quantity,unit,payload,notes,registered_by)
      VALUES(${input.requestId},${row.id},${name},${row.is_base ? "base" : "dish"},${input.date},${input.quantity},${unit},${JSON.stringify(payload)},${input.notes || null},${actorName}) RETURNING *`)).rows[0];
    await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
      VALUES(${actor},${actorName},'create','inventory','production_daily_record',${input.requestId},'Cantidad elaborada registrada sin movimiento de stock',${JSON.stringify({ recipeId: row.id, date: input.date, quantity: input.quantity, unit })},now())`);
    return saved;
  });
}
export async function dailyProductionHistory() {
  return (await db.execute(sql`SELECT id,recipe_id AS "recipeId",recipe_name AS "recipeName",kind,date::text AS date,quantity::float AS quantity,unit,notes,registered_by AS "registeredBy",created_at AS "createdAt"
    FROM production_daily_records ORDER BY date DESC,created_at DESC,id DESC LIMIT 200`)).rows;
}
